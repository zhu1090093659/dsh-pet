
import type { ActivityPhase } from '../state.ts'

export interface PhaseStream {
  get(): ActivityPhase
  subscribe(listener: (phase: ActivityPhase) => void): () => void
  push(phase: ActivityPhase): void
}

export function createPhaseStream(initial: ActivityPhase = 'idle'): PhaseStream {
  let current = initial
  const listeners = new Set<(phase: ActivityPhase) => void>()
  return {
    get: () => current,
    subscribe(listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    push(phase) {
      if (phase === current) return
      current = phase
      for (const listener of [...listeners]) listener(phase)
    },
  }
}
