
const CORE_URL = '/api/pet/runtime/live2dcubismcore.min.js'
const VENDOR_URL = '/api/pet/runtime/live2d-vendor.js'

export interface Live2dVendorApp {
  canvas: HTMLCanvasElement
  stage: { addChild(child: unknown): unknown }
  renderer: {
    readonly width: number
    readonly height: number
    resize(width: number, height: number): void
  }
  init(options: Record<string, unknown>): Promise<void>
  destroy(rendererOptions?: boolean | { removeView?: boolean; releaseGlobalResources?: boolean }, options?: Record<string, unknown>): void
}

export interface Live2dVendorModel {
  automator: { autoUpdate: boolean }
  anchor: { set(x: number, y?: number): void }
  position: { set(x: number, y: number): void }
  scale: { set(x: number, y?: number): void }
  readonly width: number
  readonly height: number
  internalModel: {
    settings: {
      motions?: Record<string, unknown[]>
      hitAreas?: readonly { Name?: string }[]
    }
  }
  motion(group: string, index?: number): Promise<unknown>
  expression(name?: string): unknown
  hitTest(x: number, y: number): string[]
  on(event: string, fn: () => void): unknown
  destroy(options?: { children?: boolean; texture?: boolean; baseTexture?: boolean }): void
}

export interface Live2dVendor {
  Application: new () => Live2dVendorApp
  extensions: { add(...items: unknown[]): void }
  Live2DPlugin: unknown
  configureCubismSDK(options: Record<string, unknown>): void
  Live2DModel: { from(source: string, options?: Record<string, unknown>): Promise<Live2dVendorModel> }
}

declare global {
  interface Window {
    Live2DCubismCore?: unknown
    __dshPetLive2d?: Live2dVendor
  }
}

type ScriptInjector = (src: string) => Promise<void>

const defaultInjector: ScriptInjector = (src) => new Promise<void>((resolve, reject) => {
  const tag = document.createElement('script')
  tag.src = src
  tag.onload = () => resolve()
  tag.onerror = () => reject(new Error('script failed to load: ' + src))
  document.head.appendChild(tag)
})

export interface Live2dRuntimeProbe {
  inject?: ScriptInjector
}

let corePromise: Promise<boolean> | undefined
let vendorPromise: Promise<Live2dVendor | undefined> | undefined

export function ensureCubismCore(probe: Live2dRuntimeProbe = {}): Promise<boolean> {
  if (typeof window !== 'undefined' && window.Live2DCubismCore !== undefined) return Promise.resolve(true)
  if (probe.inject !== undefined) {
    return probe.inject(CORE_URL)
      .then(() => typeof window !== 'undefined' && window.Live2DCubismCore !== undefined)
      .catch(() => false)
  }
  corePromise ??= defaultInjector(CORE_URL)
    .then(() => typeof window !== 'undefined' && window.Live2DCubismCore !== undefined)
    .catch(() => false)
  return corePromise
}

export function ensureLive2dVendor(probe: Live2dRuntimeProbe = {}): Promise<Live2dVendor | undefined> {
  if (typeof window !== 'undefined' && window.__dshPetLive2d !== undefined) return Promise.resolve(window.__dshPetLive2d)
  if (probe.inject !== undefined) {
    return probe.inject(VENDOR_URL)
      .then(() => typeof window !== 'undefined' ? window.__dshPetLive2d : undefined)
      .catch(() => undefined)
  }
  vendorPromise ??= defaultInjector(VENDOR_URL)
    .then(() => typeof window !== 'undefined' ? window.__dshPetLive2d : undefined)
    .catch(() => undefined)
  return vendorPromise
}

export function resetLive2dRuntime(): void {
  corePromise = undefined
  vendorPromise = undefined
}
