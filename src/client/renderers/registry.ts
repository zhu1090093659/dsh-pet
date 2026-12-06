
import type { PetRenderer, PetRendererContext, PetRendererHandle } from '../../contracts/renderer.ts'

export class RendererRegistry {
  private readonly renderers = new Map<string, PetRenderer>()

  register(renderer: PetRenderer): void {
    this.renderers.set(renderer.id, renderer)
  }

  has(id: string): boolean {
    return this.renderers.has(id)
  }

  kinds(): string[] {
    return [...this.renderers.keys()].sort()
  }

  clear(): void {
    this.renderers.clear()
  }

  mount(kind: string, ctx: PetRendererContext, config: unknown): PetRendererHandle {
    const renderer = this.renderers.get(kind)
    if (renderer === undefined) {
      const note = document.createElement('div')
      note.dataset.dshPetRendererFallback = kind
      note.textContent = 'Pet renderer "' + kind + '" is not available in this build (supported: ' + this.kinds().join(', ') + ').'
      ctx.container.appendChild(note)
      ctx.onCleanup(() => note.remove())
      return { dispose: () => note.remove() }
    }
    return renderer.mount(ctx, renderer.validateConfig(config))
  }
}

export const defaultPetRendererRegistry = new RendererRegistry()
