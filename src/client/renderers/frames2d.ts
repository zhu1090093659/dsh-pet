
import { PET_RENDERER_API_VERSION, type PetRenderer, type PetRendererContext, type PetRendererHandle } from '../../contracts/renderer.ts'
import type { ActivityPhase } from '../../state.ts'

export interface Frames2dTrackConfig {
  frames: string[]
  durations: number[]
  loop: boolean
  fallback?: string
}

export interface PetFrames2dConfig {
  tracks: Record<string, Frames2dTrackConfig>
  phases: Partial<Record<ActivityPhase, string>> & { idle: string }
  skins?: Frames2dSkinConfig[]
}

export interface Frames2dSkinConfig {
  id: string
  label: string
  idleTrack: string
  clickActions?: Frames2dSkinClickActionConfig[]
  gameplayTracks?: Record<string, string>
}

export interface Frames2dSkinClickActionConfig {
  track: string
  probability: number
  phrases?: string[]
}

export interface Frames2dRendererHandle extends PetRendererHandle {
  setState(track: string | undefined): void
  setIdleTrack(track: string | undefined): void
  currentTrack(): string
}

const WATCHDOG_MS = 1200

const MAX_RETAINED_BYTES = 128 * 1024 * 1024

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function validateFrames2dConfig(config: unknown): PetFrames2dConfig {
  if (!isRecord(config) || !isRecord(config.tracks) || !isRecord(config.phases)) {
    throw new Error('frames2d config requires tracks and phases objects')
  }
  const tracks: Record<string, Frames2dTrackConfig> = {}
  for (const [name, raw] of Object.entries(config.tracks)) {
    if (!isRecord(raw) || !Array.isArray(raw.frames) || raw.frames.length === 0
      || raw.frames.some(f => typeof f !== 'string' || f === '')
      || !Array.isArray(raw.durations) || raw.durations.length !== raw.frames.length
      || raw.durations.some(d => typeof d !== 'number' || !Number.isFinite(d) || d <= 0 || d > 2_147_483_647)) {
      throw new Error('frames2d track ' + JSON.stringify(name) + ' needs same-length frames/durations')
    }
    tracks[name] = {
      frames: raw.frames as string[],
      durations: raw.durations as number[],
      loop: raw.loop !== false,
      ...(typeof raw.fallback === 'string' ? { fallback: raw.fallback } : {}),
    }
  }
  const phases = config.phases as Partial<Record<ActivityPhase, string>>
  if (typeof phases.idle !== 'string' || tracks[phases.idle] === undefined) {
    throw new Error('frames2d phases.idle must name an existing track')
  }
  let skins: Frames2dSkinConfig[] | undefined
  if (Array.isArray(config.skins)) {
    const resolved: Frames2dSkinConfig[] = []
    for (const skin of config.skins as unknown[]) {
      if (!isRecord(skin) || typeof skin.id !== 'string' || typeof skin.label !== 'string'
        || typeof skin.idleTrack !== 'string' || skin.idleTrack === '') continue
      const target = tracks[skin.idleTrack]
      if (target === undefined || !target.loop) continue
      let clickActions: Frames2dSkinClickActionConfig[] | undefined
      if (Array.isArray(skin.clickActions)) {
        const kept: Frames2dSkinClickActionConfig[] = []
        for (const action of skin.clickActions as unknown[]) {
          if (!isRecord(action) || typeof action.track !== 'string' || action.track === ''
            || typeof action.probability !== 'number' || !(action.probability > 0) || action.probability > 1) continue
          if (tracks[action.track] === undefined) continue
          kept.push({
            track: action.track,
            probability: action.probability,
            ...(Array.isArray(action.phrases) ? { phrases: action.phrases as string[] } : {}),
          })
        }
        if (kept.length > 0) clickActions = kept
      }
      let gameplayTracks: Record<string, string> | undefined
      if (isRecord(skin.gameplayTracks)) {
        const kept: Record<string, string> = {}
        for (const [state, trackName] of Object.entries(skin.gameplayTracks)) {
          if (typeof trackName !== 'string' || trackName === '' || tracks[trackName] === undefined) continue
          kept[state] = trackName
        }
        if (Object.keys(kept).length > 0) gameplayTracks = kept
      }
      resolved.push({
        id: skin.id,
        label: skin.label,
        idleTrack: skin.idleTrack,
        ...(clickActions === undefined ? {} : { clickActions }),
        ...(gameplayTracks === undefined ? {} : { gameplayTracks }),
      })
    }
    if (resolved.length > 0) skins = resolved
  }
  return { tracks, phases: phases as PetFrames2dConfig['phases'], ...(skins === undefined ? {} : { skins }) }
}

interface DecodedFrame {
  source: ImageBitmap | HTMLImageElement
  width: number
  height: number
}

interface DecodeEntry {
  job: Promise<DecodedFrame | undefined>
  frame?: DecodedFrame
  bytes?: number
}

function releaseFrame(frame: DecodedFrame | undefined): void {
  if (frame === undefined) return
  try {
    const maybeClose = (frame.source as { close?: () => void }).close
    if (typeof maybeClose === 'function') maybeClose.call(frame.source)
  } catch {  }
}

export const frames2dRenderer: PetRenderer<PetFrames2dConfig> = {
  id: 'frames2d',
  apiVersion: PET_RENDERER_API_VERSION,
  validateConfig: validateFrames2dConfig,

  mount(ctx: PetRendererContext, config: PetFrames2dConfig): Frames2dRendererHandle {
    const reducedMotion = typeof window !== 'undefined'
      && typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches

    let canvas: HTMLCanvasElement | null = null
    let context2d: CanvasRenderingContext2D | null = null
    let img: HTMLImageElement | null = null
    try {
      if (typeof createImageBitmap === 'function' && typeof fetch === 'function') {
        const probe = document.createElement('canvas')
        const c2d = probe.getContext('2d')
        if (c2d !== null) {
          canvas = probe
          context2d = c2d
        }
      }
    } catch {
      canvas = null
      context2d = null
    }

    if (canvas !== null && context2d !== null) {
      canvas.dataset.dshPetFrames2d = ctx.petId
      canvas.draggable = false
      canvas.style.width = '100%'
      canvas.style.height = '100%'
      canvas.style.objectFit = 'contain'
      canvas.style.pointerEvents = 'none'
      ctx.container.appendChild(canvas)
    } else {
      img = document.createElement('img')
      img.dataset.dshPetFrames2d = ctx.petId
      img.alt = ''
      img.draggable = false
      img.style.width = '100%'
      img.style.height = '100%'
      img.style.objectFit = 'contain'
      img.style.pointerEvents = 'none'
      ctx.container.appendChild(img)
    }

    const decoding = new Map<string, DecodeEntry>()
    let retainedBytes = 0
    const FRAME_POOL_LIMIT = 8
    const frameQueue: Array<{ url: string; release: () => void }> = []
    let activeFrames = 0

    const decodeFrame = async (url: string): Promise<DecodedFrame | undefined> => {
      try {
        const response = await fetch(url)
        if (!response.ok) throw new Error('http ' + response.status)
        const bitmap = await createImageBitmap(await response.blob())
        return { source: bitmap, width: bitmap.width, height: bitmap.height }
      } catch {
        return await new Promise<DecodedFrame | undefined>((resolve) => {
          try {
            const pre = new Image()
            pre.onload = (): void => {
              resolve(pre.naturalWidth > 0 ? { source: pre, width: pre.naturalWidth, height: pre.naturalHeight } : undefined)
            }
            pre.onerror = (): void => resolve(undefined)
            pre.src = url
          } catch {
            resolve(undefined)
          }
        })
      }
    }

    const pumpFrames = (): void => {
      while (activeFrames < FRAME_POOL_LIMIT && frameQueue.length > 0) {
        const queued = frameQueue.shift()!
        activeFrames += 1
        queued.release()
      }
    }

    const loadFrame = (url: string, jump = false): Promise<DecodedFrame | undefined> => {
      if (jump) {
        const index = frameQueue.findIndex((queued) => queued.url === url)
        if (index > 0) frameQueue.unshift(frameQueue.splice(index, 1)[0]!)
      }
      const cached = decoding.get(url)
      if (cached !== undefined) {
        decoding.delete(url)
        decoding.set(url, cached)
        return cached.job
      }
      let release!: () => void
      const gate = new Promise<void>((resolve) => { release = resolve })
      const job: Promise<DecodedFrame | undefined> = gate.then(() => (disposed ? undefined : decodeFrame(url)))
      const entry: DecodeEntry = { job }
      job.then(
        (frame) => {
          if (frame === undefined) {
            decoding.delete(url)
            return
          }
          if (disposed) {
            releaseFrame(frame)
            decoding.delete(url)
            return
          }
          entry.frame = frame
          entry.bytes = frame.width * frame.height * 4
          retainedBytes += entry.bytes
          enforceRetentionBudget()
        },
        () => decoding.delete(url),
      )
      void job.finally(() => {
        activeFrames -= 1
        pumpFrames()
      })
      decoding.set(url, entry)
      const queued = { url, release }
      if (jump) frameQueue.unshift(queued)
      else frameQueue.push(queued)
      pumpFrames()
      return job
    }

    /**
     * Release decoded bitmaps until the retained footprint is back under
     * MAX_RETAINED_BYTES. Two properties keep this from breaking playback:
     *
     * - The playing track's look-ahead window, plus the frame a draw is waiting
     *   on, are never released. Releasing one would hand a closed bitmap to
     *   `drawImage`, and re-decoding it would stall the next tick.
     * - Frames of any other track go first. That is what keeps a running loop
     *   warm under a budget smaller than two whole tracks: eviction reclaims the
     *   track the pet left instead of eating the cycle it is playing.
     *
     * When the protected window alone exceeds the budget nothing is released —
     * a pet whose frames are that large cannot be bounded further without
     * breaking playback, and the overshoot is then exactly one window.
     */
    function enforceRetentionBudget(): void {
      if (retainedBytes <= MAX_RETAINED_BYTES) return
      const def = config.tracks[track]
      const playing = new Set<string>(def === undefined ? [] : def.frames)
      const protectedUrls = new Set<string>()
      if (pinned !== undefined) protectedUrls.add(pinned)
      if (def !== undefined) {
        const end = Math.min(def.frames.length, frameIndex + 1 + PREFETCH_AHEAD)
        for (let index = frameIndex; index < end; index += 1) {
          const url = def.frames[index]
          if (url !== undefined) protectedUrls.add(url)
        }
      }
      for (const foreignOnly of [true, false]) {
        for (const [url, entry] of decoding) {
          if (retainedBytes <= MAX_RETAINED_BYTES) return
          if (entry.bytes === undefined || protectedUrls.has(url)) continue
          if (foreignOnly && playing.has(url)) continue
          releaseFrame(entry.frame)
          retainedBytes -= entry.bytes
          decoding.delete(url)
        }
      }
    }

    const PREFETCH_AHEAD = 12

    const prefetchAhead = (trackId: string, index: number): void => {
      const def = config.tracks[trackId]
      if (def === undefined) return
      const end = Math.min(def.frames.length, index + 1 + PREFETCH_AHEAD)
      for (let ahead = index + 1; ahead < end; ahead += 1) {
        const url = def.frames[ahead]
        if (url !== undefined) void loadFrame(url)
      }
    }

    let disposed = false
    let timer: ReturnType<typeof setTimeout> | undefined
    let watchdog: ReturnType<typeof setInterval> | undefined
    let track: string = config.phases.idle
    let frameIndex = 0
    let lastAdvance = Date.now()
    let override: string | undefined
    let baseIdle: string = config.phases.idle
    let drawToken = 0
    let lastDrawnUrl: string | undefined
    let pinned: string | undefined

    const trackForPhase = (phase: ActivityPhase): string => {
      const mapped = config.phases[phase]
      if (mapped === undefined) return baseIdle
      const target = mapped === config.phases.idle ? baseIdle : mapped
      return config.tracks[target] !== undefined ? target : baseIdle
    }

    const paintCanvas = (url: string): void => {
      if (context2d === null || canvas === null) return
      const myToken = ++drawToken
      pinned = url
      void loadFrame(url, true).then((frame) => {
        if (pinned === url) pinned = undefined
        if (disposed || frame === undefined || myToken !== drawToken) return
        if (lastDrawnUrl === url) return
        lastDrawnUrl = url
        if (canvas.width !== frame.width || canvas.height !== frame.height) {
          canvas.width = frame.width
          canvas.height = frame.height
        } else {
          context2d.clearRect(0, 0, canvas.width, canvas.height)
        }
        context2d.drawImage(frame.source as CanvasImageSource, 0, 0)
      }).catch(() => { if (pinned === url) pinned = undefined  })
    }

    const show = (trackId: string, index: number): void => {
      const def = config.tracks[trackId]
      const url = def?.frames[index]
      if (url === undefined) return
      prefetchAhead(trackId, index)
      if (img !== null) {
        if (img.getAttribute('src') !== url) img.src = url
        return
      }
      paintCanvas(url)
    }

    const schedule = (ms: number): void => {
      if (disposed) return
      timer = setTimeout(tick, ms)
    }

    function tick(): void {
      if (disposed) return
      const def = config.tracks[track]
      if (def === undefined || def.frames.length === 0) return
      lastAdvance = Date.now()
      const next = frameIndex + 1
      if (next < def.frames.length) {
        frameIndex = next
        show(track, frameIndex)
        schedule(def.durations[frameIndex] ?? 200)
        return
      }
      if (def.loop) {
        frameIndex = 0
        show(track, frameIndex)
        schedule(def.durations[frameIndex] ?? 200)
        return
      }
      const target = def.fallback !== undefined && config.tracks[def.fallback] !== undefined
        ? (def.fallback === config.phases.idle ? baseIdle : def.fallback)
        : baseIdle
      if (target === trackForPhase(ctx.phase.get())) override = undefined
      play(target)
    }

    function play(trackId: string): void {
      if (disposed) return
      if (config.tracks[trackId] === undefined) trackId = baseIdle
      if (timer !== undefined) clearTimeout(timer)
      track = trackId
      frameIndex = 0
      lastAdvance = Date.now()
      show(track, frameIndex)
      if (reducedMotion) return
      const def = config.tracks[track]!
      schedule(def.durations[0] ?? 200)
    }

    const unsubscribe = ctx.phase.subscribe((phase) => {
      if (override !== undefined) return
      const target = trackForPhase(phase)
      if (target !== track) play(target)
    })

    if (!reducedMotion) {
      watchdog = setInterval(() => {
        if (disposed) return
        const def = config.tracks[track]
        if (def === undefined || !def.loop) return
        const expected = (def.durations[frameIndex] ?? 200) + WATCHDOG_MS
        if (Date.now() - lastAdvance > expected) tick()
      }, WATCHDOG_MS)
    }

    play(track)

    let disposedOnce = false
    const dispose = (): void => {
      if (disposedOnce) return
      disposedOnce = true
      disposed = true
      unsubscribe()
      if (timer !== undefined) clearTimeout(timer)
      if (watchdog !== undefined) clearInterval(watchdog)
      for (const queued of frameQueue.splice(0)) queued.release()
      for (const entry of decoding.values()) releaseFrame(entry.frame)
      decoding.clear()
      retainedBytes = 0
      canvas?.remove()
      img?.remove()
    }
    ctx.onCleanup(dispose)

    return {
      dispose,
      setState(next: string | undefined): void {
        if (disposed) return
        if (next === undefined) {
          override = undefined
          const target = trackForPhase(ctx.phase.get())
          if (target !== track) play(target)
          return
        }
        if (config.tracks[next] === undefined) return
        override = next
        if (next !== track) play(next)
      },
      setIdleTrack(next: string | undefined): void {
        if (disposed) return
        if (next === undefined || (config.tracks[next] !== undefined && config.tracks[next]!.loop)) {
          baseIdle = next ?? config.phases.idle
        }
        if (override === undefined) {
          const target = trackForPhase(ctx.phase.get())
          if (target !== track) play(target)
        }
      },
      currentTrack(): string {
        return track
      },
    }
  },
}
