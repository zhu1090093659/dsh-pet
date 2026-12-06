
import type { ActivityPhase } from '../state.ts'

export const PET_RENDERER_API_VERSION = 'x-org.linxin666.pet-center/v1alpha1'

export interface PetRendererContext {
  readonly petId: string
  readonly assetBase: string
  readonly container: HTMLElement
  readonly phase: {
    get(): ActivityPhase
    subscribe(listener: (phase: ActivityPhase) => void): () => void
  }
  readonly interact: (kind: 'tap') => void
  onCleanup(fn: () => void): void
}

export interface PetRendererHandle {
  dispose(): void
}

export interface PetRenderer<Config = unknown> {
  readonly id: string
  readonly apiVersion: string
  validateConfig(config: unknown): Config
  mount(ctx: PetRendererContext, config: Config): PetRendererHandle
}
