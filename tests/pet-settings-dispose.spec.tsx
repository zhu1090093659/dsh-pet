/** @vitest-environment jsdom */


import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
vi.mock('@deepseek-ai/dsh-client-store', () => ({
  createSnapshotStore: (init: unknown) => {
    let value = init
    const listeners = new Set<() => void>()
    return {
      getSnapshot: () => value,
      set: vi.fn((next: unknown) => { value = next; for (const listener of listeners) listener() }),
      update: (mutator: (draft: never) => void) => { mutator(value as never); for (const listener of listeners) listener() },
      subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } },
    }
  },
}))
import { PetSettingsCardController, type PetSettings } from '../src/client/PetSettingsCard.tsx'

function fakeScope(): ConfigForm<PetSettings> {
  return {
    subscribe: () => () => {},
    getSnapshot: () => ({
      status: 'ready',
      writable: true,
      value: {},
      base: {},
      user: {},
      revision: 1,
      mode: 'host',
    }),
    set: async () => true,
    unset: async () => true,
    mutate: async () => true,
  } as unknown as ConfigForm<PetSettings>
}

function setSpyOf(controller: PetSettingsCardController) {
  return (controller.inject().hooks.petSettingsCard as unknown as { set: ReturnType<typeof vi.fn> }).set
}

beforeEach(() => { vi.useFakeTimers() })

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('PetSettingsCardController timer cleanup', () => {
  it('starts no registry load from construction alone', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify([
      { id: 'whale-girl', displayName: '鲸鱼娘（原版）' },
    ]), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    }))
    vi.stubGlobal('fetch', fetchMock)

    const controller = new PetSettingsCardController(fakeScope())

    await vi.advanceTimersByTimeAsync(1000)
    expect(fetchMock).not.toHaveBeenCalled()
    controller.dispose()
  })

  it('cancels the pending retry timer on dispose', async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL) => new Response('x', { status: 500 }))
    vi.stubGlobal('fetch', fetchMock)
    const petRequests = () => fetchMock.mock.calls.filter(call => String(call[0]) === '/api/pet/pets').length

    const controller = new PetSettingsCardController(fakeScope())
    controller.load()
    await vi.advanceTimersByTimeAsync(0)
    // Given the first registry request failed and scheduled its 3s retry
    expect(petRequests()).toBe(1)

    // When the section is disposed before the retry fires
    controller.dispose()
    await vi.advanceTimersByTimeAsync(4000)

    // Then the cancelled retry never reaches the network
    expect(petRequests()).toBe(1)
  })

  it('does not publish a fetch that settles after dispose', async () => {
    let resolvePets: (response: Response) => void = () => {}
    const fetchMock = vi.fn((input: string) => {
      if (input === '/api/pet/pets') return new Promise<Response>(resolve => { resolvePets = resolve })
      if (input === '/api/pet/state') {
        return Promise.resolve(new Response(JSON.stringify({ pet: { id: 'whale-girl' } }), { status: 200 }))
      }
      throw new Error('unexpected request: ' + input)
    })
    vi.stubGlobal('fetch', fetchMock)

    const controller = new PetSettingsCardController(fakeScope())
    const setSpy = setSpyOf(controller)
    controller.load()
    await vi.advanceTimersByTimeAsync(0)
    const publishedBeforeDispose = setSpy.mock.calls.length
    expect(publishedBeforeDispose).toBeGreaterThan(0)

    controller.dispose()
    resolvePets(new Response(JSON.stringify([
      { id: 'whale-girl', displayName: '鲸鱼娘（原版）' },
    ]), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    }))
    await vi.advanceTimersByTimeAsync(0)

    expect(setSpy.mock.calls.length).toBe(publishedBeforeDispose)
    const state = controller.inject().hooks.petSettingsCard.getSnapshot()
    expect(state.petChoices).toEqual([])
  })
})
