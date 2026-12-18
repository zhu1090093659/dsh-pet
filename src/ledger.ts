
import {
  applyInteraction,
  affinityViewOf,
  applyTurnReward,
  defaultAffinityConfig,
  type AffinityConfig,
  type AffinityRankName,
  type PetAffinityView,
  type PetInteraction,
} from './affinity.ts'
import {
  consumeTreat,
  defaultTreatConfig,
  normalizeTreatConfig,
  settleTreatGrants,
  type TreatConfig,
} from './treats.ts'
import { RemarkPicker, type PetRemarks } from './remarks.ts'
import type { PetDisplayConfig, PetPersist } from './persist.ts'
import type { PetGameplayState } from './gameplay.ts'

export interface LedgerConfig {
  affinity?: Partial<AffinityConfig>
  treats?: Partial<TreatConfig>
  remarks?: PetRemarks
  voiceRemarks?: PetRemarks
  rankLadder?: readonly AffinityRankName[]
}

export interface LedgerInteractionResult {
  reaction: string
  delta: number
  affinity: PetAffinityView
}

export class PetLedger {
  private readonly affinityConfig: AffinityConfig
  private readonly treatConfig: TreatConfig
  private picker: RemarkPicker
  private rankLadder: readonly AffinityRankName[] | undefined
  private current: PetPersist
  private rewardedTurns = new Map<string, number>()
  private lastLegacyTurnRewardAt = 0
  private dirty = false

  constructor(persist: PetPersist, config: LedgerConfig = {}) {
    this.affinityConfig = { ...defaultAffinityConfig, ...(config.affinity ?? {}) }
    this.treatConfig = normalizeTreatConfig(config.treats ?? defaultTreatConfig)
    this.picker = new RemarkPicker(config.remarks, config.voiceRemarks)
    this.rankLadder = config.rankLadder
    this.current = persist
  }

  get affinity(): AffinityConfig {
    return this.affinityConfig
  }

  get snapshot(): PetPersist {
    return this.current
  }

  get treatMax(): number {
    return this.treatConfig.maxTreats
  }

  takeDirty(): boolean {
    const was = this.dirty
    this.dirty = false
    return was
  }

  forgetSession(sessionId: string): void {
    this.rewardedTurns.delete(sessionId)
  }

  setDisplay(display: PetDisplayConfig): void {
    this.current = { ...this.current, display }
    this.dirty = true
  }

  setPetId(petId: string): void {
    if (this.current.petId === petId) return
    this.current = { ...this.current, petId }
    this.dirty = true
  }

  setGameplay(petId: string, gameplay: PetGameplayState): void {
    this.current = { ...this.current, gameplay: { ...this.current.gameplay, [petId]: gameplay } }
    this.dirty = true
  }

  setPetName(petId: string, name: string): void {
    this.current = { ...this.current, names: { ...this.current.names, [petId]: name } }
    this.dirty = true
  }

  setPetSkin(petId: string, skinId: string | undefined): void {
    const skins = this.current.skins
    if (skinId === undefined) {
      if (skins[petId] === undefined) return
      const next = { ...skins }
      delete next[petId]
      this.current = { ...this.current, skins: next }
    } else {
      if (skins[petId] === skinId) return
      this.current = { ...this.current, skins: { ...skins, [petId]: skinId } }
    }
    this.dirty = true
  }

  petSkin(petId: string): string | undefined {
    return this.current.skins[petId]
  }

  setRemarks(remarks?: PetRemarks, voiceRemarks?: PetRemarks): void {
    this.picker = new RemarkPicker(remarks, voiceRemarks)
  }

  setRankLadder(ladder?: readonly AffinityRankName[]): void {
    this.rankLadder = ladder
  }

  settleTreats(nowMs: number): boolean {
    const settlement = settleTreatGrants(
      this.current.treats,
      this.current.affinity.turns,
      nowMs,
      this.treatConfig,
    )
    if (settlement.ledger === this.current.treats) return false
    this.current = { ...this.current, treats: settlement.ledger }
    this.dirty = true
    return true
  }

  grantTreats(amount: number): boolean {
    if (!Number.isFinite(amount) || amount <= 0) return false
    const gain = Math.floor(amount)
    if (gain <= 0) return false
    const stock = Number.isFinite(this.current.treats.treats) ? Math.max(0, Math.floor(this.current.treats.treats)) : 0
    const capped = Math.min(this.treatConfig.maxTreats, stock + gain)
    if (capped === this.current.treats.treats) return false
    this.current = { ...this.current, treats: { ...this.current.treats, treats: capped } }
    this.dirty = true
    return true
  }

  spendTreats(amount: number): { ok: boolean } {
    if (!Number.isInteger(amount) || amount <= 0) return { ok: false }
    const stock = Number.isFinite(this.current.treats.treats) ? Math.floor(this.current.treats.treats) : 0
    if (stock < amount) return { ok: false }
    this.current = { ...this.current, treats: { ...this.current.treats, treats: stock - amount } }
    this.dirty = true
    return { ok: true }
  }

  rewardTurn(sessionId: string, turn: number, nowMs: number): boolean {
    if (!Number.isFinite(turn) || !Number.isFinite(nowMs)) return false
    const last = this.rewardedTurns.get(sessionId) ?? 0
    if (turn <= last) return false
    this.rewardedTurns.set(sessionId, turn)
    let changed = this.applyTurnReward()
    if (this.settleTreats(nowMs)) changed = true
    return changed
  }

  rewardLegacyTurn(nowMs: number): boolean {
    if (!Number.isFinite(nowMs)) return false
    if (nowMs - this.lastLegacyTurnRewardAt < 5_000) return false
    this.lastLegacyTurnRewardAt = nowMs
    let changed = this.applyTurnReward()
    if (this.settleTreats(nowMs)) changed = true
    return changed
  }

  private applyTurnReward(): boolean {
    this.current = {
      ...this.current,
      affinity: applyTurnReward(this.current.affinity, this.affinityConfig),
    }
    this.dirty = true
    return true
  }

  interact(kind: PetInteraction, nowMs: number): LedgerInteractionResult {
    if (kind === 'feed') this.settleTreats(nowMs)
    const before = this.current.affinity
    const outcome = applyInteraction(before, kind, nowMs, this.affinityConfig)
    if (kind === 'feed' && !outcome.accepted) {
      this.current = { ...this.current, affinity: outcome.affinity }
      this.dirty = true
      return {
        reaction: this.picker.pickAt('feedCooldown', before.feedRejects),
        delta: 0,
        affinity: this.affinityView(nowMs),
      }
    }
    if (kind === 'feed') {
      const consume = consumeTreat(this.current.treats)
      if (!consume.ok) {
        return {
          reaction: this.picker.pick('noTreats'),
          delta: 0,
          affinity: this.affinityView(nowMs),
        }
      }
      this.current = { ...this.current, treats: consume.ledger }
      this.dirty = true
    }
    this.current = { ...this.current, affinity: outcome.affinity }
    this.dirty = true
    const count = kind === 'pet'
      ? outcome.accepted ? before.pets : before.petRejects
      : before.feeds
    return {
      reaction: this.picker.pickAt(outcome.accepted ? kind : 'petCooldown', count),
      delta: outcome.delta,
      affinity: this.affinityView(nowMs),
    }
  }

  affinityView(nowMs: number): PetAffinityView {
    return affinityViewOf(this.current.affinity, nowMs, this.affinityConfig, this.rankLadder)
  }
}
