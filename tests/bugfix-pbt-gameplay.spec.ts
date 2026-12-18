import { describe, expect, it } from 'vitest'
import {
  clampGameplay,
  parseGameplayManifest,
  settleGameplay,
  type PetGameplayManifest,
  type PetGameplayState,
} from '../src/gameplay.ts'
import { arb, forAll } from './support/pbt.ts'

const SEED = 0x5eed0c03
const CURRENCY_MAX = 9_999_999

const MANIFEST: PetGameplayManifest = {
  stats: {
    mood: { max: 100, initial: 80, decayPerMinute: 2, idleDecayPerMinute: 1 },
    energy: { max: 100, initial: 90, decayPerMinute: 1.5, workingDecayPerMinute: 3 },
  },
  passiveIncome: {
    currency: 'coins',
    amount: 5,
    intervalMs: 12_000,
  },
  modes: {
    rest: {
      state: 'rest',
      label: 'Rest',
      restore: { stat: 'energy', amount: 4, intervalMs: 15_000 },
    },
  },
}

const corruptStat = arb.constantFrom<number | undefined>(
  undefined,
  0,
  Number.NaN,
  Number.POSITIVE_INFINITY,
  Number.NEGATIVE_INFINITY,
  -1e9,
  -0.5,
  0.5,
  50.5,
  100,
  1000,
)

const corruptCurrency = arb.constantFrom(
  0,
  Number.NaN,
  Number.POSITIVE_INFINITY,
  Number.NEGATIVE_INFINITY,
  -1e9,
  -0.5,
  0.5,
  50.5,
  CURRENCY_MAX,
  CURRENCY_MAX + 9999,
)

const corruptCarry = arb.constantFrom<number | undefined>(
  undefined,
  0,
  Number.NaN,
  Number.POSITIVE_INFINITY,
  Number.NEGATIVE_INFINITY,
  -1,
  -5_000,
  1,
  11_999,
  12_000,
  14_999,
  15_000,
  99_999,
)

function clampStat(value: number | undefined, initial: number, max: number): number {
  if (value === undefined || Number.isNaN(value)) return Math.min(max, Math.max(0, initial))
  return Math.min(max, Math.max(0, value))
}

function clampCurrency(value: number): number {
  if (Number.isNaN(value)) return 0
  if (value === Number.POSITIVE_INFINITY) return CURRENCY_MAX
  if (value <= 0) return 0
  return Math.min(CURRENCY_MAX, Math.floor(value))
}

describe('gameplay bug-fix properties (corrupt state, carry and image paths)', () => {
  it('operator clamping arbitrary corrupt gameplay state lands in bounds and is idempotent', () => {
    // Given arbitrary corrupt stats and currencies, including missing, NaN and +-Infinity.
    const input = arb.record({ mood: corruptStat, energy: corruptStat, coins: corruptCurrency })
    // When the state is clamped once and then clamped again.
    forAll(input, (raw) => {
      const state: PetGameplayState = {
        stats: { mood: raw.mood as number, energy: raw.energy as number },
        currencies: { coins: raw.coins },
        mode: null,
        settledAt: 1000,
      }
      clampGameplay(state, MANIFEST)
      // Then every value matches the bounded clamp and a second clamp changes nothing.
      expect(state.stats.mood).toBe(clampStat(raw.mood, 80, 100))
      expect(state.stats.energy).toBe(clampStat(raw.energy, 90, 100))
      expect(state.currencies.coins).toBe(clampCurrency(raw.coins))
      expect(Number.isFinite(state.stats.mood)).toBe(true)
      expect(Number.isFinite(state.stats.energy)).toBe(true)
      expect(Number.isFinite(state.currencies.coins)).toBe(true)
      expect(Number.isInteger(state.currencies.coins)).toBe(true)
      expect(state.currencies.coins).toBeGreaterThanOrEqual(0)
      expect(state.currencies.coins).toBeLessThanOrEqual(CURRENCY_MAX)
      const snapshot = JSON.stringify(state)
      clampGameplay(state, MANIFEST)
      expect(JSON.stringify(state)).toBe(snapshot)
    }, { seed: SEED, runs: 250 })
  })

  it('operator settling arbitrary non-finite gameplay state never leaks NaN or out-of-range values', () => {
    // Given arbitrary corrupt state, carries, mode, settlement anchor and elapsed time.
    const input = arb.record({
      elapsed: arb.constantFrom(-120_000, -1, 0, 1, 5_999, 12_000, 15_000, 60_000, 3_600_000, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY),
      settledAt: arb.constantFrom(0, 1000, 50_000, Number.NaN, Number.POSITIVE_INFINITY),
      incomeCarryMs: corruptCarry,
      restoreCarryMs: corruptCarry,
      mode: arb.constantFrom<string | null>(null, 'rest'),
      sessionActive: arb.boolean(),
      mood: corruptStat,
      energy: corruptStat,
      coins: corruptCurrency,
    })
    // When settlement runs at a derived clock that may itself be non-finite.
    forAll(input, (raw) => {
      const state: PetGameplayState = {
        stats: { mood: raw.mood as number, energy: raw.energy as number },
        currencies: { coins: raw.coins },
        mode: raw.mode,
        settledAt: raw.settledAt,
        incomeCarryMs: raw.incomeCarryMs,
        restoreCarryMs: raw.restoreCarryMs,
      }
      if (raw.incomeCarryMs === undefined) delete state.incomeCarryMs
      if (raw.restoreCarryMs === undefined) delete state.restoreCarryMs
      const before = JSON.stringify(state)
      const anchor = state.settledAt
      const now = raw.settledAt + raw.elapsed
      const changed = settleGameplay(state, MANIFEST, now, { sessionActive: raw.sessionActive })
      const elapsedMs = now - anchor
      if (!Number.isFinite(elapsedMs) || elapsedMs <= 0) {
        // Then an invalid clock is refused without touching any field.
        expect(changed).toBe(false)
        expect(JSON.stringify(state)).toBe(before)
        return
      }
      // Then a valid clock leaves every stat, currency, carry and anchor finite and in range.
      expect(Number.isFinite(state.stats.mood)).toBe(true)
      expect(Number.isFinite(state.stats.energy)).toBe(true)
      expect(state.stats.mood).toBeGreaterThanOrEqual(0)
      expect(state.stats.mood).toBeLessThanOrEqual(100)
      expect(state.stats.energy).toBeGreaterThanOrEqual(0)
      expect(state.stats.energy).toBeLessThanOrEqual(100)
      expect(Number.isFinite(state.currencies.coins)).toBe(true)
      expect(Number.isInteger(state.currencies.coins)).toBe(true)
      expect(state.currencies.coins).toBeGreaterThanOrEqual(0)
      expect(state.currencies.coins).toBeLessThanOrEqual(CURRENCY_MAX)
      expect(Number.isFinite(state.incomeCarryMs)).toBe(true)
      expect(state.incomeCarryMs!).toBeGreaterThanOrEqual(0)
      expect(state.incomeCarryMs!).toBeLessThan(12_000)
      if (state.mode === 'rest') {
        expect(Number.isFinite(state.restoreCarryMs)).toBe(true)
        expect(state.restoreCarryMs!).toBeGreaterThanOrEqual(0)
        expect(state.restoreCarryMs!).toBeLessThan(15_000)
      } else {
        expect(state.restoreCarryMs).toBe(0)
      }
      expect(state.settledAt).toBe(now)
    }, { seed: SEED + 1, runs: 250 })
  })

  it('operator parsing arbitrary shop image strings accepts exactly safe manifest-relative paths', () => {
    // Given arbitrary shop image strings over path separators, dots, colons, controls and letters.
    const image = arb.string('abXY019/._\\:- \t\n\u0001', 0, 20)
    // When the gameplay parser validates the shop item.
    forAll(image, (rawImage) => {
      const errors: string[] = []
      const parsed = parseGameplayManifest({
        shop: {
          items: [{
            id: 'treat',
            label: 'Treat',
            price: 10,
            currency: 'coins',
            image: rawImage,
            effects: [{ currency: 'coins', amount: 1 }],
          }],
        },
      }, { stateNames: new Set(['idle']), error: (message) => { errors.push(message) } })
      const safe = rawImage !== ''
        && !rawImage.startsWith('/')
        && !rawImage.includes('\\')
        && !rawImage.includes(':')
        && ![...rawImage].some(ch => ch.charCodeAt(0) < 0x20)
        && !rawImage.split('/').some(segment => segment === '' || segment === '.' || segment === '..')
      // Then the parser accepts the image exactly when it is a safe manifest-relative path.
      expect(errors.some(message => message.includes('gameplay.shop.treat.image'))).toBe(!safe)
      if (safe) {
        expect(errors).toEqual([])
        expect(parsed?.shop?.items[0]?.image).toBe(rawImage)
      } else {
        expect(parsed).toBeUndefined()
      }
    }, { seed: SEED + 2, runs: 250 })
  })
})
