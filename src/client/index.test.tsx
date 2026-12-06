// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
vi.mock('@deepseek-ai/dsh-client-store', () => ({
  defineStore: (spec: {
    init: () => unknown
    actions: Record<string, (draft: never, ...args: never[]) => void>
  }) => ({
    create: () => {
      let value = spec.init()
      const listeners = new Set<() => void>()
      const actions: Record<string, (...args: unknown[]) => void> = {}
      for (const [name, fn] of Object.entries(spec.actions)) {
        actions[name] = (...args: unknown[]) => {
          fn(value as never, ...(args as never[]))
          for (const listener of listeners) listener()
        }
      }
      return {
        getSnapshot: () => value,
        subscribe: (listener: () => void) => {
          listeners.add(listener)
          return () => { listeners.delete(listener) }
        },
        actions,
      }
    },
  }),
  createSnapshotStore: (init: unknown) => {
    let value = init
    const listeners = new Set<() => void>()
    return {
      getSnapshot: () => value,
      set: (next: unknown) => { value = next; for (const listener of listeners) listener() },
      update: (mutator: (draft: never) => void) => { mutator(value as never); for (const listener of listeners) listener() },
      subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } },
    }
  },
}))
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import { apply, BINDER_RETRY_MS } from './index.ts'

beforeAll(() => {
  document.documentElement.lang = 'zh'
})

interface FakeClientLifecycle {
  ctx: ClientContext
  dispose(): void
  settingsListenerCount(): number
  emitSettings(): void
  sessionsListenerCount(): number
  setEnabled(enabled: boolean): void
  boundNamespaces(): string[]
  localeSeats(): string[]
  publishFamilyBinder(enabled: boolean): void
  settleFallback(status: FallbackStatus): void
}

type FallbackStatus = 'ready' | 'loading' | 'unavailable'

const activeLifecycles: FakeClientLifecycle[] = []

afterEach(() => {
  for (const lifecycle of activeLifecycles.splice(0).reverse()) lifecycle.dispose()
  document.body.replaceChildren()
})

interface FakeContextOptions {
  familyBinder?: boolean
  enabled?: boolean
  fallbackStatus?: FallbackStatus
}

function fakeContext(options: FakeContextOptions = {}): FakeClientLifecycle {
  const disposers: (() => void)[] = []
  const settingsListeners = new Set<() => void>()
  const sessionListeners = new Set<() => void>()
  const boundNamespaces: string[] = []
  const localeSeats: string[] = []
  let settingsValue: { enabled?: boolean } | undefined = options.enabled === undefined ? undefined : { enabled: options.enabled }
  let binderPublished = options.familyBinder === true
  let fallbackStatus: FallbackStatus = options.fallbackStatus ?? 'ready'
  const fallbackScope = {
    getSnapshot: () => (fallbackStatus === 'ready'
      ? {
          status: 'ready',
          writable: true,
          value: settingsValue,
          base: undefined,
          user: {},
          revision: 1,
          mode: 'host',
        }
      : {
          status: fallbackStatus,
          writable: false,
          value: undefined,
          base: undefined,
          user: {},
          revision: undefined,
          mode: 'host',
        }),
    subscribe: (listener: () => void) => {
      settingsListeners.add(listener)
      return () => { settingsListeners.delete(listener) }
    },
  }
  const scope = {
    getSnapshot: () => ({
      status: 'ready',
      writable: true,
      value: settingsValue,
      base: undefined,
      user: {},
      revision: 1,
      mode: 'host',
    }),
    subscribe: (listener: () => void) => {
      settingsListeners.add(listener)
      return () => { settingsListeners.delete(listener) }
    },
  }
  const familyBinder = {
    bind: (spec: { namespace: string }) => {
      boundNamespaces.push(spec.namespace)
      return scope
    },
  }
  const ctx = {
    effect: (fn: () => unknown, _label?: string) => {
      const dispose = fn()
      if (typeof dispose !== 'function') return () => {}
      const cleanup = dispose as () => void
      disposers.push(cleanup)
      return cleanup
    },
    locale: {
      register: () => () => {},
      bind: (namespace: string) => {
        localeSeats.push(namespace)
        return (key: string) => 'seat:' + key
      },
      getLocale: () => ({ active: 'zh', locales: [], revision: 0 }),
      subscribe: () => () => {},
    },
    get: (name: string) => name === 'webUiSettings' && binderPublished ? familyBinder : undefined,
    configForms: {
      get: () => fallbackScope,
      describe: () => ({
        getSnapshot: () => ({ view: { namespaces: [{ ns: 'web-ui-pet' }] } }),
      }),
    },
    slots: {
      inject: (_name: string, callback: () => () => void) => {
        const dispose = callback()
        if (typeof dispose === 'function') disposers.push(dispose)
        return dispose
      },
      register: () => () => {},
    },
    sessions: {
      list: {
        getSnapshot: () => ({ current: undefined, byId: {} }),
        subscribe: (listener: () => void) => {
          sessionListeners.add(listener)
          return () => { sessionListeners.delete(listener) }
        },
      },
      open: () => {},
    },
  } as unknown as ClientContext
  let disposed = false
  const lifecycle: FakeClientLifecycle = {
    ctx,
    dispose: () => {
      if (disposed) return
      disposed = true
      for (const dispose of disposers.splice(0).reverse()) dispose()
    },
    settingsListenerCount: () => settingsListeners.size,
    emitSettings: () => {
      for (const listener of settingsListeners) listener()
    },
    sessionsListenerCount: () => sessionListeners.size,
    setEnabled: (enabled: boolean) => { settingsValue = { enabled } },
    boundNamespaces: () => boundNamespaces,
    localeSeats: () => localeSeats,
    publishFamilyBinder: (enabled: boolean) => {
      binderPublished = true
      settingsValue = { enabled }
    },
    settleFallback: (status: FallbackStatus) => {
      fallbackStatus = status
      for (const listener of settingsListeners) listener()
    },
  }
  activeLifecycles.push(lifecycle)
  return lifecycle
}

describe('pet client apply', () => {
  it('mounts the pet root container with the L2 data-dsh-plugin attribute (#506)', () => {
    apply(fakeContext().ctx)
    const root = document.body.querySelector('[data-dsh-pet-root]')
    expect(root).not.toBeNull()
    expect(root!.getAttribute('data-dsh-plugin')).toBe('pet')
  })

  it('hands the floating entry the framework locale seat', () => {
    const lifecycle = fakeContext()
    apply(lifecycle.ctx)
    expect(lifecycle.localeSeats()).toContain('pet')
  })

  it('keeps one global pet root when two client factories overlap (#785)', () => {
    const first = fakeContext()
    apply(first.ctx)
    const firstContainer = document.body.querySelector('[data-dsh-pet-root]')
    expect(firstContainer).not.toBeNull()

    const second = fakeContext()
    apply(second.ctx)

    const roots = document.body.querySelectorAll('[data-dsh-pet-root]')
    expect(roots).toHaveLength(1)
    expect(roots[0]).not.toBe(firstContainer)
    expect(firstContainer!.isConnected).toBe(false)

    first.emitSettings()
    expect(document.body.querySelectorAll('[data-dsh-pet-root]')).toHaveLength(1)

    first.dispose()
    expect(document.body.querySelectorAll('[data-dsh-pet-root]')).toHaveLength(1)
  })

  it('tears down root, container, and settings subscription on fiber disposal (#785)', () => {
    const lifecycle = fakeContext()
    apply(lifecycle.ctx)
    expect(document.body.querySelectorAll('[data-dsh-pet-root]')).toHaveLength(1)
    expect(lifecycle.settingsListenerCount()).toBeGreaterThan(0)

    lifecycle.dispose()

    expect(document.body.querySelectorAll('[data-dsh-pet-root]')).toHaveLength(0)
    expect(lifecycle.settingsListenerCount()).toBe(0)
  })

  it('re-applies cleanly after disposal so a hot reload keeps one pet (#785)', () => {
    const first = fakeContext()
    apply(first.ctx)
    first.dispose()
    expect(document.body.querySelectorAll('[data-dsh-pet-root]')).toHaveLength(0)

    const second = fakeContext()
    apply(second.ctx)
    expect(document.body.querySelectorAll('[data-dsh-pet-root]')).toHaveLength(1)
  })

  it('sweeps stale containers left behind by instances without a teardown slot (#785)', () => {
    const stale = document.createElement('div')
    stale.dataset.dshPetRoot = ''
    document.body.appendChild(stale)

    apply(fakeContext().ctx)

    const roots = document.body.querySelectorAll('[data-dsh-pet-root]')
    expect(roots).toHaveLength(1)
    expect(stale.isConnected).toBe(false)
  })

  it('unsubscribes the session watch when the pet is disabled from settings', () => {
    const lifecycle = fakeContext()
    apply(lifecycle.ctx)
    expect(lifecycle.sessionsListenerCount()).toBe(1)

    lifecycle.setEnabled(false)
    lifecycle.emitSettings()
    expect(lifecycle.sessionsListenerCount()).toBe(0)
    expect(document.body.querySelectorAll('[data-dsh-pet-root]')).toHaveLength(0)

    lifecycle.setEnabled(true)
    lifecycle.emitSettings()
    expect(lifecycle.sessionsListenerCount()).toBe(1)
    expect(document.body.querySelectorAll('[data-dsh-pet-root]')).toHaveLength(1)
  })

  it('binds the family binder published AFTER apply, instead of keeping the dead fallback', () => {
    // Given a page where the aggregate mounts its inlined children behind an
    vi.useFakeTimers()
    const lifecycle = fakeContext({ fallbackStatus: 'unavailable' })

    // When the pet client plugin applies inside that window
    apply(lifecycle.ctx)

    // Then no binder was bound yet and the pet surface is not yet up
    expect(lifecycle.boundNamespaces()).toEqual([])
    expect(document.body.querySelectorAll('[data-dsh-pet-root]')).toHaveLength(0)

    lifecycle.publishFamilyBinder(true)
    vi.advanceTimersByTime(BINDER_RETRY_MS)

    expect(lifecycle.boundNamespaces()).toEqual(['pet'])
    expect(document.body.querySelectorAll('[data-dsh-pet-root]')).toHaveLength(1)
    vi.useRealTimers()
  })

  it('keeps the retry window open while the shared form is still loading, then binds the late binder (#1813)', () => {
    // Given a shared per-entry form that has published no view yet: on the
    vi.useFakeTimers()
    const lifecycle = fakeContext({ fallbackStatus: 'loading' })

    // When the pet client plugin applies inside that window
    apply(lifecycle.ctx)

    // Then no namespace was bound and the pet surface is not up yet
    expect(lifecycle.boundNamespaces()).toEqual([])
    expect(document.body.querySelectorAll('[data-dsh-pet-root]')).toHaveLength(0)

    lifecycle.settleFallback('unavailable')
    vi.advanceTimersByTime(BINDER_RETRY_MS)
    expect(lifecycle.boundNamespaces()).toEqual([])

    lifecycle.publishFamilyBinder(true)
    vi.advanceTimersByTime(BINDER_RETRY_MS)

    expect(lifecycle.boundNamespaces()).toEqual(['pet'])
    expect(document.body.querySelectorAll('[data-dsh-pet-root]')).toHaveLength(1)
    vi.useRealTimers()
  })

  it('user gets the pet settings form through the family binder when the group plugin is mounted', () => {
    // Given a client context that provides the dsh-web-settings family binder
    const lifecycle = fakeContext({ familyBinder: true, enabled: false })

    // When the pet client plugin applies
    apply(lifecycle.ctx)

    // Then the card bound the 'pet' namespace through that binder...
    expect(lifecycle.boundNamespaces()).toEqual(['pet'])
    expect(document.body.querySelectorAll('[data-dsh-pet-root]')).toHaveLength(0)
  })
})
