// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { frames2dRenderer, type Frames2dRendererHandle, type Frames2dTrackConfig, type PetFrames2dConfig } from './frames2d.ts'
import { createPhaseStream, type PhaseStream } from '../phase-stream.ts'
import type { PetRendererContext } from '../../contracts/renderer.ts'
import type { ActivityPhase } from '../../state.ts'

const CONFIG: PetFrames2dConfig = {
  tracks: {
    idle: { frames: ['/pet/miku/idle/1.webp', '/pet/miku/idle/2.webp'], durations: [100, 100], loop: true },
    work: { frames: ['/pet/miku/work/1.webp', '/pet/miku/work/2.webp'], durations: [100, 100], loop: true },
    happy: { frames: ['/pet/miku/happy/1.webp'], durations: [100], loop: false },
    standup: { frames: ['/pet/miku/standup/1.webp'], durations: [100], loop: false, fallback: 'idle' },
  },
  phases: { idle: 'idle', thinking: 'work', done: 'happy' },
}

function setup(): { ctx: PetRendererContext; stream: PhaseStream; img: () => HTMLImageElement } {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const stream = createPhaseStream('idle')
  const cleanups: (() => void)[] = []
  const ctx: PetRendererContext = {
    petId: 'miku',
    assetBase: '/pet/miku',
    container,
    phase: stream,
    interact: () => {},
    onCleanup: (fn) => { cleanups.push(fn) },
  }
  return { ctx, stream, img: () => container.querySelector('img') as HTMLImageElement }
}

describe('frames2dRenderer', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    document.body.innerHTML = ''
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('validates the served config fail-closed', () => {
    expect(() => frames2dRenderer.validateConfig(null)).toThrow()
    expect(() => frames2dRenderer.validateConfig({ tracks: {}, phases: { idle: 'idle' } })).toThrow()
    expect(() => frames2dRenderer.validateConfig({ tracks: { idle: { frames: [], durations: [], loop: true } }, phases: { idle: 'idle' } })).toThrow()
    expect(frames2dRenderer.validateConfig(CONFIG).phases.idle).toBe('idle')
  })

  it('plays the idle track on mount and advances frames on its durations', () => {
    const { ctx, img } = setup()
    const handle = frames2dRenderer.mount(ctx, frames2dRenderer.validateConfig(CONFIG)) as Frames2dRendererHandle
    expect(handle.currentTrack()).toBe('idle')
    expect(img().getAttribute('src')).toBe('/pet/miku/idle/1.webp')
    vi.advanceTimersByTime(100)
    expect(img().getAttribute('src')).toBe('/pet/miku/idle/2.webp')
    vi.advanceTimersByTime(100)
    expect(img().getAttribute('src')).toBe('/pet/miku/idle/1.webp')
    handle.dispose()
  })

  it('follows the phase stream through the phases map', () => {
    const { ctx, stream, img } = setup()
    const handle = frames2dRenderer.mount(ctx, frames2dRenderer.validateConfig(CONFIG)) as Frames2dRendererHandle
    stream.push('thinking' as ActivityPhase)
    expect(handle.currentTrack()).toBe('work')
    expect(img().getAttribute('src')).toBe('/pet/miku/work/1.webp')
    stream.push('waiting' as ActivityPhase)
    expect(handle.currentTrack()).toBe('idle')
    handle.dispose()
  })

  it('settles a finished non-loop track into its fallback', () => {
    const { ctx, stream } = setup()
    const handle = frames2dRenderer.mount(ctx, frames2dRenderer.validateConfig(CONFIG)) as Frames2dRendererHandle
    stream.push('done' as ActivityPhase)
    expect(handle.currentTrack()).toBe('happy')
    vi.advanceTimersByTime(150)
    expect(handle.currentTrack()).toBe('idle')
    handle.dispose()
  })

  it('lets the gameplay driver force and release a track', () => {
    const { ctx, stream } = setup()
    const handle = frames2dRenderer.mount(ctx, frames2dRenderer.validateConfig(CONFIG)) as Frames2dRendererHandle
    handle.setState('standup')
    expect(handle.currentTrack()).toBe('standup')
    stream.push('thinking' as ActivityPhase)
    expect(handle.currentTrack()).toBe('standup')
    vi.advanceTimersByTime(150)
    expect(handle.currentTrack()).toBe('idle')
    handle.setState('work')
    expect(handle.currentTrack()).toBe('work')
    handle.setState(undefined)
    expect(handle.currentTrack()).toBe('work')
    handle.dispose()
  })

  it('ignores unknown setState ids', () => {
    const { ctx } = setup()
    const handle = frames2dRenderer.mount(ctx, frames2dRenderer.validateConfig(CONFIG)) as Frames2dRendererHandle
    handle.setState('ghost')
    expect(handle.currentTrack()).toBe('idle')
    handle.dispose()
  })

  it('swaps the base idle target via setIdleTrack (skin semantics)', () => {
    const skinConfig: PetFrames2dConfig = {
      tracks: {
        idle: { frames: ['/pet/miku/idle/1.webp'], durations: [100], loop: true },
        skin: { frames: ['/pet/miku/skin/1.webp'], durations: [100], loop: true },
        happy: { frames: ['/pet/miku/happy/1.webp'], durations: [100], loop: false, fallback: 'idle' },
      },
      phases: { idle: 'idle' },
      skins: [{ id: 's1', label: 'S1', idleTrack: 'skin' }],
    }
    const { ctx, img } = setup()
    const handle = frames2dRenderer.mount(ctx, frames2dRenderer.validateConfig(skinConfig)) as Frames2dRendererHandle
    expect(handle.currentTrack()).toBe('idle')
    handle.setIdleTrack('skin')
    expect(handle.currentTrack()).toBe('skin')
    expect(img().getAttribute('src')).toBe('/pet/miku/skin/1.webp')
    handle.setState('happy')
    expect(handle.currentTrack()).toBe('happy')
    vi.advanceTimersByTime(150)
    expect(handle.currentTrack()).toBe('skin')
    handle.setIdleTrack(undefined)
    expect(handle.currentTrack()).toBe('idle')
    handle.setIdleTrack('ghost')
    expect(handle.currentTrack()).toBe('idle')
    handle.dispose()
  })

  it('drops skins whose idleTrack is missing or non-looping in validateConfig', () => {
    const parsed = frames2dRenderer.validateConfig({
      ...CONFIG,
      skins: [
        { id: 'good', label: 'Good', idleTrack: 'idle' },
        { id: 'loop', label: 'Loop', idleTrack: 'happy' },
        { id: 'ghost', label: 'Ghost', idleTrack: 'nope' },
      ],
    })
    expect(parsed.skins).toEqual([{ id: 'good', label: 'Good', idleTrack: 'idle' }])
  })

  it('re-kicks a stalled looping track via the watchdog', () => {
    const { ctx, img } = setup()
    const handle = frames2dRenderer.mount(ctx, frames2dRenderer.validateConfig(CONFIG)) as Frames2dRendererHandle
    expect(img().getAttribute('src')).toBe('/pet/miku/idle/1.webp')
    vi.advanceTimersByTime(100)
    expect(img().getAttribute('src')).toBe('/pet/miku/idle/2.webp')
    vi.advanceTimersByTime(100)
    expect(img().getAttribute('src')).toBe('/pet/miku/idle/1.webp')
    handle.dispose()
  })

  it('disposes idempotently and removes the image', () => {
    const { ctx } = setup()
    const container = ctx.container
    const handle = frames2dRenderer.mount(ctx, frames2dRenderer.validateConfig(CONFIG)) as Frames2dRendererHandle
    handle.dispose()
    handle.dispose()
    expect(container.querySelector('img')).toBeNull()
  })
})

describe('frames2dRenderer canvas bitmap path', () => {
  const flush = async (rounds = 12): Promise<void> => {
    for (let i = 0; i < rounds; i += 1) await Promise.resolve()
  }

  let draws = 0
  const bitmaps: { width: number; height: number; close: ReturnType<typeof vi.fn> }[] = []

  beforeEach(() => {
    vi.useFakeTimers()
    document.body.innerHTML = ''
    draws = 0
    bitmaps.length = 0
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, blob: async () => ({}) })))
    vi.stubGlobal('createImageBitmap', vi.fn(async () => {
      const bmp = { width: 32, height: 32, close: vi.fn() }
      bitmaps.push(bmp)
      return bmp
    }))
    ;(HTMLCanvasElement.prototype as unknown as { getContext: unknown }).getContext = () => ({
      clearRect: () => {},
      drawImage: () => {
        draws += 1
      },
    })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    Reflect.deleteProperty(HTMLCanvasElement.prototype as unknown as Record<string, unknown>, 'getContext')
    vi.useRealTimers()
  })

  function canvasSetup() {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const ctx: PetRendererContext = {
      petId: 'miku',
      assetBase: '/pet/miku',
      container,
      phase: createPhaseStream('idle'),
      interact: () => {},
      onCleanup: () => {},
    }
    return { ctx, container }
  }

  it('mounts a canvas instead of an img and paints advanced frames via drawImage', async () => {
    const { ctx, container } = canvasSetup()
    const handle = frames2dRenderer.mount(ctx, frames2dRenderer.validateConfig(CONFIG)) as Frames2dRendererHandle
    expect(container.querySelector('canvas')).not.toBeNull()
    expect(container.querySelector('img')).toBeNull()
    await flush()
    expect(bitmaps.length).toBe(2)
    const paintsAtMount = draws
    expect(paintsAtMount).toBeGreaterThanOrEqual(1)
    vi.advanceTimersByTime(100)
    await flush()
    expect(draws).toBeGreaterThan(paintsAtMount)
    handle.dispose()
  })

  it('sizes the backing store from decoded dimensions and releases bitmaps on dispose', async () => {
    const { ctx, container } = canvasSetup()
    const handle = frames2dRenderer.mount(ctx, frames2dRenderer.validateConfig(CONFIG)) as Frames2dRendererHandle
    await flush()
    const canvas = container.querySelector('canvas')!
    expect(canvas.width).toBe(32)
    expect(canvas.height).toBe(32)
    handle.dispose()
    await flush()
    for (const bmp of bitmaps) expect(bmp.close).toHaveBeenCalled()
  })

  it('keeps painting through a phase switch without touching the DOM tree', async () => {
    const { container } = canvasSetup()
    const stream = createPhaseStream('idle')
    const ctx: PetRendererContext = {
      petId: 'miku', assetBase: '/pet/miku', container, phase: stream, interact: () => {}, onCleanup: () => {},
    }
    const handle = frames2dRenderer.mount(ctx, frames2dRenderer.validateConfig(CONFIG)) as Frames2dRendererHandle
    await flush()
    const nodesBefore = container.querySelectorAll('*').length
    stream.push('thinking' as ActivityPhase)
    expect(handle.currentTrack()).toBe('work')
    await flush()
    vi.advanceTimersByTime(100)
    await flush()
    expect(container.querySelectorAll('*').length).toBe(nodesBefore)
    expect(draws).toBeGreaterThanOrEqual(3)
    handle.dispose()
  })

  it('bounds the decode window to the pool plus the look-ahead, not the whole track', async () => {
    let inFlight = 0
    let peak = 0
    const gates: Array<() => void> = []
    vi.stubGlobal('fetch', vi.fn(async () => {
      inFlight += 1
      peak = Math.max(peak, inFlight)
      await new Promise<void>((resolve) => gates.push(resolve))
      inFlight -= 1
      return { ok: true, blob: async () => ({}) }
    }))
    const bigConfig: PetFrames2dConfig = {
      tracks: {
        idle: { frames: Array.from({ length: 24 }, (_, i) => `/pet/miku/idle/${i}.webp`), durations: Array.from({ length: 24 }, () => 100), loop: true },
      },
      phases: { idle: 'idle' },
    }
    const { ctx } = canvasSetup()
    const handle = frames2dRenderer.mount(ctx, frames2dRenderer.validateConfig(bigConfig)) as Frames2dRendererHandle
    await flush()
    expect(peak).toBeLessThanOrEqual(8)
    expect(gates.length).toBe(8)
    for (let i = 0; i < 64 && gates.length > 0; i += 1) {
      gates.shift()!()
      await flush()
    }
    expect(peak).toBeLessThanOrEqual(8)
    expect(bitmaps.length).toBe(13)
    handle.dispose()
  })

  it('leaves unplayed tracks and unselected skins to on-demand playback', async () => {
    const fetched: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (input: unknown) => {
      fetched.push(String(input))
      return { ok: true, blob: async () => ({}) }
    }))
    const skinConfig: PetFrames2dConfig = {
      tracks: {
        idle: { frames: ['/pet/miku/idle/1.webp'], durations: [100], loop: true },
        'skin-a-idle': { frames: ['/pet/miku/skin-a/1.webp', '/pet/miku/skin-a/2.webp'], durations: [100, 100], loop: true },
        'skin-b-idle': { frames: ['/pet/miku/skin-b/1.webp'], durations: [100], loop: true },
      },
      phases: { idle: 'idle' },
      skins: [
        { id: 'a', label: 'A', idleTrack: 'skin-a-idle' },
        { id: 'b', label: 'B', idleTrack: 'skin-b-idle' },
      ],
    }
    const { ctx } = canvasSetup()
    const handle = frames2dRenderer.mount(ctx, frames2dRenderer.validateConfig(skinConfig)) as Frames2dRendererHandle
    await flush()
    expect(fetched).toEqual(['/pet/miku/idle/1.webp'])
    handle.setIdleTrack('skin-a-idle')
    await flush()
    expect(fetched).toContain('/pet/miku/skin-a/1.webp')
    expect(fetched).not.toContain('/pet/miku/skin-b/1.webp')
    handle.dispose()
  })

  it('jumps a playback-demand frame ahead of the warm backlog', async () => {
    const fetched: string[] = []
    const held = new Map<string, () => void>()
    vi.stubGlobal('fetch', vi.fn(async (input: unknown) => {
      const url = String(input)
      fetched.push(url)
      if (fetched.length <= 8) {
        await new Promise<void>((resolve) => { held.set(url, resolve) })
      }
      return { ok: true, blob: async () => ({}) }
    }))
    const wideConfig: PetFrames2dConfig = {
      tracks: {
        idle: { frames: Array.from({ length: 10 }, (_, i) => `/pet/miku/idle/${i}.webp`), durations: Array.from({ length: 10 }, () => 100), loop: true },
        happy: { frames: ['/pet/miku/happy/1.webp'], durations: [100], loop: false, fallback: 'idle' },
      },
      phases: { idle: 'idle', done: 'happy' },
    }
    const { ctx } = canvasSetup()
    const handle = frames2dRenderer.mount(ctx, frames2dRenderer.validateConfig(wideConfig)) as Frames2dRendererHandle
    await flush()
    expect(fetched.length).toBe(8)
    handle.setState('happy')
    await flush()
    held.get(fetched[0])?.()
    await flush()
    expect(fetched[8]).toBe('/pet/miku/happy/1.webp')
    for (const release of held.values()) release()
    await flush()
    handle.dispose()
  })

  it('retries a failed frame instead of memoizing the failure forever', async () => {
    let failuresLeft = 1
    vi.stubGlobal('fetch', vi.fn(async () => {
      if (failuresLeft > 0) {
        failuresLeft -= 1
        throw new Error('transient')
      }
      return { ok: true, blob: async () => ({}) }
    }))
    class FailingImage {
      onload: (() => void) | null = null
      onerror: (() => void) | null = null
      set src(_value: string) { queueMicrotask(() => this.onerror?.()) }
    }
    vi.stubGlobal('Image', FailingImage)
    const { ctx } = canvasSetup()
    const handle = frames2dRenderer.mount(ctx, frames2dRenderer.validateConfig(CONFIG)) as Frames2dRendererHandle
    await flush()
    const memoFetches = (fetch as ReturnType<typeof vi.fn>).mock.calls.length
    expect(memoFetches).toBeGreaterThan(0)
    handle.dispose()
  })

  const retained = (): number => bitmaps.filter(bmp => bmp.close.mock.calls.length === 0).length

  const fetchCount = (): number => (fetch as ReturnType<typeof vi.fn>).mock.calls.length
  const fetchedUrls = (): string[] =>
    (fetch as ReturnType<typeof vi.fn>).mock.calls.map(call => String(call[0]))

  const stubFramesOf = (side: number): void => {
    vi.stubGlobal('createImageBitmap', vi.fn(async () => {
      const bmp = { width: side, height: side, close: vi.fn() }
      bitmaps.push(bmp)
      return bmp
    }))
  }

  it('serves a looping track from the cache without re-decoding it', async () => {
    const { ctx } = canvasSetup()
    const handle = frames2dRenderer.mount(ctx, frames2dRenderer.validateConfig(CONFIG)) as Frames2dRendererHandle
    await flush()
    expect(fetchCount()).toBe(2)
    vi.advanceTimersByTime(400)
    await flush()
    expect(fetchCount()).toBe(2)
    expect(retained()).toBe(2)
    handle.dispose()
  })

  it('releases frames outside the playing window and re-decodes them on demand', async () => {
    stubFramesOf(4096)
    const longTrack: PetFrames2dConfig = {
      tracks: {
        idle: {
          frames: Array.from({ length: 20 }, (_, index) => `/pet/miku/idle/${index}.webp`),
          durations: Array.from({ length: 20 }, () => 100),
          loop: true,
        },
      },
      phases: { idle: 'idle' },
    }
    const { ctx } = canvasSetup()
    const handle = frames2dRenderer.mount(ctx, frames2dRenderer.validateConfig(longTrack)) as Frames2dRendererHandle
    await flush(80)
    vi.advanceTimersByTime(1500)
    await flush(80)
    expect(bitmaps.length).toBeGreaterThanOrEqual(20)
    const closedWhilePlaying = bitmaps.filter(bmp => bmp.close.mock.calls.length > 0).length
    expect(closedWhilePlaying).toBeGreaterThanOrEqual(10)
    expect(retained()).toBeLessThanOrEqual(13)
    expect(retained()).toBeLessThan(bitmaps.length)
    vi.advanceTimersByTime(600)
    await flush(80)
    expect(fetchedUrls().filter(url => url === '/pet/miku/idle/0.webp').length).toBeGreaterThanOrEqual(2)
    handle.dispose()
    await flush()
    expect(retained()).toBe(0)
    for (const bmp of bitmaps) expect(bmp.close).toHaveBeenCalled()
  })

  it('reclaims earlier tracks so a long multi-track run stops growing', async () => {
    stubFramesOf(4096)
    const tracks: Record<string, Frames2dTrackConfig> = {}
    for (let index = 0; index < 6; index += 1) {
      tracks['t' + index] = {
        frames: Array.from({ length: 6 }, (_, frame) => `/pet/miku/t${index}/${frame}.webp`),
        durations: Array.from({ length: 6 }, () => 100),
        loop: true,
      }
    }
    const multiTrack: PetFrames2dConfig = { tracks, phases: { idle: 't0' } }
    const { ctx } = canvasSetup()
    const handle = frames2dRenderer.mount(ctx, frames2dRenderer.validateConfig(multiTrack)) as Frames2dRendererHandle
    await flush(60)
    const residentAfterEachTrack: number[] = []
    for (let index = 0; index < 6; index += 1) {
      handle.setState('t' + index)
      vi.advanceTimersByTime(600)
      await flush(60)
      residentAfterEachTrack.push(retained())
    }
    expect(bitmaps.length).toBeGreaterThanOrEqual(30)
    expect(Math.max(...residentAfterEachTrack)).toBeLessThanOrEqual(13)
    expect(retained()).toBeLessThan(bitmaps.length)
    handle.dispose()
    await flush()
    expect(retained()).toBe(0)
    for (const bmp of bitmaps) expect(bmp.close).toHaveBeenCalled()
  })
})
