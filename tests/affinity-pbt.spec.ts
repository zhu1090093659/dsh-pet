import { describe, expect, it } from 'vitest'
import {
  AFFINITY_MAX,
  affinityViewOf,
  applyInteraction,
  applyTurnReward,
  defaultAffinityConfig,
  type AffinityState,
} from '../src/affinity.ts'

function mulberry32(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let z = state
    z = Math.imul(z ^ (z >>> 15), z | 1)
    z ^= z + Math.imul(z ^ (z >>> 7), z | 61)
    return ((z ^ (z >>> 14)) >>> 0) / 0x100000000
  }
}

describe('pet affinity properties (boundedness, NaN immunity, cooldown agreement)', () => {
  it('maintains [0, AFFINITY_MAX], delta conservation, and view/apply agreement under random clocks including rollbacks', () => {
    const rand = mulberry32(6001)
    let state: AffinityState = {
      points: 0,
      pets: 0,
      feeds: 0,
      turns: 0,
      petRejects: 0,
      feedRejects: 0,
      lastPetAt: 0,
      lastFeedAt: 0,
    }
    let now = 50
    for (let step = 0; step < 500; step += 1) {
      // Include occasional clock rollbacks and near-zero timestamps.
      const jump = rand() < 0.15
        ? -Math.floor(rand() * 200_000)
        : Math.floor(rand() * 200_000)
      now = Math.max(1, now + jump)
      const kind = rand() < 0.5 ? 'pet' : 'feed'
      const viewBefore = affinityViewOf(state, now, defaultAffinityConfig)
      const expectedCooldown = kind === 'pet' ? viewBefore.petCooldown : viewBefore.feedCooldown
      const outcome = applyInteraction(state, kind, now, defaultAffinityConfig)

      expect(outcome.accepted).toBe(!expectedCooldown)
      expect(Number.isFinite(outcome.affinity.points)).toBe(true)
      expect(outcome.affinity.points).toBeGreaterThanOrEqual(0)
      expect(outcome.affinity.points).toBeLessThanOrEqual(AFFINITY_MAX)
      expect(outcome.affinity.points - state.points).toBe(outcome.delta)
      state = outcome.affinity
    }
  })

  it('recovers deterministically when persisted points are NaN or +/-Infinity', () => {
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -50, AFFINITY_MAX + 999]) {
      const state: AffinityState = {
        points: bad,
        pets: 0,
        feeds: 0,
        turns: 0,
        petRejects: 0,
        feedRejects: 0,
        lastPetAt: 0,
        lastFeedAt: 0,
      }
      const outcome = applyInteraction(state, 'pet', 1000, defaultAffinityConfig)
      expect(Number.isFinite(outcome.affinity.points)).toBe(true)
      expect(outcome.affinity.points).toBeGreaterThanOrEqual(0)
      expect(outcome.affinity.points).toBeLessThanOrEqual(AFFINITY_MAX)
      const afterTurn = applyTurnReward(state, defaultAffinityConfig)
      expect(Number.isFinite(afterTurn.points)).toBe(true)
      expect(afterTurn.points).toBeGreaterThanOrEqual(0)
      expect(afterTurn.points).toBeLessThanOrEqual(AFFINITY_MAX)
      if (!Number.isFinite(bad) || bad < 0) {
        if (bad !== Number.POSITIVE_INFINITY) expect(afterTurn.points).toBe(defaultAffinityConfig.turnReward)
      }
    }
  })
})
