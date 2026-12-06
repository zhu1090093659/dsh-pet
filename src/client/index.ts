
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type { ISessions } from '@deepseek-ai/dsh-api-session-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-api-remotes/client'
import type { ConfigForm, ConfigFormSnapshot } from '@deepseek-ai/dsh-client-ui-settings/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type {} from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type { PetDisplayConfig } from '../persist.ts'
import type { PetGameplayVerbResult, PetInteractResult, PetStateView } from '../service.ts'
import type { PetInteraction } from '../affinity.ts'
import type { PetDefinition } from '../registry.ts'
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { createPetStore, type PetStoreInstance } from './pet-store.ts'
import { createWorkTickGate } from './work-tick-gate.ts'
import { PetDockEntry, type PetInjected } from './PetDockEntry.tsx'
import { defaultPetRendererRegistry } from './renderers/registry.ts'
import { live2dRenderer } from './renderers/live2d.ts'
import { frames2dRenderer } from './renderers/frames2d.ts'
import { registerPetUiTeardown, takeoverPetUiTeardown } from './ui-teardown.ts'
import { PetSettingsCardController, type PetSettings } from './PetSettingsCard.tsx'
import { installPetSettingsRegistration } from './settings-registration.ts'
import { NS, en, zh } from './locales.ts'
import { mainViewSessionId } from './main-session.ts'
import { reportDailyHeartbeat } from './telemetry.ts'

interface PetHttpApi {
  state(currentSessionId?: string): Promise<PetStateView>
  pets(): Promise<PetDefinition[]>
  interact(kind: PetInteraction): Promise<PetInteractResult>
  setVisible(visible: boolean): Promise<{ ok: true; display: PetDisplayConfig }>
  setConfig(patch: Partial<PetDisplayConfig>): Promise<{ ok: true; display: PetDisplayConfig }>
  setName(name: string): Promise<{ ok: true; name: string } | { ok: false; error: string }>
  setPet(petId: string): Promise<{ ok: true; petId: string } | { ok: false; error: string }>
  panelAction(id: string): Promise<{ ok: boolean; error?: string }>
  setSkin(skin?: string): Promise<{ ok: boolean; error?: string; skin?: string }>
  gameplayTouch(zone?: string): Promise<PetGameplayVerbResult>
  gameplaySetMode(mode: string | null): Promise<PetGameplayVerbResult>
  gameplayWorkTick(): Promise<PetGameplayVerbResult>
  gameplayBuy(item: string): Promise<PetGameplayVerbResult>
}

async function petFetch<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(path, body === undefined
    ? {}
    : {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
  if (!response.ok) {
    throw new Error('pet ' + path + ' failed: ' + response.status)
  }
  return (await response.json()) as T
}

const petApi: PetHttpApi = {
  state: (currentSessionId) => petFetch('/api/pet/state'
    + (currentSessionId === undefined ? '' : '?current=' + encodeURIComponent(currentSessionId))),
  pets: () => petFetch('/api/pet/pets'),
  interact: (kind) => petFetch('/api/pet/interact', { kind }),
  setVisible: (visible) => petFetch('/api/pet/set-visible', { visible }),
  setConfig: (patch) => petFetch('/api/pet/set-config', patch),
  setName: (name) => petFetch('/api/pet/set-name', { name }),
  setPet: (petId) => petFetch('/api/pet/set-pet', { petId }),
  panelAction: (id) => petFetch('/api/pet/panel-action', { id }),
  setSkin: (skin) => petFetch('/api/pet/set-skin', skin === undefined ? {} : { skin }),
  gameplayTouch: (zone) => petFetch('/api/pet/gameplay/touch', zone === undefined ? {} : { zone }),
  gameplaySetMode: (mode) => petFetch('/api/pet/gameplay/mode', { mode }),
  gameplayWorkTick: () => petFetch('/api/pet/gameplay/work-tick', {}),
  gameplayBuy: (item) => petFetch('/api/pet/gameplay/buy', { item }),
}

const POLL_MS = 2000

const PET_SETTINGS_NS = 'pet'

export const inject = ['slots', 'locale', 'connection', 'configForms', 'remote', 'sessions', 'uiWorkspace']

export type { PetInjected, PetDockEntryProps } from './PetDockEntry.tsx'
export type { PetSpriteProps } from './PetSprite.tsx'
export type { PetUiState, PetFeedback } from './pet-store.ts'
export type { PetSettingsCardFace, PetSettingsCardState } from './PetSettingsCard.tsx'
export type { PetSettingsSectionProps } from './PetSettingsCard.tsx'
export type { PetDefinition } from '../registry.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    webUiSettings?: {
      bind<S>(spec: { namespace: string; decode?: (section: unknown) => S | undefined }): ConfigForm<S>
    }
  }
}

const AGGREGATE_ENTRY_ID = 'web-ui-pet'
const PET_ENTRY_IDS: readonly string[] = [AGGREGATE_ENTRY_ID, 'ui-pet', PET_SETTINGS_NS]

export const BINDER_RETRY_MS = 250
const BINDER_ATTEMPTS = 24

function pendingSnapshot<T>(status: 'loading' | 'unavailable'): ConfigFormSnapshot<T> {
  return { status, value: undefined, base: undefined, user: undefined, revision: undefined, writable: false }
}

class DeferredSettingsForm implements ConfigForm<PetSettings> {
  private ctx: ClientContext
  private current: ConfigForm<PetSettings> | undefined
  private readonly listeners = new Set<() => void>()
  private unsubscribeCurrent: (() => void) | undefined
  private retryTimer: number | undefined
  private attempts = 0
  private disposed = false
  private readonly fallback: ConfigForm<PetSettings>
  private fallbackUnsubscribe: (() => void) | undefined

  constructor(ctx: ClientContext) {
    this.ctx = ctx
    this.fallback = ctx.configForms.get<PetSettings>(this.resolveFallbackEntryId())
    if (!this.resolve() && !this.fallbackSettled()) this.scheduleRetry()
    else if (this.current === undefined) this.adoptFallback()
  }

  private fallbackSettled(): boolean {
    try {
      return this.fallback.getSnapshot().status === 'ready'
    } catch {
      return false
    }
  }

  private resolveFallbackEntryId(): string {
    try {
      const served = this.ctx.configForms.describe().getSnapshot().view?.namespaces.map(view => view.ns)
      if (served && served.length > 0) {
        const hit = PET_ENTRY_IDS.find(id => served.includes(id))
        if (hit !== undefined) return hit
      }
    } catch {
    }
    return PET_SETTINGS_NS
  }

  private resolve(): boolean {
    if (this.disposed) return false
    let binder: { bind?: unknown } | undefined
    try {
      binder = this.ctx.get('webUiSettings') as { bind?: unknown } | undefined
    } catch {
      binder = undefined
    }
    if (binder === undefined || typeof binder.bind !== 'function') return false
    let bound: ConfigForm<PetSettings>
    try {
      bound = (binder as { bind: <T>(spec: { namespace: string }) => ConfigForm<T> })
        .bind<PetSettings>({ namespace: PET_SETTINGS_NS })
    } catch {
      return false
    }
    this.current = bound
    this.unsubscribeCurrent?.()
    this.unsubscribeCurrent = bound.subscribe(() => this.publish())
    this.publish()
    return true
  }

  private adoptFallback(): void {
    this.current = this.fallback
    this.fallbackUnsubscribe ??= this.fallback.subscribe(() => this.publish())
    this.unsubscribeCurrent = this.fallbackUnsubscribe
    this.publish()
  }

  private scheduleRetry(): void {
    if (this.disposed) return
    if (this.attempts >= BINDER_ATTEMPTS) {
      this.adoptFallback()
      return
    }
    this.attempts += 1
    this.retryTimer = window.setTimeout(() => {
      this.retryTimer = undefined
      if (this.disposed) return
      if (this.resolve()) return
      if (this.fallbackSettled()) {
        this.attempts = BINDER_ATTEMPTS
        this.adoptFallback()
        return
      }
      this.scheduleRetry()
    }, BINDER_RETRY_MS)
  }

  private publish(): void {
    for (const listener of this.listeners) listener()
  }

  private snapshot(): ConfigFormSnapshot<PetSettings> {
    return this.current?.getSnapshot() ?? pendingSnapshot<PetSettings>(this.attempts >= BINDER_ATTEMPTS ? 'unavailable' : 'loading')
  }

  getSnapshot(): ConfigFormSnapshot<PetSettings> {
    return this.snapshot()
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  mutate(ops: Parameters<ConfigForm<PetSettings>['mutate']>[0], expectedRevision?: number): Promise<boolean> {
    return this.current?.mutate(ops, expectedRevision) ?? Promise.resolve(false)
  }

  set(field: string, value: unknown): Promise<boolean> {
    return this.current?.set(field, value) ?? Promise.resolve(false)
  }

  unset(field: string): Promise<boolean> {
    return this.current?.unset(field) ?? Promise.resolve(false)
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    if (this.retryTimer !== undefined) {
      window.clearTimeout(this.retryTimer)
      this.retryTimer = undefined
    }
    this.unsubscribeCurrent?.()
    this.unsubscribeCurrent = undefined
    this.current = undefined
    this.listeners.clear()
    this.fallbackUnsubscribe?.()
    this.fallbackUnsubscribe = undefined
  }
}


const workTickGate = createWorkTickGate()

function activeWorkTickMs(store: PetStoreInstance): number | undefined {
  const state = store.getSnapshot()
  const definition = state.pets.find((entry) => entry.id === state.snapshot?.pet.id)
  return definition?.gameplay?.work?.tickMs
}

export function apply(ctx: ClientContext): void {
  reportDailyHeartbeat([{ name: '@linxin666/dsh-pet' }])

  ctx.effect(() => {
    try {
      return ctx.locale.register(NS, { zh, en })
    } catch {
      return () => {}
    }
  }, 'pet: dictionaries')

  defaultPetRendererRegistry.register(live2dRenderer)
  defaultPetRendererRegistry.register(frames2dRenderer)

  const settingsForm = new DeferredSettingsForm(ctx)
  const enabled = (): boolean => {
    const snapshot = settingsForm.getSnapshot()
    return snapshot.status === 'ready'
      ? snapshot.value?.enabled ?? true
      : snapshot.status === 'unavailable'
  }

  const petSettings = new PetSettingsCardController(settingsForm)
  const disposeSettingsRegistration = installPetSettingsRegistration(ctx, petSettings)
  ctx.effect(() => () => {
    disposeSettingsRegistration()
    petSettings.dispose()
  }, 'pet: settings page')

  let disposeUi: (() => void) | undefined
  let clearUiTeardown: (() => void) | undefined
  let uiDead = false
  const killUi = (): void => {
    if (uiDead) return
    uiDead = true
    clearUiTeardown?.()
    clearUiTeardown = undefined
    disposeUi?.()
    disposeUi = undefined
  }
  const syncUi = (): void => {
    if (!uiDead && enabled() && disposeUi === undefined) {
      const petStore: PetStoreInstance = createPetStore().create()
      const setSnapshot = petStore.actions.setSnapshot
      const setPets = petStore.actions.setPets
      const setState = petStore.actions.setState
      const setFeedback = petStore.actions.setFeedback

      const sessions = ctx.sessions as unknown as ISessions
      const currentSessionId = (): string | undefined => mainViewSessionId(sessions.list.getSnapshot().byId)

      let petsLoaded = false
      let stateSeq = 0
      const pollNow = (): void => {
        if (!petsLoaded) {
          petApi.pets().then((list) => {
            petsLoaded = true
            setPets(list)
          }, () => {
          })
        }
        const seq = stateSeq + 1
        stateSeq = seq
        petApi.state(currentSessionId()).then((snapshot) => {
          if (seq !== stateSeq) return
          setSnapshot(snapshot)
        }, () => {
          if (seq !== stateSeq) return
          setState('error', 'pet.state transport error')
        })
      }

      const disposePoll = ctx.effect(() => {
        let timer: number | undefined
        const stop = (): void => {
          if (timer !== undefined) {
            window.clearInterval(timer)
            timer = undefined
          }
        }
        const start = (): void => {
          if (timer === undefined && document.visibilityState === 'visible') {
            timer = window.setInterval(pollNow, POLL_MS)
          }
        }
        const onVisibility = (): void => {
          if (document.visibilityState === 'visible') {
            pollNow()
            start()
          } else {
            stop()
          }
        }
        start()
        document.addEventListener('visibilitychange', onVisibility)
        return () => {
          stop()
          document.removeEventListener('visibilitychange', onVisibility)
        }
      }, 'pet: poll')

      const disposeSessionWatch = ctx.effect(() => {
        const unsubscribe = sessions.list.subscribe(() => {
          if (document.visibilityState === 'visible') pollNow()
        })
        return unsubscribe
      }, 'pet: current-session watch')

      const openSession = (sessionId: string): void => {
        const list = sessions.list.getSnapshot()
        if ((list.byId as any)[sessionId] === undefined) return
        ctx.uiWorkspace.openSession(sessionId as never)
      }

      const injected = (): PetInjected => ({
        store: petStore,
        ensure: pollNow,
        openSession,
        pet: () => {
          petApi.interact('pet').then((result) => {
            setFeedback({
              text: result.reaction,
              kind: 'pet',
              at: Date.now(),
            })
          }, () => {
          })
        },
        feed: () => {
          petApi.interact('feed').then((result) => {
            setFeedback({
              text: result.reaction,
              kind: 'feed',
              at: Date.now(),
            })
          }, () => {
          })
        },
        hide: () => {
          petApi.setVisible(false).then(() => {
            pollNow()
          }, () => {
          })
        },
        summon: () => {
          petApi.setVisible(true).then(() => {
            pollNow()
          }, () => {
          })
        },
        dragEnd: (right, bottom) => {
          petApi.setConfig({ right, bottom }).then(() => {
            pollNow()
          }, () => {
          })
        },
        rename: (name) => {
          petApi.setName(name).then((result) => {
            if (result.ok) pollNow()
          }, () => {
          })
        },
        panelAction: (id) => {
          petApi.panelAction(id).then((result) => {
            if (result.ok) pollNow()
          }, () => {
          })
        },
        feedbackDone: () => {
          setFeedback(null)
        },
        gameplay: {
          touch: (zone) => petApi.gameplayTouch(zone),
          setSkin: (skin) => petApi.setSkin(skin).then((result) => {
            if (result.ok) pollNow()
            return result
          }, () => ({ ok: false, error: 'transport' })),
          
          setMode: async (mode) => {
            if (mode === 'work') workTickGate.reset()
            return petApi.gameplaySetMode(mode)
          },
          workTick: async () => {
            if (!workTickGate.allow(activeWorkTickMs(petStore))) {
              return { ok: true } as PetGameplayVerbResult
            }
            return petApi.gameplayWorkTick()
          },
          buy: (item) => petApi.gameplayBuy(item),
        },
      })

      takeoverPetUiTeardown()
      for (const stale of Array.from(document.querySelectorAll('div[data-dsh-pet-root]'))) {
        stale.remove()
      }
      const container = document.createElement('div')
      container.dataset.dshPetRoot = ''
      container.dataset.dshPlugin = 'pet'
      document.body.appendChild(container)
      const petRoot = createRoot(container)
      const renderPet = (): void => {
        petRoot.render(createElement(PetDockEntry, {
          ...injected(),
          t: ctx.locale.bind(NS),
          lang: ctx.locale.getLocale().active,
          portalTarget: container,
        }))
      }
      renderPet()
      const unsubscribeLocale = ctx.locale.subscribe(renderPet)

      let uiGone = false
      disposeUi = () => {
        if (uiGone) return
        uiGone = true
        clearUiTeardown?.()
        clearUiTeardown = undefined
        unsubscribeLocale()
        petRoot.unmount()
        container.remove()
        disposePoll()
        disposeSessionWatch()
        disposeUi = undefined
      }
      clearUiTeardown = registerPetUiTeardown(() => {
        uiDead = true
        disposeUi?.()
      })
    } else if (!uiDead && !enabled() && disposeUi !== undefined) {
      disposeUi()
      disposeUi = undefined
    }
  }
  const unsubscribeSettings = settingsForm.subscribe(syncUi)
  ctx.effect(
    () => () => {
      unsubscribeSettings()
      settingsForm.dispose()
      killUi()
    },
    'pet: client lifecycle',
  )
  syncUi()
}
