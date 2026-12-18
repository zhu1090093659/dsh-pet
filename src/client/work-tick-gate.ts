
export const DEFAULT_WORK_TICK_MS = 10_000

const MIN_WORK_TICK_MS = 1_000
const MAX_WORK_TICK_MS = 60_000

export function workTickWindowMs(tickMs: number | undefined): number {
  if (typeof tickMs !== 'number' || !Number.isFinite(tickMs)) return DEFAULT_WORK_TICK_MS
  return Math.min(MAX_WORK_TICK_MS, Math.max(MIN_WORK_TICK_MS, tickMs))
}

export interface WorkTickGate {
  allow: (tickMs: number | undefined) => boolean
  reset: () => void
}

export function createWorkTickGate(now: () => number = Date.now): WorkTickGate {
  let lastAdjudicatedAt = Number.NEGATIVE_INFINITY
  return {
    allow: (tickMs) => {
      const at = now()
      if (!Number.isFinite(at)) return false
      if (at - lastAdjudicatedAt < workTickWindowMs(tickMs)) return false
      lastAdjudicatedAt = at
      return true
    },
    reset: () => {
      lastAdjudicatedAt = Number.NEGATIVE_INFINITY
    },
  }
}
