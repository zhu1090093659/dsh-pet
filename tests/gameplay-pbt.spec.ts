import { describe, expect, it } from 'vitest'
import { clampGameplay, initialGameplayState, parseGameplayManifest, settleGameplay, type PetGameplayManifest, type PetGameplayState } from '../src/gameplay.ts'

const CURRENCY_MAX = 9_999_999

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

describe('pet gameplay semigroup and clamping properties', () => {
  it('clampGameplay eliminates NaN, +/-Infinity and out-of-range stats and currencies', () => {
    const rand = mulberry32(0x9e7001)
    const wild = [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -1e9, -1, 0, 50.5, 100, 1000, CURRENCY_MAX + 9999]
    for (let i = 0; i < 300; i += 1) {
      const state: PetGameplayState = {
        stats: {
          mood: wild[Math.floor(rand() * wild.length)]!,
          energy: wild[Math.floor(rand() * wild.length)]!,
        },
        currencies: {
          coins: wild[Math.floor(rand() * wild.length)]!,
        },
        mode: null,
        settledAt: 1000,
      }
      clampGameplay(state, MANIFEST)
      expect(Number.isFinite(state.stats.mood)).toBe(true)
      expect(state.stats.mood).toBeGreaterThanOrEqual(0)
      expect(state.stats.mood).toBeLessThanOrEqual(100)
      expect(Number.isFinite(state.stats.energy)).toBe(true)
      expect(state.stats.energy).toBeGreaterThanOrEqual(0)
      expect(state.stats.energy).toBeLessThanOrEqual(100)
      expect(Number.isFinite(state.currencies.coins)).toBe(true)
      expect(Number.isInteger(state.currencies.coins)).toBe(true)
      expect(state.currencies.coins).toBeGreaterThanOrEqual(0)
      expect(state.currencies.coins).toBeLessThanOrEqual(CURRENCY_MAX)
    }
  })

  it('settleGameplay satisfies time-addition semigroup for passive income and unclamped decay', () => {
    const rand = mulberry32(0x9e7002)
    for (let i = 0; i < 300; i += 1) {
      const t0 = 10_000 + Math.floor(rand() * 100_000)
      const dt1 = Math.floor(rand() * 300_000)
      const dt2 = Math.floor(rand() * 300_000)
      const initCarry = Math.floor(rand() * 11_999)
      const sessionActive = rand() < 0.5
      const twoStep: PetGameplayState = {
        ...initialGameplayState(MANIFEST, t0),
        stats: { mood: 95, energy: 95 },
        currencies: { coins: Math.floor(rand() * 10_000) },
        incomeCarryMs: initCarry,
        restoreCarryMs: 0,
      }
      const oneStep: PetGameplayState = {
        ...twoStep,
        stats: { ...twoStep.stats },
        currencies: { ...twoStep.currencies },
      }

      settleGameplay(twoStep, MANIFEST, t0 + dt1, { sessionActive })
      settleGameplay(twoStep, MANIFEST, t0 + dt1 + dt2, { sessionActive })
      settleGameplay(oneStep, MANIFEST, t0 + dt1 + dt2, { sessionActive })

      expect(twoStep.currencies.coins).toBe(oneStep.currencies.coins)
      expect(twoStep.incomeCarryMs).toBe(oneStep.incomeCarryMs)
      expect(twoStep.settledAt).toBe(oneStep.settledAt)
      expect(Math.abs(twoStep.stats.mood! - oneStep.stats.mood!)).toBeLessThan(1e-9)
      expect(Math.abs(twoStep.stats.energy! - oneStep.stats.energy!)).toBeLessThan(1e-9)
    }
  })

  it('settleGameplay rejects backwards clocks and NaN timestamps without mutating state', () => {
    const base = initialGameplayState(MANIFEST, 50_000)
    const snap = JSON.stringify(base)
    for (const now of [50_000, 49_999, 0, -100, Number.NaN, Number.NEGATIVE_INFINITY]) {
      expect(settleGameplay(base, MANIFEST, now, { sessionActive: true })).toBe(false)
      expect(JSON.stringify(base)).toBe(snap)
    }
  })

  it('parseGameplayManifest rejects URI schemes, traversal and control bytes in shop item images', () => {
    const unsafeImages = [
      'https://evil.example/a.png',
      'http://127.0.0.1/a.png',
      'javascript:alert(1)',
      'data:image/png;base64,AA==',
      'file:///etc/passwd',
      '../escape.png',
      'assets/../../escape.png',
      'assets\\win.png',
      '/abs/path.png',
      './dot.png',
      'bad\nname.png',
      '',
    ]
    for (const image of unsafeImages) {
      const errors: string[] = []
      parseGameplayManifest({
        shop: { items: [{ id: 'treat', label: 'Treat', price: 10, currency: 'coins', image }] },
      }, { stateNames: new Set(['idle']), error: (msg) => { errors.push(msg) } })
      expect(
        errors.some(msg => msg.includes('gameplay.shop.treat.image')),
        `expected image rejection for ${JSON.stringify(image)}, got ${JSON.stringify(errors)}`,
      ).toBe(true)
    }
    const okErrors: string[] = []
    const ok = parseGameplayManifest({
      shop: { items: [{ id: 'treat', label: 'Treat', price: 10, currency: 'coins', image: 'frames/treat.png', effects: [{ currency: 'coins', amount: 1 }] }] },
    }, { stateNames: new Set(['idle']), error: (msg) => { okErrors.push(msg) } })
    expect(okErrors).toEqual([])
    expect(ok?.shop?.items[0]?.image).toBe('frames/treat.png')
  })
})
