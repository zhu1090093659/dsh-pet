
import type { ActivityPhase } from '../../state.ts'
import {
  PET_RENDERER_API_VERSION,
  type PetRenderer,
  type PetRendererContext,
  type PetRendererHandle,
} from '../../contracts/renderer.ts'
import {
  ensureCubismCore,
  ensureLive2dVendor,
  type Live2dVendor,
  type Live2dVendorApp,
  type Live2dVendorModel,
} from './live2d/runtime.ts'

export interface PetLive2dConfig {
  modelUrl: string
  scale?: number
  translate?: { x?: number; y?: number }
  motions: Partial<Record<ActivityPhase, string>> & { idle: string }
  expressions?: Partial<Record<ActivityPhase, string>>
  hitAreas?: string[]
}

export type Live2dErrorCode = 'core-missing' | 'vendor-missing' | 'load-failed'

export interface Live2dRendererHandle extends PetRendererHandle {
  tap(x: number, y: number): void
  onError(listener: (code: Live2dErrorCode) => void): void
}

const TAP_GROUP = 'TapBody'

const TEXTURE_OPTIONS = { lod: 'single-auto' } as const
const DESTROY_OPTIONS = { children: true } as const
const RENDERER_DESTROY_OPTIONS = { removeView: true } as const

interface Live2dModelSize {
  width: number
  height: number
}

function normalizeRendererSize(width: number, height: number): Live2dModelSize | undefined {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return undefined
  return {
    width: Math.max(1, Math.round(width)),
    height: Math.max(1, Math.round(height)),
  }
}

function layoutModel(
  app: Live2dVendorApp,
  model: Live2dVendorModel,
  sourceSize: Live2dModelSize,
  config: PetLive2dConfig,
): void {
  const fit = Math.min(
    app.renderer.width / sourceSize.width,
    app.renderer.height / sourceSize.height,
  ) * 0.92
  model.scale.set(fit * (config.scale ?? 1))
  model.anchor.set(0.5)
  model.position.set(
    app.renderer.width / 2 + (config.translate?.x ?? 0),
    app.renderer.height / 2 + (config.translate?.y ?? 0),
  )
}

let vendorConfigured = false

function configureOnce(vendor: Live2dVendor): void {
  if (vendorConfigured) return
  vendorConfigured = true
  vendor.extensions.add(vendor.Live2DPlugin)
  vendor.configureCubismSDK({ memorySizeMB: 32 })
}

export function resetLive2dRenderer(): void {
  vendorConfigured = false
}

function validateLive2dConfig(config: unknown): PetLive2dConfig {
  if (typeof config !== 'object' || config === null) throw new Error('live2d config is not an object')
  const source = config as Record<string, unknown>
  if (typeof source.modelUrl !== 'string' || source.modelUrl === '') throw new Error('live2d config modelUrl is required')
  const motions = source.motions
  if (typeof motions !== 'object' || motions === null || typeof (motions as Record<string, unknown>).idle !== 'string') {
    throw new Error('live2d config motions.idle is required')
  }
  return config as PetLive2dConfig
}

export const live2dRenderer: PetRenderer<PetLive2dConfig> = {
  id: 'live2d',
  apiVersion: PET_RENDERER_API_VERSION,
  validateConfig: validateLive2dConfig,
  mount(ctx: PetRendererContext, config: PetLive2dConfig): Live2dRendererHandle {
    let disposed = false
    let app: Live2dVendorApp | undefined
    let model: Live2dVendorModel | undefined
    let modelAttached = false
    let modelSourceSize: Live2dModelSize | undefined
    let resizeObserver: ResizeObserver | undefined
    let resizeTracking = false
    let errorListener: ((code: Live2dErrorCode) => void) | undefined
    let unsubscribe: (() => void) | undefined
    let phaseGroup: string = config.motions.idle
    let tapPlaying = false

    const stopResizeTracking = (): void => {
      resizeTracking = false
      resizeObserver?.disconnect()
      resizeObserver = undefined
    }

    const resizeRenderer = (pixiApp: Live2dVendorApp, width: number, height: number): void => {
      const next = normalizeRendererSize(width, height)
      if (disposed || !resizeTracking || next === undefined) return
      if (pixiApp.renderer.width === next.width && pixiApp.renderer.height === next.height) return
      pixiApp.renderer.resize(next.width, next.height)
      if (model !== undefined && modelSourceSize !== undefined) {
        layoutModel(pixiApp, model, modelSourceSize, config)
      }
    }

    const trackContainerSize = (pixiApp: Live2dVendorApp): void => {
      if (typeof ResizeObserver === 'undefined') return
      resizeTracking = true
      resizeObserver = new ResizeObserver((entries) => {
        const entry = entries.find(candidate => candidate.target === ctx.container)
        if (entry === undefined) return
        resizeRenderer(pixiApp, entry.contentRect.width, entry.contentRect.height)
      })
      resizeObserver.observe(ctx.container)
      resizeRenderer(pixiApp, ctx.container.clientWidth, ctx.container.clientHeight)
    }

    const destroyResources = (): void => {
      stopResizeTracking()
      unsubscribe?.()
      unsubscribe = undefined
      const currentApp = app
      const currentModel = model
      const modelOwnedByApp = currentApp !== undefined && modelAttached
      app = undefined
      model = undefined
      modelSourceSize = undefined
      modelAttached = false
      try {
        if (currentModel !== undefined && !modelOwnedByApp) currentModel.destroy(DESTROY_OPTIONS)
      } finally {
        currentApp?.destroy(RENDERER_DESTROY_OPTIONS, DESTROY_OPTIONS)
      }
    }

    const playGroup = (group: string): void => {
      if (model === undefined) return
      const groups = model.internalModel.settings.motions ?? {}
      const count = Array.isArray(groups[group]) ? groups[group]!.length : 0
      if (count === 0) {
        if (group !== config.motions.idle) playGroup(config.motions.idle)
        return
      }
      const index = count > 1 ? Math.floor(Math.random() * count) : 0
      void model.motion(group, index)
    }

    const applyPhase = (phase: ActivityPhase): void => {
      phaseGroup = config.motions[phase] ?? config.motions.idle
      playGroup(phaseGroup)
      const expression = config.expressions?.[phase]
      if (expression !== undefined && model !== undefined) void model.expression(expression)
    }

    const boot = async (): Promise<void> => {
      if (!await ensureCubismCore()) {
        if (!disposed) errorListener?.('core-missing')
        return
      }
      const vendor = await ensureLive2dVendor()
      if (vendor === undefined) {
        if (!disposed) errorListener?.('vendor-missing')
        return
      }
      configureOnce(vendor)
      const pixiApp = new vendor.Application()
      const initialSize = normalizeRendererSize(ctx.container.clientWidth, ctx.container.clientHeight) ?? {
        width: 160,
        height: 174,
      }
      try {
        await pixiApp.init({
          width: initialSize.width,
          height: initialSize.height,
          backgroundAlpha: 0,
          antialias: true,
          autoDensity: true,
          preference: 'webgl',
        })
      } catch (error) {
        try { pixiApp.destroy(RENDERER_DESTROY_OPTIONS, DESTROY_OPTIONS) } catch {}
        throw error
      }
      if (disposed) {
        pixiApp.destroy(RENDERER_DESTROY_OPTIONS, DESTROY_OPTIONS)
        return
      }
      app = pixiApp
      pixiApp.canvas.style.display = 'block'
      pixiApp.canvas.style.width = '100%'
      pixiApp.canvas.style.height = '100%'
      ctx.container.appendChild(pixiApp.canvas)
      trackContainerSize(pixiApp)
      const loaded = await vendor.Live2DModel.from(config.modelUrl, {
        autoUpdate: false,
        autoHitTest: false,
        autoFocus: false,
        textureOptions: TEXTURE_OPTIONS,
      })
      model = loaded
      if (disposed) {
        destroyResources()
        return
      }
      modelSourceSize = {
        width: Math.max(1, loaded.width),
        height: Math.max(1, loaded.height),
      }
      layoutModel(pixiApp, loaded, modelSourceSize, config)
      pixiApp.stage.addChild(loaded)
      modelAttached = true
      loaded.automator.autoUpdate = true
      loaded.on('motionFinish', () => {
        if (tapPlaying) {
          tapPlaying = false
          playGroup(phaseGroup)
        }
      })
      applyPhase(ctx.phase.get())
      unsubscribe = ctx.phase.subscribe(applyPhase)
    }

    void boot().catch(() => {
      try {
        destroyResources()
      } finally {
        if (!disposed) errorListener?.('load-failed')
      }
    })

    return {
      dispose() {
        if (disposed) return
        disposed = true
        destroyResources()
      },
      tap(x: number, y: number) {
        const current = model
        if (disposed || current === undefined) return
        const hits = current.hitTest(x, y)
        const allowed = config.hitAreas
        const hit = allowed === undefined ? hits.length > 0 : hits.some(name => allowed.includes(name))
        if (!hit) return
        const groups = current.internalModel.settings.motions ?? {}
        const group = groups[TAP_GROUP]
        if (!Array.isArray(group) || group.length === 0) return
        tapPlaying = true
        const index = group.length > 1 ? Math.floor(Math.random() * group.length) : 0
        void current.motion(TAP_GROUP, index)
      },
      onError(listener: (code: Live2dErrorCode) => void) {
        errorListener = listener
      },
    }
  },
}
