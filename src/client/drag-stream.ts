
export interface DragStream {
  get(): boolean
  subscribe(listener: (dragging: boolean) => void): () => void
  push(dragging: boolean): void
}

export function createDragStream(): DragStream {
  let current = false
  const listeners = new Set<(dragging: boolean) => void>()
  return {
    get: () => current,
    subscribe(listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    push(dragging) {
      if (dragging === current) return
      current = dragging
      for (const listener of [...listeners]) listener(dragging)
    },
  }
}
