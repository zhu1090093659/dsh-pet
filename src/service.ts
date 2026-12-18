
import { Context, Service } from '@deepseek-ai/cordis'
import type { AssistantStreamFrame } from '@deepseek-ai/dsh-agent'
import type { Session, SessionEvent } from '@deepseek-ai/dsh-session'
import type { AffinityConfig, AffinityRankName, PetAffinityView, PetInteraction } from './affinity.ts'
import { announcementFresh, MAX_ANNOUNCEMENTS, parseAnnouncement, type PetAnnouncement } from './announce.ts'
import type { TreatConfig } from './treats.ts'
import {
  emptyProjectionRuntime,
  isActivityPhase,
  projectAssistantStreamFrame,
  projectOfficialEvent,
  type ActivityStatusEventLike,
  type ProjectionRuntime,
} from './event-projection.ts'
import { PetLedger, type LedgerConfig, type LedgerInteractionResult } from './ledger.ts'
import { PanelActionRegistry, type PetPanelActionRegistration, type PetPanelActionView } from './panel-actions.ts'
import {
  DEFAULT_PET_NAME,
  DISPLAY_INSET_MAX,
  DISPLAY_SIZE_MAX,
  BUBBLE_SCALE_MAX,
  BUBBLE_SCALE_MIN,
  DISPLAY_SIZE_MIN,
  PET_NAME_MAX_LENGTH,
  loadPetPersist,
  petHomeDir,
  savePetPersist,
  type PetDisplayConfig,
} from './persist.ts'
import {
  DEFAULT_DECORATION_ID,
  decorationView,
  loadPetRegistry,
  petEntryView,
  petPackageRoot,
  type PetDefinition,
  type PetEntry,
  type PetManifest,
  type PetRegistry,
  type PetRegistryDiagnostic,
} from './registry.ts'
import { WHISPER_TTL_MS, type VoicePackOverrides, type VoicePoolsProvider } from './chatter.ts'
import { mergeVoicePacks } from './voice-pack.ts'
import type { PetRemarks } from './remarks.ts'
import type { DecorationView } from './contracts/status-decoration.ts'
import {
  defaultPetStateConfig,
  PetStateMachine,
  type PetStateConfig,
  type PetStateInput,
  type PetStateSnapshot,
} from './state.ts'
import {
  applyGameplayEffects,
  drawLotteryTier,
  initialGameplayState,
  isDeclaredMode,
  rollTouchBranch,
  rollWorkOutcome,
  settleGameplay,
  type PetGameplayManifest,
  type PetGameplayState,
} from './gameplay.ts'

const GAMEPLAY_TREATS_CURRENCY = 'treats'

export interface PetConfig {
  affinity?: Partial<AffinityConfig>
  state?: Partial<PetStateConfig>
  treats?: Partial<TreatConfig>
  persistDir?: string
  enabled?: boolean
  decorationEnabled?: boolean
  statusBubbles?: PetStatusBubbleMode
  registry?: PetRegistry
  pets?: readonly PetManifest[]
}

export interface PetSettingsSection {
  petId?: string
  visible: boolean
  size: number
  right: number
  bottom: number
  bubbleScale?: number
  enabled?: boolean
  decorationEnabled?: boolean
  statusBubbles?: PetStatusBubbleMode
}

export type PetStatusBubbleMode = 'auto' | 'off'

export const STATUS_BUBBLE_MODES: readonly PetStatusBubbleMode[] = ['auto', 'off']

export const DEFAULT_STATUS_BUBBLE_MODE: PetStatusBubbleMode = 'auto'

export function statusBubbleMode(value: unknown): PetStatusBubbleMode {
  return value === 'off' ? 'off' : DEFAULT_STATUS_BUBBLE_MODE
}

export const PET_SETTINGS_NAMESPACE = 'pet'

export interface PetSessionView {
  sessionId: string
  animation: PetStateSnapshot['animation']
  bubble: string
  phase: PetStateSnapshot['phase']
  whisper?: string
}

export const MAX_SESSION_BUBBLES = 12

export interface PetStateView {
  animation: PetStateSnapshot['animation']
  bubble?: string
  phase: PetStateSnapshot['phase']
  sessionActive: boolean
  sessions?: PetSessionView[]
  affinity: PetAffinityView
  display: PetDisplayConfig
  pet: {
    id: string
    displayName: string
    description: string
  }
  name: string
  skin?: string
  treats: {
    stocked: number
    max: number
  }
  decoration?: DecorationView
  gameplay?: PetGameplayStateView
  announcement?: PetAnnouncement
  announcements?: PetAnnouncement[]
  statusBubbles?: PetStatusBubbleMode
  panelActions?: PetPanelActionView[]
}

export type PetInteractResult = LedgerInteractionResult

export interface PetGameplayStateView {
  stats: Record<string, number>
  mode: string | null
}

export interface PetGameplayVerbResult {
  ok: boolean
  error?: string
  hit?: boolean
  state?: string
  stateMs?: number
  phrase?: string
  outcome?: 'success' | 'fail'
  prize?: { amount: number; currency: string }
  view?: PetGameplayStateView
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    pet: PetService
  }
}
interface SessionActivity {
  runtime: ProjectionRuntime
  machine: PetStateMachine
  lastInput?: PetStateInput
  whisper?: {
    text: string
    at: number
  }
}

function clampFiniteNumber(value: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback
  return Math.min(max, Math.max(min, value))
}

export class PetService extends Service {
  static inject: string[] = []

  private readonly machine: PetStateMachine
  private readonly stateConfig: PetStateConfig
  private readonly ledger: PetLedger
  private readonly registry: PetRegistry
  private readonly persistDir: string
  private enabled: boolean
  private decorationEnabled: boolean
  private statusBubbles: PetStatusBubbleMode
  private readonly announcements = new Map<string, PetAnnouncement>()
  private disposeActivity: (() => void) | undefined
  private displaySession: Session | undefined
  private voiceCache: { petId: string; overrides: VoicePackOverrides } | undefined
  private petsView: PetDefinition[] | undefined
  private readonly sessionActivity = new Map<Session, SessionActivity>()
  private readonly panelActions = new PanelActionRegistry()
  private readonly officialEventSessions = new WeakSet<Session>()
  settingsNamespaceProvider: (() => string | undefined) | undefined = undefined

  constructor(ctx: Context, config: PetConfig = {}) {
    super(ctx, 'pet')
    this.persistDir = config.persistDir ?? petHomeDir()
    this.registry = config.registry
      ?? loadPetRegistry({
        packageRoot: petPackageRoot(import.meta.url),
        ...(config.pets === undefined ? {} : { extra: config.pets }),
      })
    if (this.registry.entries.length === 0) {
      throw new Error('[dsh-pet] no valid pet manifests found; nothing to render')
    }
    let persist = loadPetPersist(this.persistDir)
    if (this.registry.byId(persist.petId) === undefined) {
      persist = { ...persist, petId: this.registry.defaultEntry().id }
    }
    const selected = this.registry.byId(persist.petId) ?? this.registry.defaultEntry()
    const ledgerConfig: LedgerConfig = {
      affinity: config.affinity,
      treats: config.treats,
      ...this.voiceLayers(selected),
    }
    this.ledger = new PetLedger(persist, ledgerConfig)
    this.stateConfig = { ...defaultPetStateConfig, ...(config.state ?? {}) }
    this.machine = new PetStateMachine(this.stateConfig)
    this.enabled = config.enabled ?? true
    this.decorationEnabled = config.decorationEnabled ?? true
    this.statusBubbles = statusBubbleMode(config.statusBubbles)

    this.syncActivity()
  }

  private voicePools(): VoicePoolsProvider {
    return () => {
      const entry = this.activeEntry()
      if (this.voiceCache !== undefined && this.voiceCache.petId === entry.id) {
        return this.voiceCache.overrides
      }
      const overrides = mergeVoicePacks(this.registry.globalVoice, entry.voice)?.overrides ?? {}
      this.voiceCache = { petId: entry.id, overrides }
      return overrides
    }
  }

  isEnabled(): boolean {
    return this.enabled
  }

  private voiceLayers(entry: PetEntry): {
    remarks?: PetRemarks
    voiceRemarks?: PetRemarks
    rankLadder?: readonly AffinityRankName[]
  } {
    const voice = mergeVoicePacks(this.registry.globalVoice, entry.voice)
    return {
      remarks: entry.remarks,
      voiceRemarks: voice?.remarks,
      rankLadder: voice?.panel?.ranks,
    }
  }

  private applyVoiceLayers(entry: PetEntry): void {
    const layers = this.voiceLayers(entry)
    this.ledger.setRemarks(layers.remarks, layers.voiceRemarks)
    this.ledger.setRankLadder(layers.rankLadder)
  }

  async state(currentSessionId?: string): Promise<PetStateView> {
    return this.view(currentSessionId)
  }

  announce(input: unknown): { ok: boolean } {
    const parsed = parseAnnouncement(input, Date.now())
    if (parsed === undefined) return { ok: false }
    const now = Date.now()
    for (const [source, entry] of this.announcements) {
      if (!announcementFresh(entry, now)) this.announcements.delete(source)
    }
    if (!this.announcements.has(parsed.source) && this.announcements.size >= MAX_ANNOUNCEMENTS) {
      let oldest = ''
      let oldestAt = Number.POSITIVE_INFINITY
      for (const [source, entry] of this.announcements) {
        if (entry.at < oldestAt) {
          oldest = source
          oldestAt = entry.at
        }
      }
      if (oldest !== '') this.announcements.delete(oldest)
    }
    this.announcements.set(parsed.source, parsed)
    return { ok: true }
  }

  private freshAnnouncements(): PetAnnouncement[] {
    const now = Date.now()
    return [...this.announcements.values()].filter(entry => announcementFresh(entry, now))
  }

  registerPanelAction(action: PetPanelActionRegistration): () => void {
    return this.panelActions.register(action)
  }

  async selectPanelAction(id: string): Promise<{ ok: boolean; error?: string }> {
    try {
      const selected = await this.panelActions.select(id, { petId: this.selectedPetId() })
      return selected ? { ok: true } : { ok: false, error: 'unknown-panel-action' }
    } catch {
      return { ok: false, error: 'panel-action-failed' }
    }
  }

  display(): PetDisplayConfig {
    return { ...this.ledger.snapshot.display }
  }

  async pets(): Promise<PetDefinition[]> {
    this.petsView ??= this.registry.entries.map(entry => petEntryView(entry, this.registry.globalVoice))
    return this.petsView
  }

  registrySnapshot(): PetRegistry {
    return this.registry
  }

  async diagnostics(): Promise<{ diagnostics: PetRegistryDiagnostic[] }> {
    return { diagnostics: this.registry.diagnostics }
  }

  private activeDecoration(): DecorationView | undefined {
    if (!this.decorationEnabled) return undefined
    const entry = this.registry.decorationById?.(DEFAULT_DECORATION_ID)
    return entry === undefined ? undefined : decorationView(entry)
  }

  activeEntry(): NonNullable<PetRegistry['entries'][number]> {
    return this.registry.byId(this.selectedPetId()) ?? this.registry.defaultEntry()
  }

  selectedPetId(): string {
    return this.ledger.snapshot.petId
  }

  petName(petId: string = this.selectedPetId()): string {
    const stored = this.ledger.snapshot.names[petId]
    if (stored !== undefined && stored.trim() !== '') return stored
    return this.registry.byId(petId)?.displayName ?? DEFAULT_PET_NAME
  }

  async setPetId(petId: string): Promise<{ ok: true; petId: string } | { ok: false; error: string }> {
    const entry = this.registry.byId(petId)
    if (entry === undefined) return { ok: false, error: 'unknown-pet' }
    this.ledger.setPetId(entry.id)
    this.applyVoiceLayers(entry)
    this.flush()
    this.syncSettingsFromPet()
    return { ok: true, petId: entry.id }
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled
    this.syncActivity()
    if (!enabled) this.resetActivity()
  }

  private syncActivity(): void {
    if (this.disposeActivity !== undefined) {
      this.disposeActivity()
      this.disposeActivity = undefined
    }
    if (!this.enabled) return
    this.disposeActivity = (() => {
      const disposers = [
        this.ctx.on('session/event', (session: Session, event: SessionEvent) => {
          const runtime = this.activityOf(session).runtime
          if ((event.type as string) === 'activity/status') {
            const payload = ((event as unknown as { data?: unknown }).data ?? {}) as ActivityStatusEventLike
            if (typeof payload.phase !== 'string' || !isActivityPhase(payload.phase)) return
            this.applyActivity(session, {
              phase: payload.phase,
              ...(typeof payload.line === 'string' ? { line: payload.line } : {}),
              ...(typeof payload.phrase === 'string' ? { phrase: payload.phrase } : {}),
            })
            if (payload.phase === 'done' && !runtime.officialEventsSeen) {
              this.rewardLegacyTurn()
            }
            return
          }

          const transition = projectOfficialEvent(event, runtime)
          if (transition === undefined) return
          runtime.officialEventsSeen = true
          this.officialEventSessions.add(session)
          this.applyActivity(session, transition.input, transition.whisper)
          if (transition.completedTurn !== undefined) {
            this.rewardTurn(String(session.id), transition.completedTurn)
          }
        }),
        this.ctx.on('agent/assistant-stream', ({ agent, frame }: { agent: { session: Session }; frame: AssistantStreamFrame }) => {
          const session = agent.session
          const runtime = this.activityOf(session).runtime
          const transition = projectAssistantStreamFrame(frame, runtime)
          if (transition === undefined) return
          runtime.officialEventsSeen = true
          this.officialEventSessions.add(session)
          this.applyActivity(session, transition.input, transition.whisper)
        }),
        this.ctx.on('session/disposed', (session: Session) => {
          this.ledger.forgetSession(String(session.id))
          this.officialEventSessions.delete(session)
          this.sessionActivity.delete(session)
          if (session !== this.displaySession) return
          this.displaySession = undefined
          const remaining = [...this.sessionActivity.entries()].at(-1)
          if (remaining !== undefined) {
            const [nextSession, activity] = remaining
            this.displaySession = nextSession
            if (activity.lastInput !== undefined) this.machine.onActivityStatus(activity.lastInput)
            this.machine.onSessionActive()
          } else {
            this.machine.onSessionDisposed()
          }
        }),
      ]
      return () => { for (const dispose of disposers) dispose() }
    })()
  }

  private resetActivity(): void {
    this.displaySession = undefined
    this.sessionActivity.clear()
    this.machine.onSessionDisposed()
  }

  private activityOf(session: Session): SessionActivity {
    let activity = this.sessionActivity.get(session)
    if (activity === undefined) {
      const runtime = emptyProjectionRuntime(this.voicePools())
      runtime.officialEventsSeen = this.officialEventSessions.has(session)
      activity = {
        runtime,
        machine: new PetStateMachine(this.stateConfig),
      }
      this.sessionActivity.set(session, activity)
    }
    return activity
  }

  private applyActivity(session: Session, input: PetStateInput, whisper?: string): void {
    const activity = this.activityOf(session)
    activity.lastInput = input
    if (whisper !== undefined) activity.whisper = { text: whisper, at: Date.now() }
    activity.machine.onActivityStatus(input)
    activity.machine.onSessionActive()
    this.sessionActivity.delete(session)
    this.sessionActivity.set(session, activity)
    while (this.sessionActivity.size > MAX_SESSION_BUBBLES) {
      const oldest = this.sessionActivity.keys().next().value
      if (oldest === undefined) break
      this.sessionActivity.delete(oldest)
    }
    this.displaySession = session
    this.machine.onActivityStatus(input)
    this.machine.onSessionActive()
  }

  async interact(kind: PetInteraction): Promise<PetInteractResult> {
    const nowMs = Date.now()
    const result = this.ledger.interact(kind, nowMs)
    if (this.ledger.takeDirty()) this.flush()
    return result
  }


  private gameplayDef(): PetGameplayManifest | undefined {
    return this.activeEntry().gameplay
  }

  private gameplayState(def: PetGameplayManifest, now: number): { petId: string; state: PetGameplayState } {
    const petId = this.selectedPetId()
    const stored = this.ledger.snapshot.gameplay[petId]
    return {
      petId,
      state: stored === undefined
        ? initialGameplayState(def, now)
        : { ...stored, stats: { ...stored.stats }, currencies: { ...stored.currencies } },
    }
  }

  private gameplayViewOf(state: PetGameplayState): PetGameplayStateView {
    const stats: Record<string, number> = {}
    for (const [name, value] of Object.entries(state.stats)) stats[name] = Math.round(value)
    const def = this.gameplayDef()
    const mode = state.mode !== null && def !== undefined && !isDeclaredMode(def, state.mode) ? null : state.mode
    return { stats, mode }
  }

  private drainGameplayTreats(state: PetGameplayState): void {
    const pending = Math.floor(state.currencies[GAMEPLAY_TREATS_CURRENCY] ?? 0)
    delete state.currencies[GAMEPLAY_TREATS_CURRENCY]
    if (pending > 0) this.ledger.grantTreats(pending)
  }

  private commitGameplay(petId: string, state: PetGameplayState): void {
    this.ledger.setGameplay(petId, state)
    if (this.ledger.takeDirty()) this.flush()
  }

  async gameplayTouch(zone?: string): Promise<PetGameplayVerbResult> {
    const def = this.gameplayDef()
    if (def === undefined) return { ok: false, error: 'no-gameplay' }
    const now = Date.now()
    const { petId, state } = this.gameplayState(def, now)
    settleGameplay(state, def, now, { sessionActive: this.machine.render().sessionActive })
    if (zone === undefined) {
      const boost = def.touch?.clickBoost
      if (boost === undefined) return { ok: false, error: 'no-touch' }
      const amount = boost.min + Math.floor(Math.random() * (boost.max - boost.min + 1))
      if (amount > 0) applyGameplayEffects(state, def, [{ stat: boost.stat, amount }])
      this.drainGameplayTreats(state)
      this.commitGameplay(petId, state)
      return { ok: true, hit: false, view: this.gameplayViewOf(state) }
    }
    const target = def.touch?.zones.find(entry => entry.name === zone)
    if (target === undefined) return { ok: false, error: 'unknown-zone' }
    const branch = rollTouchBranch(target, Math.random)
    if (branch === undefined) {
      this.drainGameplayTreats(state)
      this.commitGameplay(petId, state)
      return { ok: true, hit: false, view: this.gameplayViewOf(state) }
    }
    if (branch.effects !== undefined) applyGameplayEffects(state, def, branch.effects)
    const phrase = branch.phrases !== undefined && branch.phrases.length > 0
      ? branch.phrases[Math.floor(Math.random() * branch.phrases.length)]
      : undefined
    this.drainGameplayTreats(state)
    this.commitGameplay(petId, state)
    return {
      ok: true,
      hit: true,
      ...(branch.state === undefined ? {} : { state: branch.state }),
      ...(branch.stateMs === undefined ? {} : { stateMs: branch.stateMs }),
      ...(phrase === undefined ? {} : { phrase }),
      view: this.gameplayViewOf(state),
    }
  }

  async gameplaySetMode(mode: string | null): Promise<PetGameplayVerbResult> {
    const def = this.gameplayDef()
    if (def === undefined) return { ok: false, error: 'no-gameplay' }
    if (mode === 'work' && def.work === undefined) return { ok: false, error: 'no-work' }
    if (mode === 'sleep' && def.sleep === undefined) return { ok: false, error: 'no-sleep' }
    if (mode !== null && !isDeclaredMode(def, mode)) return { ok: false, error: 'unknown-mode' }
    const now = Date.now()
    const { petId, state } = this.gameplayState(def, now)
    settleGameplay(state, def, now, { sessionActive: this.machine.render().sessionActive })
    if (state.mode !== mode) state.restoreCarryMs = 0
    state.mode = mode
    this.drainGameplayTreats(state)
    this.commitGameplay(petId, state)
    return { ok: true, view: this.gameplayViewOf(state) }
  }

  async gameplayWorkTick(): Promise<PetGameplayVerbResult> {
    const def = this.gameplayDef()
    if (def?.work === undefined) return { ok: false, error: 'no-work' }
    const now = Date.now()
    const { petId, state } = this.gameplayState(def, now)
    if (state.mode !== 'work') return { ok: false, error: 'not-working' }
    settleGameplay(state, def, now, { sessionActive: this.machine.render().sessionActive })
    const outcome = rollWorkOutcome(def.work, Math.random)
    const effects = outcome === 'success' ? def.work.success?.effects : def.work.fail?.effects
    if (effects !== undefined) applyGameplayEffects(state, def, effects)
    this.drainGameplayTreats(state)
    this.commitGameplay(petId, state)
    return { ok: true, outcome, view: this.gameplayViewOf(state) }
  }

  async gameplayBuy(itemId: string): Promise<PetGameplayVerbResult> {
    const def = this.gameplayDef()
    if (def === undefined) return { ok: false, error: 'no-gameplay' }
    const item = def.shop?.items.find(entry => entry.id === itemId)
    if (item === undefined) return { ok: false, error: 'unknown-item' }
    const now = Date.now()
    const { petId, state } = this.gameplayState(def, now)
    settleGameplay(state, def, now, { sessionActive: this.machine.render().sessionActive })
    const treats = item.currency === GAMEPLAY_TREATS_CURRENCY
    const balance = treats ? this.ledger.snapshot.treats.treats : (state.currencies[item.currency] ?? 0)
    if (balance < item.price) {
      return { ok: false, error: 'insufficient-funds', view: this.gameplayViewOf(state) }
    }
    if (treats) this.ledger.spendTreats(item.price)
    else state.currencies[item.currency] = balance - item.price
    if (item.effects !== undefined) applyGameplayEffects(state, def, item.effects)
    let prize: PetGameplayVerbResult['prize']
    if (item.lottery !== undefined) {
      if (item.lottery.effects !== undefined) applyGameplayEffects(state, def, item.lottery.effects)
      const tier = drawLotteryTier(item.lottery, Math.random)
      const prizeCurrency = tier.currency ?? item.lottery.currency ?? item.currency
      if (prizeCurrency === GAMEPLAY_TREATS_CURRENCY) this.ledger.grantTreats(tier.prize)
      else state.currencies[prizeCurrency] = (state.currencies[prizeCurrency] ?? 0) + tier.prize
      prize = { amount: tier.prize, currency: prizeCurrency }
    }
    this.drainGameplayTreats(state)
    this.commitGameplay(petId, state)
    return { ok: true, ...(prize === undefined ? {} : { prize }), view: this.gameplayViewOf(state) }
  }

  async setVisible(visible: boolean): Promise<{ ok: true; display: PetDisplayConfig }> {
    this.ledger.setDisplay({ ...this.ledger.snapshot.display, visible })
    this.flush()
    this.syncSettingsFromPet()
    return { ok: true, display: this.ledger.snapshot.display }
  }

  private persistedSkin(entry: NonNullable<PetRegistry['entries'][number]>): string | undefined {
    const stored = this.ledger.petSkin(entry.id)
    if (stored === undefined) return undefined
    return entry.frames2d?.skins?.some(skin => skin.id === stored) === true ? stored : undefined
  }

  async setSkin(skin: string | undefined): Promise<{ ok: true; skin?: string } | { ok: false; error: string }> {
    const entry = this.activeEntry()
    const declared = entry.frames2d?.skins ?? []
    if (skin === undefined) {
      this.ledger.setPetSkin(entry.id, undefined)
      this.flush()
      return { ok: true }
    }
    if (!declared.some(candidate => candidate.id === skin)) return { ok: false, error: 'unknown-skin' }
    this.ledger.setPetSkin(entry.id, skin)
    this.flush()
    return { ok: true, skin }
  }

  async setConfig(patch: Partial<PetDisplayConfig>): Promise<{ ok: true; display: PetDisplayConfig }> {
    const current = this.ledger.snapshot.display
    const next = { ...current, ...patch }
    next.size = Math.round(clampFiniteNumber(next.size, DISPLAY_SIZE_MIN, DISPLAY_SIZE_MAX, current.size))
    next.right = Math.round(clampFiniteNumber(next.right, 0, DISPLAY_INSET_MAX, current.right))
    next.bottom = Math.round(clampFiniteNumber(next.bottom, 0, DISPLAY_INSET_MAX, current.bottom))
    next.bubbleScale = clampFiniteNumber(next.bubbleScale, BUBBLE_SCALE_MIN, BUBBLE_SCALE_MAX, current.bubbleScale)
    this.ledger.setDisplay(next)
    this.flush()
    this.syncSettingsFromPet()
    return { ok: true, display: this.ledger.snapshot.display }
  }

  async setName(name: string): Promise<{ ok: true; name: string } | { ok: false; error: string }> {
    const trimmed = name.trim()
    if (trimmed === '') return { ok: false, error: 'name-empty' }
    if (trimmed.length > PET_NAME_MAX_LENGTH) return { ok: false, error: 'name-too-long' }
    this.ledger.setPetName(this.selectedPetId(), trimmed)
    this.flush()
    return { ok: true, name: trimmed }
  }

  applySettingsSection(section: PetSettingsSection): void {
    this.decorationEnabled = section.decorationEnabled ?? true
    this.statusBubbles = statusBubbleMode(section.statusBubbles)
    const selected = typeof section.petId === 'string' ? this.registry.byId(section.petId) : undefined
    if (selected !== undefined) {
      this.ledger.setPetId(selected.id)
      this.applyVoiceLayers(selected)
    } else if (section.petId !== undefined) {
      this.syncSettingsFromPet()
    }
    const next = { ...this.ledger.snapshot.display }
    next.visible = section.visible
    next.size = Math.round(clampFiniteNumber(section.size, DISPLAY_SIZE_MIN, DISPLAY_SIZE_MAX, next.size))
    next.right = Math.round(clampFiniteNumber(section.right, 0, DISPLAY_INSET_MAX, next.right))
    next.bottom = Math.round(clampFiniteNumber(section.bottom, 0, DISPLAY_INSET_MAX, next.bottom))
    next.bubbleScale = clampFiniteNumber(section.bubbleScale ?? next.bubbleScale, BUBBLE_SCALE_MIN, BUBBLE_SCALE_MAX, next.bubbleScale)
    this.ledger.setDisplay(next)
    this.flush()
  }

  private syncSettingsFromPet(): void {
    const settings = this.ctx.get('settings', false) as { update(ns: string, patch: object): Promise<void> } | undefined
    if (settings === undefined) return
    const ns = this.settingsNamespaceProvider?.() ?? PET_SETTINGS_NAMESPACE
    const snapshot = this.ledger.snapshot
    void settings.update(ns, {
      visible: snapshot.display.visible,
      size: snapshot.display.size,
      right: snapshot.display.right,
      bottom: snapshot.display.bottom,
      petId: snapshot.petId,
    }).catch(() => {
    })
  }

  private rewardTurn(sessionId: string, turn: number): void {
    if (this.ledger.rewardTurn(sessionId, turn, Date.now())) this.flush()
  }

  private rewardLegacyTurn(): void {
    if (this.ledger.rewardLegacyTurn(Date.now())) this.flush()
  }

  private view(currentSessionId?: string): PetStateView {
    const snapshot = this.machine.render()
    const entry = this.activeEntry()
    const sessions: PetSessionView[] = []
    for (const [session, activity] of [...this.sessionActivity.entries()].reverse()) {
      if (sessions.length >= MAX_SESSION_BUBBLES) break
      if (session.header?.origin === 'subagent') continue
      const perSession = activity.machine.render()
      if (perSession.bubble === undefined) continue
      const whisper = activity.whisper
      const freshWhisper = whisper !== undefined && Date.now() - whisper.at < WHISPER_TTL_MS
        ? whisper.text
        : undefined
      sessions.push({
        sessionId: String(session.id),
        animation: perSession.animation,
        bubble: perSession.bubble,
        phase: perSession.phase,
        ...(freshWhisper === undefined ? {} : { whisper: freshWhisper }),
      })
    }
    if (currentSessionId !== undefined) {
      const index = sessions.findIndex(session => session.sessionId === currentSessionId)
      if (index > 0) sessions.unshift(sessions.splice(index, 1)[0]!)
    }
    const decoration = this.activeDecoration()
    const gameplayDef = this.gameplayDef()
    let gameplay: PetGameplayStateView | undefined
    if (gameplayDef !== undefined) {
      const { state } = this.gameplayState(gameplayDef, Date.now())
      settleGameplay(state, gameplayDef, Date.now(), { sessionActive: snapshot.sessionActive })
      gameplay = this.gameplayViewOf(state)
    }
    const announcements = this.freshAnnouncements()
    const announcement = announcements.reduce<PetAnnouncement | undefined>(
      (freshest, entry) => freshest === undefined || entry.at > freshest.at ? entry : freshest,
      undefined,
    )
    const skin = this.persistedSkin(entry)
    const panelActions = this.panelActions.views()
    return {
      animation: snapshot.animation,
      ...(snapshot.bubble === undefined ? {} : { bubble: snapshot.bubble }),
      phase: snapshot.phase,
      sessionActive: snapshot.sessionActive,
      sessions,
      ...(decoration === undefined ? {} : { decoration }),
      ...(announcement === undefined ? {} : { announcement }),
      ...(announcements.length === 0 ? {} : { announcements }),
      statusBubbles: this.statusBubbles,
      ...(panelActions.length === 0 ? {} : { panelActions }),
      affinity: this.ledger.affinityView(Date.now()),
      display: { ...this.ledger.snapshot.display, visible: this.isEnabled() && this.ledger.snapshot.display.visible },
      pet: {
        id: entry.id,
        displayName: entry.displayName,
        description: entry.description,
      },
      name: this.petName(),
      ...(skin === undefined ? {} : { skin }),
      treats: {
        stocked: this.ledger.snapshot.treats.treats,
        max: this.ledger.treatMax,
      },
      ...(gameplay === undefined ? {} : { gameplay }),
    }
  }

  private flush(): void {
    try {
      savePetPersist(this.ledger.snapshot, this.persistDir)
    } catch {
    }
  }
}
