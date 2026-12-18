import { describe, expect, it } from 'vitest'
import {
  AFFINITY_MAX,
  affinityViewOf,
  applyInteraction,
  applyTurnReward,
  defaultAffinityConfig,
  rankOf,
  type AffinityState,
  type PetInteraction,
} from '../src/affinity.ts'
import { arb, forAll } from './support/pbt.ts'

const SEED = 0x5eed0a11

const weirdPoints = arb.constantFrom(
  0,
  Number.NaN,
  Number.POSITIVE_INFINITY,
  Number.NEGATIVE_INFINITY,
  -50,
  -0.5,
  1,
  AFFINITY_MAX,
  AFFINITY_MAX + 999,
)

const weirdStamp = arb.constantFrom(
  0,
  1,
  9_999,
  10_000,
  29_999,
  30_000,
  123_456,
  Number.NaN,
  Number.POSITIVE_INFINITY,
  Number.NEGATIVE_INFINITY,
)

const stateArb = arb.record({
  points: weirdPoints,
  lastPetAt: weirdStamp,
  lastFeedAt: weirdStamp,
  pets: arb.integer(0, 3),
  feeds: arb.integer(0, 3),
  petRejects: arb.integer(0, 5),
  feedRejects: arb.integer(0, 5),
  turns: arb.integer(0, 10),
})

function clampPoints(points: number): number {
  if (!Number.isFinite(points)) return 0
  return Math.min(AFFINITY_MAX, Math.max(0, points))
}

function cooldownActive(nowMs: number, lastAt: number, cooldownMs: number): boolean {
  if (lastAt === 0 || !Number.isFinite(nowMs) || !Number.isFinite(lastAt)) return false
  const elapsed = nowMs - lastAt
  return elapsed >= 0 && elapsed < cooldownMs
}

describe('affinity bug-fix properties (view and rejection clamping)', () => {
  it('operator sees the affinity view clamp arbitrary persisted points and cooldowns', () => {
    // Given an arbitrary persisted affinity state and clock, including non-finite values.
    const input = arb.record({ state: stateArb, now: weirdStamp })
    // When the state view is produced.
    forAll(input, ({ state, now }) => {
      const view = affinityViewOf(state, now, defaultAffinityConfig)
      // Then points and rank come from the clamped value and cooldown flags follow the clock rules.
      const safe = clampPoints(state.points)
      expect(view.points).toBe(safe)
      expect(Number.isFinite(view.points)).toBe(true)
      expect(view.points).toBeGreaterThanOrEqual(0)
      expect(view.points).toBeLessThanOrEqual(AFFINITY_MAX)
      expect(view.rank).toBe(rankOf(safe).name)
      expect(view.petCooldown).toBe(cooldownActive(now, state.lastPetAt, defaultAffinityConfig.petCooldownMs))
      expect(view.feedCooldown).toBe(cooldownActive(now, state.lastFeedAt, defaultAffinityConfig.feedCooldownMs))
    }, { seed: SEED, runs: 200 })
  })

  it('operator rejected by a cooldown still gets clamped points and a zero delta', () => {
    // Given arbitrary corrupt points and a timestamp inside both cooldowns.
    const input = arb.record({
      state: stateArb,
      kind: arb.constantFrom<PetInteraction>('pet', 'feed'),
      elapsed: arb.integer(0, 9_999),
    })
    // When the interaction is refused by the cooldown branch.
    forAll(input, ({ state, kind, elapsed }) => {
      const base = 50_000
      const guarded: AffinityState = { ...state, lastPetAt: base, lastFeedAt: base }
      const now = base + elapsed
      const outcome = applyInteraction(guarded, kind, now, defaultAffinityConfig)
      // Then the returned state is clamped, the delta is zero, and only the reject counter moved.
      expect(outcome.accepted).toBe(false)
      expect(outcome.delta).toBe(0)
      expect(outcome.affinity.points).toBe(clampPoints(guarded.points))
      expect(Number.isFinite(outcome.affinity.points)).toBe(true)
      expect(outcome.affinity.points).toBeGreaterThanOrEqual(0)
      expect(outcome.affinity.points).toBeLessThanOrEqual(AFFINITY_MAX)
      if (kind === 'pet') {
        expect(outcome.affinity.petRejects).toBe(guarded.petRejects + 1)
        expect(outcome.affinity.lastPetAt).toBe(base)
      } else {
        expect(outcome.affinity.feedRejects).toBe(guarded.feedRejects + 1)
        expect(outcome.affinity.lastFeedAt).toBe(base)
      }
    }, { seed: SEED + 1, runs: 200 })
  })

  it('operator receiving an interaction keeps points bounded and reports the real clamped delta', () => {
    // Given arbitrary corrupt points, kind, and clock including rollbacks and non-finite stamps.
    const input = arb.record({
      state: stateArb,
      kind: arb.constantFrom<PetInteraction>('pet', 'feed'),
      now: arb.constantFrom(0, 1, 9_999, 10_000, 29_999, 30_000, 123_456, Number.NaN, Number.POSITIVE_INFINITY),
    })
    // When the interaction is applied.
    forAll(input, ({ state, kind, now }) => {
      const view = affinityViewOf(state, now, defaultAffinityConfig)
      const expectedCooldown = kind === 'pet' ? view.petCooldown : view.feedCooldown
      const outcome = applyInteraction(state, kind, now, defaultAffinityConfig)
      const base = clampPoints(state.points)
      const reward = kind === 'pet' ? defaultAffinityConfig.petReward : defaultAffinityConfig.feedReward
      // Then acceptance matches the view and the delta is measured from the clamped base.
      expect(outcome.accepted).toBe(!expectedCooldown)
      if (expectedCooldown) {
        expect(outcome.delta).toBe(0)
        expect(outcome.affinity.points).toBe(base)
      } else {
        expect(outcome.affinity.points).toBe(clampPoints(base + reward))
        expect(outcome.delta).toBe(outcome.affinity.points - base)
      }
      expect(Number.isFinite(outcome.affinity.points)).toBe(true)
      expect(outcome.affinity.points).toBeGreaterThanOrEqual(0)
      expect(outcome.affinity.points).toBeLessThanOrEqual(AFFINITY_MAX)
    }, { seed: SEED + 2, runs: 200 })
  })

  it('operator rewarded for a turn keeps the reward even from corrupt persisted points', () => {
    // Given arbitrary persisted points from the corrupt-value boundary set.
    // When the turn reward is applied.
    forAll(stateArb, (state) => {
      const after = applyTurnReward(state, defaultAffinityConfig)
      // Then the reward lands on the clamped base and the result stays finite and bounded.
      expect(after.points).toBe(clampPoints(clampPoints(state.points) + defaultAffinityConfig.turnReward))
      expect(after.turns).toBe(state.turns + 1)
      expect(Number.isFinite(after.points)).toBe(true)
      expect(after.points).toBeGreaterThanOrEqual(0)
      expect(after.points).toBeLessThanOrEqual(AFFINITY_MAX)
    }, { seed: SEED + 3, runs: 200 })
  })
})
