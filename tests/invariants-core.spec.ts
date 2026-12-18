import { describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  AFFINITY_MAX,
  applyInteraction,
  applyTurnReward,
  defaultAffinityConfig,
  emptyAffinity,
  rankOf,
  type AffinityState,
} from '../src/affinity.ts'
import {
  consumeTreat,
  defaultTreatConfig,
  emptyTreatLedger,
  settleTreatGrants,
} from '../src/treats.ts'
import {
  REMARK_KINDS,
  REMARK_LINE_MAX,
  REMARK_LINES_MAX,
  RemarkPicker,
  normalizePetRemarks,
} from '../src/remarks.ts'
import {
  animationForPhase,
  PetStateMachine,
  rowOf,
  type ActivityPhase,
  type PetAnimation,
} from '../src/state.ts'
import {
  BUBBLE_SCALE_MAX,
  BUBBLE_SCALE_MIN,
  DISPLAY_INSET_MAX,
  DISPLAY_SIZE_MAX,
  DISPLAY_SIZE_MIN,
  PET_NAME_MAX_LENGTH,
  emptyPersist,
  loadPetPersist,
} from '../src/persist.ts'
import { PetLedger } from '../src/ledger.ts'
import { arb, forAll } from './support/pbt.ts'

const SEED_RANK = 0x1a2b3c4d
const SEED_COMMENT = 0x2b3c4d5e
const SEED_TREATS = 0x3c4d5e6f
const SEED_REMARKS = 0x4d5e6f70
const SEED_STATE = 0x5e6f7081
const SEED_PERSIST = 0x6f708192
const SEED_LEDGER = 0x708192a3
const SEED_INTERACT = 0x8192a3b4

describe('affinity invariants', () => {
  it('operator sees rankOf follow the highest declared threshold monotonically', () => {
    // Given a random strictly ascending ladder starting at zero and two point totals
    const input = arb.record({
      gaps: arb.array(arb.integer(1, 500), 0, 7),
      low: arb.integer(0, 4000),
      high: arb.integer(0, 4000),
    })
    // When both point totals are ranked against the ladder
    forAll(input, ({ gaps, low, high }) => {
      let min = 0
      const ladder = [{ min: 0, name: 'R0' }]
      for (const gap of gaps) {
        min += gap
        ladder.push({ min, name: 'R' + ladder.length })
      }
      const p1 = Math.min(low, high)
      const p2 = Math.max(low, high)
      const r1 = rankOf(p1, ladder)
      const r2 = rankOf(p2, ladder)
      let expected = 0
      for (let index = 0; index < ladder.length; index += 1) {
        if (p1 >= ladder[index]!.min) expected = index
      }
      // Then the selected entry is the highest threshold reached and never regresses
      expect(r1.name).toBe(ladder[expected]!.name)
      expect(r1.min).toBe(ladder[expected]!.min)
      expect(r2.min).toBeGreaterThanOrEqual(r1.min)
      expect(r1.emoji).toBe(rankOf(p1).emoji)
      expect(rankOf(p1, [])).toEqual(rankOf(p1))
    }, { seed: SEED_RANK, runs: 150 })
  })

  it('operator sees non-finite lifetime counters still yield a defined comment', () => {
    // Given counters drawn from non-finite and negative values
    const counter = arb.constantFrom(
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      -7, -0.5, 0, 1, 1e9, Number.MAX_SAFE_INTEGER,
    )
    const input = arb.record({
      count: counter,
      kind: arb.constantFrom<'pet' | 'feed'>('pet', 'feed'),
    })
    // When an accepted interaction derives its remark from that counter
    forAll(input, ({ count, kind }) => {
      const state: AffinityState = {
        ...emptyAffinity(),
        pets: count,
        feeds: count,
        petRejects: count,
        feedRejects: count,
      }
      const out = applyInteraction(state, kind, 10_000, defaultAffinityConfig)
      // Then a built-in fallback keeps the reaction a non-empty string
      expect(out.accepted).toBe(true)
      expect(typeof out.reaction).toBe('string')
      expect(out.reaction.length).toBeGreaterThan(0)
      expect(Number.isFinite(out.affinity.points)).toBe(true)
      const turn = applyTurnReward(state, defaultAffinityConfig)
      expect(Number.isFinite(turn.points)).toBe(true)
      expect(turn.points).toBeLessThanOrEqual(AFFINITY_MAX)
    }, { seed: SEED_COMMENT, runs: 120 })
  })
})

describe('treats invariants', () => {
  it('operator sees consumeTreat refuse non-positive stock and decrement integral stock by one', () => {
    // Given every integral stock from -3 through 25
    for (let stock = -3; stock <= 25; stock += 1) {
      const ledger = { ...emptyTreatLedger(), treats: stock }
      // When the treat is consumed
      const result = consumeTreat(ledger)
      // Then non-positive stock refuses and positive stock drops by exactly one
      if (stock <= 0) {
        expect(result).toEqual({ ok: false })
      } else {
        expect(result.ok).toBe(true)
        if (result.ok) {
          expect(result.ledger.treats).toBe(stock - 1)
          expect(result.ledger).not.toBe(ledger)
        }
        expect(ledger.treats).toBe(stock)
      }
    }
  })

  it('operator sees valid treat settlements keep stock bounded and gained non-negative', () => {
    // Given valid treat configs and ledger anchors including clock rollbacks
    const input = arb.record({
      turnsPerTreat: arb.integer(1, 60),
      timeTreatMs: arb.integer(1000, 200_000),
      maxTreats: arb.integer(0, 30),
      stock: arb.integer(0, 30),
      lastAt: arb.constantFrom(0, 1000, 5000, 1_000_000),
      turnsAtLast: arb.integer(0, 200),
      turns: arb.integer(0, 400),
      now: arb.constantFrom(0, 500, 1000, 4000, 1_000_000, 1_000_000_000),
    })
    // When the settlement runs
    forAll(input, (g) => {
      const maxTreats = g.maxTreats
      const ledger = {
        treats: Math.min(g.stock, maxTreats),
        lastTreatGrantAt: g.lastAt,
        turnsAtLastTreatGrant: g.turnsAtLast,
      }
      const out = settleTreatGrants(ledger, g.turns, g.now, {
        turnsPerTreat: g.turnsPerTreat,
        timeTreatMs: g.timeTreatMs,
        maxTreats,
      })
      const turnDelta = Math.max(0, g.turns - g.turnsAtLast)
      const workGrants = Math.floor(turnDelta / g.turnsPerTreat)
      const anchor = g.lastAt === 0 ? g.now : g.lastAt
      const timeGrants = Math.floor(Math.max(0, g.now - anchor) / g.timeTreatMs)
      // Then gained matches the formula and the stock stays inside its cap
      expect(out.gained).toBe(workGrants + timeGrants)
      expect(out.gained).toBeGreaterThanOrEqual(0)
      expect(Number.isFinite(out.ledger.treats)).toBe(true)
      expect(out.ledger.treats).toBeGreaterThanOrEqual(0)
      expect(out.ledger.treats).toBeLessThanOrEqual(maxTreats)
      expect(Number.isFinite(out.ledger.lastTreatGrantAt)).toBe(true)
      expect(Number.isFinite(out.ledger.turnsAtLastTreatGrant)).toBe(true)
      if (out.gained === 0) expect(out.ledger.treats).toBe(ledger.treats)
      else expect(out.ledger.treats).toBeGreaterThanOrEqual(ledger.treats)
    }, { seed: SEED_TREATS, runs: 200 })
  })
})

describe('remarks invariants', () => {
  it('operator sees normalized remarks keep bounded pools on known slots', () => {
    // Given an arbitrary mix of slot values, arrays and non-string values
    const alphabet = ' ab中～\t\n'
    const poolValue = arb.oneOf<unknown>(
      arb.string(alphabet, 0, 20),
      arb.array(arb.oneOf<unknown>(
        arb.string(alphabet, 0, 200),
        arb.constantFrom<unknown>(1, null, undefined),
      ), 0, 80),
      arb.constantFrom<unknown>(42, true, null, undefined),
    )
    const rawRemarks = arb.oneOf<unknown>(
      arb.record({ pet: poolValue, feed: poolValue, petCooldown: poolValue, bogus: poolValue }),
      arb.array(arb.string(alphabet, 0, 10), 0, 5),
      arb.constantFrom<unknown>('nope', 7, null, undefined),
    )
    // When the remarks block is normalized
    forAll(rawRemarks, (raw) => {
      const warnings: string[] = []
      const out = normalizePetRemarks(raw, (message) => warnings.push(message))
      // Then every kept line stays bounded and every slot belongs to the known set
      if (out !== undefined) {
        for (const [key, pool] of Object.entries(out)) {
          expect(REMARK_KINDS).toContain(key)
          expect(pool.length).toBeGreaterThanOrEqual(1)
          expect(pool.length).toBeLessThanOrEqual(REMARK_LINES_MAX)
          for (const line of pool) {
            expect(typeof line).toBe('string')
            expect(line.length).toBeGreaterThanOrEqual(1)
            expect(line.length).toBeLessThanOrEqual(REMARK_LINE_MAX)
          }
        }
      } else {
        const rejectedInput = raw === undefined || typeof raw !== 'object' || raw === null
        expect(rejectedInput || warnings.length > 0).toBe(true)
      }
    }, { seed: SEED_REMARKS, runs: 200 })
  })

  it('operator sees RemarkPicker keep per-slot precedence and round-robin order', () => {
    // Given custom, voice and built-in pools for a slot
    const picker = new RemarkPicker({ pet: ['c0', 'c1'] }, { pet: ['v0'], feed: ['f0', 'f1'] })
    // When the same slot is picked repeatedly
    const picked = [picker.pick('pet'), picker.pick('pet'), picker.pick('pet'), picker.pick('feed')]
    // Then custom wins, voice fills its slot and built-ins stay as the final fallback
    expect(picked).toEqual(['c0', 'c1', 'c0', 'f0'])
    expect(picker.pick('noTreats').length).toBeGreaterThan(0)
    expect(picker.pickAt('feed', 0)).toBe('f0')
    expect(picker.pickAt('feed', 3)).toBe('f1')
    expect(picker.pickAt('feed', -5)).toBe('f0')
  })
})

describe('state machine invariants', () => {
  it('operator sees every animation map to a distinct spritesheet row and every phase map to a known animation', () => {
    // Given the complete animation and activity-phase lists
    const animations: readonly PetAnimation[] = [
      'idle', 'running-right', 'running-left', 'waving', 'jumping',
      'failed', 'waiting', 'running', 'review',
    ]
    const phases: readonly ActivityPhase[] = ['idle', 'waiting', 'thinking', 'tool', 'review', 'done', 'failed']
    // When rows and animations are derived
    const rows = animations.map((animation) => rowOf(animation))
    const mapped = phases.map((phase) => animationForPhase(phase))
    // Then the rows are a bijection onto 0..8 and every mapped animation is declared
    expect(new Set(rows).size).toBe(animations.length)
    expect([...rows].sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8])
    expect(new Set(mapped).size).toBe(phases.length)
    for (const animation of mapped) expect(animations).toContain(animation)
  })

  it('operator sees the pet state machine settle only at its threshold and bubble only while unsettled', () => {
    // Given a phase, a clock offset and optional phrase/line strings
    const maybeString = arb.oneOf<string | undefined>(
      arb.constantFrom<string | undefined>(undefined),
      arb.string('abc ', 1, 8),
    )
    const input = arb.record({
      phase: arb.constantFrom<ActivityPhase>('idle', 'waiting', 'thinking', 'tool', 'review', 'done', 'failed'),
      delta: arb.constantFrom(-5000, -1, 0, 1, 2399, 2400, 2401, 5000, 100_000),
      phrase: maybeString,
      line: maybeString,
    })
    // When the machine renders after the offset
    forAll(input, ({ phase, delta, phrase, line }) => {
      let now = 10_000
      const machine = new PetStateMachine({ celebrateMs: 2400, failureMs: 2400 }, () => now)
      machine.onSessionActive()
      machine.onActivityStatus({
        phase,
        ...(line === undefined ? {} : { line }),
        ...(phrase === undefined ? {} : { phrase }),
      })
      now = 10_000 + delta
      const snapshot = machine.render()
      const doneSettled = phase === 'done' && delta >= 2400
      const failedSettled = phase === 'failed' && delta >= 2400
      const settled = phase === 'idle' || doneSettled || failedSettled
      // Then animation and bubble follow the settle rules exactly
      expect(snapshot.phase).toBe(phase)
      expect(snapshot.sessionActive).toBe(true)
      expect(snapshot.animation).toBe(doneSettled || failedSettled ? 'idle' : animationForPhase(phase))
      expect(snapshot.animationStartedAt).toBe(now)
      expect(snapshot.bubble).toBe(settled ? undefined : (phrase ?? line))
    }, { seed: SEED_STATE, runs: 250 })
  })
})

describe('persist invariants', () => {
  it('operator loading a non-object persist document gets the empty baseline', () => {
    // Given raw JSON documents that are not persist records
    const documents = ['null', '[]', '"text"', '42', 'true', '{}', '   ', '{"affinity":{"points":1e400}}']
    const dir = mkdtempSync(join(tmpdir(), 'dsh-pet-inv-persist-'))
    try {
      for (const raw of documents) {
        writeFileSync(join(dir, 'pet.json'), raw, 'utf8')
        // When the document loads
        const loaded = loadPetPersist(dir)
        // Then the empty baseline comes back without throwing
        expect(loaded).toEqual(emptyPersist())
      }
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('operator loading arbitrary persisted documents always gets bounded fields', () => {
    // Given arbitrary JSON-shaped documents with wild nested values
    const numPool = arb.constantFrom<unknown>(
      0, 1, -1, 1.5, 20, 32, 160, 1024, 1100, 1e6, 1e7, 1e12,
      Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER + 10, 999_999_999, -5,
    )
    const strPool = arb.string('abcXYZ -_/中～', 0, 24)
    const anyValue = arb.oneOf<unknown>(strPool, numPool, arb.boolean(), arb.constantFrom<unknown>(null, undefined))
    const maybeMap = arb.oneOf<unknown>(anyValue, arb.array(anyValue, 0, 3), arb.record({ otter: anyValue, '': anyValue }))
    const docArb = arb.record({
      petId: anyValue,
      name: anyValue,
      names: maybeMap,
      skins: maybeMap,
      affinity: arb.oneOf<unknown>(anyValue, arb.record({
        points: numPool, lastPetAt: numPool, lastFeedAt: numPool, pets: numPool,
        feeds: numPool, petRejects: numPool, feedRejects: numPool, turns: numPool,
      })),
      treats: arb.oneOf<unknown>(anyValue, arb.record({
        treats: numPool, lastTreatGrantAt: numPool, turnsAtLastTreatGrant: numPool,
      })),
      display: arb.oneOf<unknown>(anyValue, arb.record({
        visible: arb.oneOf<unknown>(arb.boolean(), strPool),
        size: numPool, right: numPool, bottom: numPool, bubbleScale: numPool,
      })),
      gameplay: arb.oneOf<unknown>(anyValue, arb.record({
        otter: arb.record({
          stats: arb.record({ mood: numPool }),
          currencies: arb.record({ coins: numPool }),
          mode: anyValue,
          settledAt: numPool,
          incomeCarryMs: numPool,
          restoreCarryMs: numPool,
        }),
      })),
    })
    const dir = mkdtempSync(join(tmpdir(), 'dsh-pet-inv-bounds-'))
    try {
      // When each document is serialized and loaded
      forAll(docArb, (doc) => {
        writeFileSync(join(dir, 'pet.json'), JSON.stringify(doc), 'utf8')
        const loaded = loadPetPersist(dir)
        // Then every persisted field stays inside its declared bounds
        expect(typeof loaded.petId).toBe('string')
        expect(loaded.petId.trim()).not.toBe('')
        for (const value of Object.values(loaded.names)) {
          expect(typeof value).toBe('string')
          expect(value.trim()).not.toBe('')
          expect(value.length).toBeLessThanOrEqual(PET_NAME_MAX_LENGTH)
        }
        for (const value of Object.values(loaded.skins)) {
          expect(typeof value).toBe('string')
          expect(value).toBe(value.trim())
          expect(value.length).toBeGreaterThan(0)
        }
        expect(Number.isFinite(loaded.affinity.points)).toBe(true)
        expect(loaded.affinity.points).toBeGreaterThanOrEqual(0)
        expect(loaded.affinity.points).toBeLessThanOrEqual(AFFINITY_MAX)
        for (const key of ['lastPetAt', 'lastFeedAt', 'pets', 'feeds', 'petRejects', 'feedRejects', 'turns'] as const) {
          expect(Number.isFinite(loaded.affinity[key])).toBe(true)
          expect(loaded.affinity[key]).toBeGreaterThanOrEqual(0)
          expect(loaded.affinity[key]).toBeLessThanOrEqual(Number.MAX_SAFE_INTEGER)
        }
        expect(Number.isFinite(loaded.treats.treats)).toBe(true)
        expect(loaded.treats.treats).toBeGreaterThanOrEqual(0)
        expect(loaded.treats.treats).toBeLessThanOrEqual(defaultTreatConfig.maxTreats)
        expect(Number.isFinite(loaded.treats.lastTreatGrantAt)).toBe(true)
        expect(Number.isFinite(loaded.treats.turnsAtLastTreatGrant)).toBe(true)
        expect(typeof loaded.display.visible).toBe('boolean')
        expect(Number.isInteger(loaded.display.size)).toBe(true)
        expect(loaded.display.size).toBeGreaterThanOrEqual(DISPLAY_SIZE_MIN)
        expect(loaded.display.size).toBeLessThanOrEqual(DISPLAY_SIZE_MAX)
        for (const key of ['right', 'bottom'] as const) {
          expect(Number.isInteger(loaded.display[key])).toBe(true)
          expect(loaded.display[key]).toBeGreaterThanOrEqual(0)
          expect(loaded.display[key]).toBeLessThanOrEqual(DISPLAY_INSET_MAX)
        }
        expect(Number.isFinite(loaded.display.bubbleScale)).toBe(true)
        expect(loaded.display.bubbleScale).toBeGreaterThanOrEqual(BUBBLE_SCALE_MIN)
        expect(loaded.display.bubbleScale).toBeLessThanOrEqual(BUBBLE_SCALE_MAX)
        for (const item of Object.values(loaded.gameplay)) {
          for (const value of Object.values(item.stats)) {
            expect(Number.isFinite(value)).toBe(true)
            expect(value).toBeGreaterThanOrEqual(0)
            expect(value).toBeLessThanOrEqual(1_000_000)
          }
          for (const value of Object.values(item.currencies)) {
            expect(Number.isInteger(value)).toBe(true)
            expect(value).toBeGreaterThanOrEqual(0)
            expect(value).toBeLessThanOrEqual(9_999_999)
          }
          expect(item.mode === null || (typeof item.mode === 'string' && item.mode.length >= 1 && item.mode.length <= 24)).toBe(true)
          expect(Number.isFinite(item.settledAt)).toBe(true)
          expect(item.settledAt).toBeGreaterThanOrEqual(0)
          expect(item.settledAt).toBeLessThanOrEqual(Number.MAX_SAFE_INTEGER)
          for (const key of ['incomeCarryMs', 'restoreCarryMs'] as const) {
            if (item[key] !== undefined) {
              expect(Number.isFinite(item[key])).toBe(true)
              expect(item[key]!).toBeGreaterThanOrEqual(0)
            }
          }
        }
      }, { seed: SEED_PERSIST, runs: 80, maxShrinks: 20 })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('ledger invariants', () => {
  it('operator sees rewardTurn award only strict high-water turns per session', () => {
    // Given sequences of session/turn observations with repeats and regressions
    const opsArb = arb.array(arb.record({
      session: arb.constantFrom('s1', 's2', 's3'),
      turn: arb.integer(0, 12),
    }), 1, 30)
    // When the ledger rewards the sequence
    forAll(opsArb, (ops) => {
      const ledger = new PetLedger(emptyPersist())
      const high = new Map<string, number>()
      let rewarded = 0
      for (const op of ops) {
        const last = high.get(op.session) ?? 0
        const expected = op.turn > last
        const changed = ledger.rewardTurn(op.session, op.turn, 1_000_000)
        expect(changed).toBe(expected)
        expect(ledger.rewardTurn(op.session, op.turn, 1_000_000)).toBe(false)
        if (expected) {
          rewarded += 1
          high.set(op.session, op.turn)
        }
      }
      // Then only record-high turns increase the total and the treat stock
      expect(ledger.snapshot.affinity.turns).toBe(rewarded)
      expect(ledger.snapshot.affinity.points).toBe(rewarded)
      expect(ledger.snapshot.treats.treats).toBe(Math.floor(rewarded / 30))
      const first = ops[0]!
      ledger.forgetSession(first.session)
      const rearmed = ledger.rewardTurn(first.session, high.get(first.session) ?? 1, 1_000_000)
      expect(rearmed).toBe((high.get(first.session) ?? 1) > 0)
    }, { seed: SEED_LEDGER, runs: 150 })
  })

  it('operator sees feed interactions conserve treat stock and reward only accepted feeds', () => {
    // Given short interaction sequences with advances inside and across cooldowns
    const input = arb.record({
      stock: arb.integer(0, 3),
      ops: arb.array(arb.record({
        kind: arb.constantFrom<'pet' | 'feed'>('pet', 'feed'),
        step: arb.constantFrom(0, 100, 9999, 10_000, 29_999, 30_000, 30_001),
      }), 1, 5),
    })
    // When the ledger processes each interaction
    forAll(input, ({ stock, ops }) => {
      const persist = emptyPersist()
      persist.treats = { treats: stock, lastTreatGrantAt: 1_000_000, turnsAtLastTreatGrant: 0 }
      const ledger = new PetLedger(persist)
      let now = 1_000_000
      for (const op of ops) {
        now += op.step
        const view = ledger.affinityView(now)
        const before = ledger.snapshot.affinity
        const beforeStock = ledger.snapshot.treats.treats
        const result = ledger.interact(op.kind, now)
        expect(typeof result.reaction).toBe('string')
        expect(result.reaction.length).toBeGreaterThan(0)
        expect(Number.isFinite(ledger.snapshot.affinity.points)).toBe(true)
        expect(ledger.snapshot.affinity.points).toBeGreaterThanOrEqual(0)
        expect(ledger.snapshot.affinity.points).toBeLessThanOrEqual(AFFINITY_MAX)
        expect(ledger.snapshot.treats.treats).toBeGreaterThanOrEqual(0)
        expect(ledger.snapshot.treats.treats).toBeLessThanOrEqual(defaultTreatConfig.maxTreats)
        if (op.kind === 'pet') {
          if (view.petCooldown) {
            expect(result.delta).toBe(0)
            expect(ledger.snapshot.affinity.pets).toBe(before.pets)
            expect(ledger.snapshot.affinity.petRejects).toBe(before.petRejects + 1)
          } else {
            expect(result.delta).toBeGreaterThan(0)
            expect(ledger.snapshot.affinity.pets).toBe(before.pets + 1)
          }
        } else if (view.feedCooldown) {
          expect(result.delta).toBe(0)
          expect(ledger.snapshot.treats.treats).toBe(beforeStock)
          expect(ledger.snapshot.affinity.feeds).toBe(before.feeds)
          expect(ledger.snapshot.affinity.feedRejects).toBe(before.feedRejects + 1)
        } else if (beforeStock === 0) {
          expect(result.delta).toBe(0)
          expect(ledger.snapshot.treats.treats).toBe(0)
          expect(ledger.snapshot.affinity.feeds).toBe(before.feeds)
          expect(ledger.snapshot.affinity.points).toBe(before.points)
        } else {
          expect(result.delta).toBeGreaterThan(0)
          expect(ledger.snapshot.treats.treats).toBe(beforeStock - 1)
          expect(ledger.snapshot.affinity.feeds).toBe(before.feeds + 1)
        }
      }
    }, { seed: SEED_INTERACT, runs: 200 })
  })
})
