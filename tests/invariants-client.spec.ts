import { describe, expect, it } from 'vitest'
import type { ConfigForm, ConfigFormSnapshot } from '@deepseek-ai/dsh-client-ui-settings/client'
import type { PetTrackDef } from '../src/registry.ts'
import type { ActivityPhase, PetAnimation } from '../src/state.ts'
import type { PetStateView } from '../src/service.ts'
import { createSequenceTimeline, sequenceFrameAt } from '../src/client/sequences.ts'
import { framePosition, scaledCellSize, trimTrack } from '../src/client/spritesheet.ts'
import { createPhaseStream } from '../src/client/phase-stream.ts'
import { DEFAULT_WORK_TICK_MS, createWorkTickGate, workTickWindowMs } from '../src/client/work-tick-gate.ts'
import {
  CardForm,
  booleanField,
  choiceField,
  numberField,
  secretField,
  textField,
  type FieldSpec,
} from '../src/client/settings-form.ts'
import { createPetStore } from '../src/client/pet-store.ts'
import { frames2dRenderer, type PetFrames2dConfig } from '../src/client/renderers/frames2d.ts'
import { arb, forAll } from './support/pbt.ts'

const SEED_SEQ = 0x10101010
const SEED_SPRITE = 0x20202020
const SEED_STREAM = 0x30303030
const SEED_GATE = 0x40404040
const SEED_FRAMES2D = 0x50505050

const ANIMATIONS: readonly PetAnimation[] = [
  'idle', 'running-right', 'running-left', 'waving', 'jumping',
  'failed', 'waiting', 'running', 'review',
]

function buildTracks(durationsByAnimation: Partial<Record<PetAnimation, number[]>> = {}): Record<PetAnimation, PetTrackDef> {
  const tracks = {} as Record<PetAnimation, PetTrackDef>
  for (const animation of ANIMATIONS) {
    const durations = durationsByAnimation[animation] ?? [100]
    tracks[animation] = { frames: durations.map((_, index) => index), durations, loop: true }
  }
  return tracks
}

describe('sequence timeline invariants', () => {
  it('operator sampling a sequence timeline gets only declared animations and positive remaining time', () => {
    // Given a random sequence, per-track durations and sample elapsed time
    const input = arb.record({
      sequence: arb.array(arb.constantFrom('idle', 'running', 'waiting', 'review'), 1, 4),
      durations: arb.array(arb.constantFrom(0, 1, 50, 100, 200, 500), 1, 5),
      elapsed: arb.constantFrom(-1000, -1, 0, 1, 50, 100, 250, 500, 999, 1000, 5000),
    })
    // When the timeline is sampled
    forAll(input, ({ sequence, durations, elapsed }) => {
      const tracks = {} as Record<PetAnimation, PetTrackDef>
      for (const animation of ANIMATIONS) {
        tracks[animation] = { frames: durations.map((_, index) => index), durations, loop: true }
      }
      const timeline = createSequenceTimeline(sequence as PetAnimation[], tracks)
      const total = sequence.reduce((sum, animation) => sum + tracks[animation as PetAnimation].durations.reduce((a, b) => a + b, 0), 0)
      const frame = timeline.frameAt(elapsed)
      // Then the frame belongs to the declared sequence and remaining time is at least one millisecond
      expect(sequence).toContain(frame.animation)
      const track = tracks[frame.animation]
      expect(Number.isInteger(frame.frameIndex)).toBe(true)
      expect(frame.frameIndex).toBeGreaterThanOrEqual(0)
      expect(frame.frameIndex).toBeLessThan(track.frames.length)
      const remaining = timeline.remainingAt(elapsed)
      expect(Number.isFinite(remaining)).toBe(true)
      expect(remaining).toBeGreaterThanOrEqual(1)
      expect(timeline.frameAt(elapsed)).toEqual(sequenceFrameAt(sequence as PetAnimation[], tracks, elapsed))
      if (total > 0 && elapsed >= 0) {
        expect(timeline.frameAt(elapsed + total)).toEqual(frame)
        expect(timeline.remainingAt(elapsed + total)).toBe(remaining)
      }
      if (elapsed < 0) expect(timeline.frameAt(elapsed)).toEqual(timeline.frameAt(0))
    }, { seed: SEED_SEQ, runs: 200 })
  })
})

describe('spritesheet invariants', () => {
  it('operator scaling sprite cells and trimming tracks gets integer non-empty tables within bounds', () => {
    // Given random cells, scales, grid positions and trim counts
    const input = arb.record({
      cellWidth: arb.integer(1, 512),
      cellHeight: arb.integer(1, 512),
      scale: arb.constantFrom(0.001, 0.1, 0.37, 1, 1.234, 10),
      row: arb.integer(0, 20),
      col: arb.integer(0, 20),
      frameCount: arb.integer(0, 40),
      frameLength: arb.integer(1, 20),
      durationLength: arb.integer(1, 20),
    })
    // When the cell is scaled, positioned and the track trimmed
    forAll(input, (g) => {
      const cell = { width: g.cellWidth, height: g.cellHeight }
      const scaled = scaledCellSize(cell, g.scale)
      expect(Number.isInteger(scaled.width)).toBe(true)
      expect(Number.isInteger(scaled.height)).toBe(true)
      expect(scaled.width).toBe(Math.max(1, Math.round(g.cellWidth * g.scale)))
      expect(scaled.height).toBe(Math.max(1, Math.round(g.cellHeight * g.scale)))
      const position = framePosition(cell, g.row, g.col, g.scale)
      expect(position.x).toBe(-g.col * scaled.width)
      expect(position.y).toBe(-g.row * scaled.height)
      expect(Number.isInteger(position.x)).toBe(true)
      expect(Number.isInteger(position.y)).toBe(true)
      const frames = Array.from({ length: g.frameLength }, (_, index) => index * 2)
      const durations = Array.from({ length: g.durationLength }, (_, index) => 100 + index)
      const trimmed = trimTrack({ frames, durations, loop: false, fallback: 'idle' }, g.frameCount)
      const expected = Math.max(1, Math.min(g.frameCount, g.frameLength, g.durationLength))
      // Then the scaled cell is integer at least one and the trimmed table is a bounded prefix
      expect(trimmed.frames).toEqual(frames.slice(0, expected))
      expect(trimmed.durations).toEqual(durations.slice(0, expected))
      expect(trimmed.loop).toBe(false)
      expect(trimmed.fallback).toBe('idle')
      expect(trimmed.frames.length).toBe(expected)
      expect(trimmed.durations.length).toBe(expected)
    }, { seed: SEED_SPRITE, runs: 200 })
  })
})

describe('phase stream invariants', () => {
  it('operator using the phase stream sees only real changes and snapshot dispatch', () => {
    // Given a stream and a sequence of pushed phases
    const input = arb.record({
      initial: arb.constantFrom<ActivityPhase>('idle', 'thinking'),
      phases: arb.array(arb.constantFrom<ActivityPhase>('idle', 'waiting', 'thinking', 'tool', 'review', 'done', 'failed'), 0, 20),
    })
    forAll(input, ({ initial, phases }) => {
      const stream = createPhaseStream(initial)
      const first: ActivityPhase[] = []
      const second: ActivityPhase[] = []
      const offFirst = stream.subscribe((phase) => first.push(phase))
      stream.subscribe((phase) => second.push(phase))
      // When each phase is pushed
      let current = initial
      const expected: ActivityPhase[] = []
      for (const next of phases) {
        stream.push(next)
        if (next !== current) {
          expected.push(next)
          current = next
        }
        expect(stream.get()).toBe(current)
      }
      // Then both listeners observed exactly the changes and unsubscribe silences one
      expect(first).toEqual(expected)
      expect(second).toEqual(expected)
      offFirst()
      const before = first.length
      const next = current === 'idle' ? 'done' : 'idle'
      stream.push(next)
      expect(first.length).toBe(before)
      expect(stream.get()).toBe(next)
    }, { seed: SEED_STREAM, runs: 200 })
    const stream = createPhaseStream('idle')
    const seen: string[] = []
    let added = false
    stream.subscribe((phase) => {
      seen.push('first:' + phase)
      if (!added) {
        added = true
        stream.subscribe((next) => seen.push('late:' + next))
      }
    })
    stream.push('thinking')
    stream.push('done')
    expect(seen).toEqual(['first:thinking', 'first:done', 'late:done'])
    const stream2 = createPhaseStream('idle')
    const seen2: string[] = []
    let offB = (): void => {}
    stream2.subscribe(() => {
      seen2.push('A')
      offB()
    })
    offB = stream2.subscribe(() => { seen2.push('B') })
    stream2.push('waiting')
    stream2.push('done')
    expect(seen2).toEqual(['A', 'B', 'A'])
  })
})

describe('work tick gate invariants', () => {
  it('operator gating work ticks sees the window clamp and cooldown acceptance', () => {
    // Given every boundary and non-finite tick value
    const windows: Array<[number | undefined, number]> = [
      [undefined, DEFAULT_WORK_TICK_MS],
      [Number.NaN, DEFAULT_WORK_TICK_MS],
      [Number.POSITIVE_INFINITY, DEFAULT_WORK_TICK_MS],
      [Number.NEGATIVE_INFINITY, DEFAULT_WORK_TICK_MS],
      [-5, 1000],
      [0, 1000],
      [1, 1000],
      [999, 1000],
      [1000, 1000],
      [1001, 1001],
      [10_000, 10_000],
      [60_000, 60_000],
      [60_001, 60_000],
      [1e9, 60_000],
    ]
    for (const [value, expected] of windows) expect(workTickWindowMs(value)).toBe(expected)
    // Given random step sequences at an ordinary wall clock
    const input = arb.record({
      tick: arb.constantFrom(1000, 2000, 10_000, 60_000),
      steps: arb.array(arb.constantFrom(0, 1, 999, 1000, 1999, 2000, 9999, 10_000, 60_000), 1, 15),
    })
    // When the gate adjudicates each step
    forAll(input, ({ tick, steps }) => {
      let now = 1_000_000
      const gate = createWorkTickGate(() => now)
      let last = 0
      const window = workTickWindowMs(tick)
      for (const step of steps) {
        now += step
        const allowed = now - last >= window
        expect(gate.allow(tick)).toBe(allowed)
        if (allowed) last = now
      }
      gate.reset()
      expect(gate.allow(tick)).toBe(true)
      expect(gate.allow(tick)).toBe(false)
    }, { seed: SEED_GATE, runs: 200 })
  })
})

describe('settings form invariants', () => {
  it('operator editing arbitrary settings fields gets a parse result that round-trips through format', () => {
    // Given the numeric field constraints and a table of text inputs
    const numericCases: Array<{ spec: FieldSpec; integer: boolean; min?: number }> = [
      { spec: numberField('count'), integer: false },
      { spec: numberField('count', { integer: true }), integer: true },
      { spec: numberField('count', { min: 0 }), integer: false, min: 0 },
      { spec: numberField('count', { integer: true, min: 0 }), integer: true, min: 0 },
    ]
    const texts = ['', '  ', '0', '1', '-1', '1.5', '2.0', 'abc', 'NaN', 'Infinity', '-Infinity', '1e3', ' 42 ', '0x10']
    for (const { spec, integer, min } of numericCases) {
      for (const text of texts) {
        const parsed = spec.parse(text)
        const trimmed = text.trim()
        let expected: unknown
        if (trimmed === '') expected = { kind: 'clear' }
        else {
          const value = Number(trimmed)
          const valid = Number.isFinite(value) && (!integer || Number.isInteger(value)) && (min === undefined || value >= min)
          expected = valid ? { kind: 'set', value } : undefined
        }
        // Then parsing matches the declared constraints and valid values round-trip through format
        expect(parsed).toEqual(expected)
        if (parsed !== undefined && parsed.kind === 'set') {
          expect(spec.format(parsed.value)).toBe(String(parsed.value))
          expect(spec.parse(spec.format(parsed.value))).toEqual({ kind: 'set', value: parsed.value })
        }
      }
      expect(spec.format('not-a-number')).toBe('')
    }
    // Given text, secret, boolean and choice fields
    const textSpec = textField('name')
    const secretSpec = secretField('token')
    expect(secretSpec.secret).toBe(true)
    expect(textSpec.parse('  hi  ')).toEqual({ kind: 'set', value: 'hi' })
    expect(textSpec.parse('   ')).toEqual({ kind: 'clear' })
    expect(textSpec.format(7)).toBe('')
    expect(textSpec.format('x')).toBe('x')
    const boolSpec = booleanField('flag')
    expect(boolSpec.parse('')).toEqual({ kind: 'clear' })
    expect(boolSpec.parse(' true ')).toEqual({ kind: 'set', value: true })
    expect(boolSpec.parse('false')).toEqual({ kind: 'set', value: false })
    expect(boolSpec.parse('TRUE')).toBeUndefined()
    expect(boolSpec.parse('1')).toBeUndefined()
    expect(boolSpec.format(true)).toBe('true')
    expect(boolSpec.format('true')).toBe('')
    const choice = choiceField('mode', ['a', 'b'])
    expect(choice.parse('')).toEqual({ kind: 'clear' })
    expect(choice.parse('a')).toEqual({ kind: 'set', value: 'a' })
    expect(choice.parse(' a ')).toBeUndefined()
    expect(choice.parse('c')).toBeUndefined()
    expect(choice.format('b')).toBe('b')
    expect(choice.format('c')).toBe('')
  })

  it('plugin staging arbitrary settings edits saves only valid fields and keeps invalid ones staged', async () => {
    // Given a fake config form holding a ready snapshot
    const snapshot: { current: ConfigFormSnapshot<Record<string, unknown>> } = {
      current: { status: 'ready', value: { count: 1, age: 5, name: '' }, base: { count: 1, age: 5, name: '' }, user: {}, revision: 1, writable: true },
    }
    const listeners = new Set<() => void>()
    const calls: unknown[][] = []
    let accept = true
    const form = {
      getSnapshot: () => snapshot.current,
      subscribe(listener: () => void) {
        listeners.add(listener)
        return () => { listeners.delete(listener) }
      },
      async mutate(ops: readonly unknown[]) {
        calls.push([...ops])
        if (!accept) return false
        const user = { ...(snapshot.current.user as Record<string, unknown>) }
        const value = { ...(snapshot.current.value as Record<string, unknown>) }
        for (const op of ops as Array<{ op: string; path: string[]; value?: unknown }>) {
          const field = op.path[0]!
          if (op.op === 'set') {
            user[field] = op.value
            value[field] = op.value
          }
        }
        snapshot.current = { ...snapshot.current, user, value, revision: (snapshot.current.revision ?? 0) + 1 }
        for (const listener of [...listeners]) listener()
        return true
      },
      async set() { return true },
      async unset() { return true },
    } as unknown as ConfigForm<Record<string, unknown>>
    const card = new CardForm<Record<string, unknown>>(form, [
      numberField('count', { integer: true, min: 0 }),
      numberField('age', { integer: true, min: 0 }),
      textField('name'),
    ])
    try {
      // When valid and invalid edits are staged together
      card.actions().edit('count', '3')
      card.actions().edit('age', '-1')
      card.actions().edit('name', 'Alice')
      expect(card.shell().dirty).toBe(true)
      expect(card.shell().invalid).toBe(true)
      expect(card.field('age')).toEqual({ text: '-1', overridden: false, invalid: true })
      // Then requesting a save sends only the valid fields
      await card.requestSave()
      expect(calls).toHaveLength(1)
      const ops = calls[0] as Array<{ op: string; path: string[]; value?: unknown }>
      expect(ops.map((entry) => [entry.op, entry.path[0], entry.value])).toEqual([
        ['set', 'count', 3],
        ['set', 'name', 'Alice'],
      ])
      // And landed fields clear while the invalid edit stays staged
      expect(card.shell().failed).toBe(false)
      expect(card.shell().invalid).toBe(true)
      expect(card.shell().dirty).toBe(true)
      expect(card.field('count')).toEqual({ text: '3', overridden: true, invalid: false })
      expect(card.field('name')).toEqual({ text: 'Alice', overridden: true, invalid: false })
      expect(card.field('age')).toEqual({ text: '-1', overridden: false, invalid: true })
      // When the transport refuses the next valid edit
      accept = false
      card.actions().edit('count', '4')
      await card.requestSave()
      expect(card.shell().failed).toBe(true)
      expect(card.field('count').text).toBe('4')
      expect(card.field('count').invalid).toBe(false)
      // And a later accepted save lands it
      accept = true
      await card.requestSave()
      expect(card.shell().failed).toBe(false)
      expect(card.field('count')).toEqual({ text: '4', overridden: true, invalid: false })
      expect(card.field('age').invalid).toBe(true)
    } finally {
      card.dispose()
    }
  })

  it('plugin serializing rapid settings saves never overlaps mutations and queues one follow-up', async () => {
    // Given a config form whose mutation resolves only when released
    const snapshot: { current: ConfigFormSnapshot<Record<string, unknown>> } = {
      current: { status: 'ready', value: { count: 1 }, base: { count: 1 }, user: {}, revision: 1, writable: true },
    }
    const listeners = new Set<() => void>()
    const waiters: Array<() => void> = []
    let calls = 0
    let concurrent = 0
    let peak = 0
    const form = {
      getSnapshot: () => snapshot.current,
      subscribe(listener: () => void) {
        listeners.add(listener)
        return () => { listeners.delete(listener) }
      },
      async mutate(ops: readonly unknown[]) {
        calls += 1
        concurrent += 1
        peak = Math.max(peak, concurrent)
        await new Promise<void>((resolve) => { waiters.push(resolve) })
        concurrent -= 1
        const user = { ...(snapshot.current.user as Record<string, unknown>) }
        const value = { ...(snapshot.current.value as Record<string, unknown>) }
        for (const op of ops as Array<{ op: string; path: string[]; value?: unknown }>) {
          if (op.op === 'set') {
            user[op.path[0]!] = op.value
            value[op.path[0]!] = op.value
          }
        }
        snapshot.current = { ...snapshot.current, user, value, revision: (snapshot.current.revision ?? 0) + 1 }
        for (const listener of [...listeners]) listener()
        return true
      },
      async set() { return true },
      async unset() { return true },
    } as unknown as ConfigForm<Record<string, unknown>>
    const card = new CardForm<Record<string, unknown>>(form, [numberField('count', { integer: true, min: 0 })])
    try {
      // When a second save is requested while the first mutation is still pending
      card.actions().edit('count', '2')
      const first = card.requestSave()
      card.actions().edit('count', '3')
      const second = card.requestSave()
      await second
      expect(calls).toBe(1)
      expect(peak).toBe(1)
      // Then releasing the first mutation lets exactly one queued mutation run afterwards
      waiters.shift()!()
      for (let round = 0; round < 10; round += 1) await Promise.resolve()
      expect(calls).toBe(2)
      waiters.shift()!()
      await first
      // And the form ends clean with the latest value landed
      expect(peak).toBe(1)
      expect(calls).toBe(2)
      expect(card.shell().failed).toBe(false)
      expect(card.field('count')).toEqual({ text: '3', overridden: true, invalid: false })
    } finally {
      card.dispose()
    }
  })
})

describe('pet store invariants', () => {
  it('operator reading the pet store skips identical polls and never resurrects a null snapshot', () => {
    // Given a base snapshot and several variants
    const base = (over: Partial<PetStateView> = {}): PetStateView => ({
      animation: 'idle',
      phase: 'idle',
      sessionActive: false,
      affinity: { points: 0, rank: '幼鲸', rankEmoji: '*', pets: 0, feeds: 0, turns: 0, petCooldown: false, feedCooldown: false },
      display: { visible: true, size: 160, right: 24, bottom: 120, bubbleScale: 1 },
      pet: { id: 'plain-pet', displayName: 'Plain', description: '' },
      name: 'Plain',
      treats: { stocked: 0, max: 20 },
      ...over,
    })
    const variants = [base(), base({ animation: 'running' as PetStateView['animation'], phase: 'thinking' }), base({ name: 'Other' })]
    for (const variant of variants) {
      const store = createPetStore().create()
      let publishes = 0
      store.subscribe(() => { publishes += 1 })
      expect(store.getSnapshot().snapshot).toBeNull()
      // When gameplay and feedback patch a null snapshot
      store.actions.setGameplayView({ stats: { mood: 1 }, mode: 'work' })
      expect(store.getSnapshot().snapshot).toBeNull()
      expect(store.getSnapshot().state).toBe('loading')
      expect(publishes).toBe(0)
      store.actions.setFeedback({ text: 'hi', kind: 'none', at: 1 })
      expect(publishes).toBe(1)
      expect(store.getSnapshot().snapshot).toBeNull()
      // When a snapshot arrives twice in identical JSON form
      store.actions.setSnapshot(variant)
      const first = store.getSnapshot().snapshot
      expect(first).toEqual(variant)
      expect(store.getSnapshot().state).toBe('ready')
      const afterFirst = publishes
      store.actions.setSnapshot(JSON.parse(JSON.stringify(variant)) as PetStateView)
      // Then the identical poll does not publish and keeps the same reference
      expect(publishes).toBe(afterFirst)
      expect(store.getSnapshot().snapshot).toBe(first)
      // When an error state is set and the same snapshot arrives
      store.actions.setState('error', 'transport')
      const afterError = publishes
      store.actions.setSnapshot(JSON.parse(JSON.stringify(variant)) as PetStateView)
      // Then the snapshot republishes and clears the error
      expect(publishes).toBe(afterError + 1)
      expect(store.getSnapshot().state).toBe('ready')
      expect(store.getSnapshot().error).toBeNull()
      // When the gameplay view patches a live snapshot
      const beforePatch = store.getSnapshot().snapshot
      store.actions.setGameplayView({ stats: { mood: 2 }, mode: null })
      const patched = store.getSnapshot().snapshot
      expect(patched).not.toBe(beforePatch)
      expect(patched?.gameplay).toEqual({ stats: { mood: 2 }, mode: null })
      expect(patched?.name).toBe(variant.name)
      expect(store.getSnapshot().state).toBe('ready')
      // And a poll carrying the same patched gameplay skips publication
      const beforePoll = publishes
      store.actions.setSnapshot({ ...(JSON.parse(JSON.stringify(variant)) as PetStateView), gameplay: { stats: { mood: 2 }, mode: null } })
      expect(publishes).toBe(beforePoll)
      expect(store.getSnapshot().snapshot).toBe(patched)
    }
  })
})

describe('frames2d renderer config invariants', () => {
  it('operator validating arbitrary frames2d renderer configs gets fail-closed structural guarantees', () => {
    // Given arbitrary configs with malformed tracks, phases and skins
    const trackRaw = arb.record({
      frames: arb.oneOf<unknown>(arb.array(arb.string('ab/. ', 0, 8), 0, 3), arb.constantFrom<unknown>(undefined, 'x')),
      durations: arb.oneOf<unknown>(arb.array(arb.constantFrom(-1, 0, 0.5, 1, 100), 0, 3), arb.constantFrom<unknown>(undefined, 'x')),
      loop: arb.oneOf<unknown>(arb.boolean(), arb.constantFrom<unknown>('yes', 0)),
      fallback: arb.constantFrom<string | undefined>(undefined, 'idle', 'ghost'),
    })
    const input = arb.record({
      trackName: arb.constantFrom('idle', 'work', 'Bad'),
      track: trackRaw,
      phases: arb.oneOf<unknown>(
        arb.constantFrom<unknown>(null, 7),
        arb.record({ idle: arb.constantFrom<unknown>('idle', 'ghost', 7) }),
        arb.record({ idle: arb.constantFrom('idle', 'work'), thinking: arb.constantFrom('work', 'ghost') }),
      ),
      skins: arb.oneOf<unknown>(
        arb.constantFrom<unknown>(undefined, 'x'),
        arb.array(arb.record({
          id: arb.constantFrom<unknown>('s', '', 7),
          label: arb.constantFrom<unknown>('L', '', 7),
          idleTrack: arb.constantFrom('idle', 'work', 'ghost', ''),
          clickActions: arb.array(arb.record({
            track: arb.constantFrom('idle', 'ghost'),
            probability: arb.constantFrom(-1, 0, 0.5, 1, 2, Number.NaN),
          }), 0, 2),
          phrases: arb.oneOf<unknown>(arb.constantFrom<unknown>(undefined, 'x'), arb.array(arb.constantFrom<unknown>('p', 7), 0, 2)),
        }), 0, 3),
      ),
    })
    // When the config is validated
    forAll(input, (g) => {
      const track: Record<string, unknown> = {}
      if (g.track.frames !== undefined) track.frames = g.track.frames
      if (g.track.durations !== undefined) track.durations = g.track.durations
      if (g.track.loop !== undefined) track.loop = g.track.loop
      if (g.track.fallback !== undefined) track.fallback = g.track.fallback
      const config: Record<string, unknown> = {
        tracks: { [g.trackName]: track },
        phases: g.phases,
      }
      if (g.skins !== undefined && g.skins !== 'x') config.skins = g.skins
      let parsed: PetFrames2dConfig | undefined
      try { parsed = frames2dRenderer.validateConfig(config as never) as PetFrames2dConfig } catch { parsed = undefined }
      if (parsed === undefined) return
      // Then accepted configs have non-empty matched track tables and a resolvable idle phase
      expect(Object.keys(parsed.tracks).length).toBeGreaterThanOrEqual(1)
      for (const candidate of Object.values(parsed.tracks)) {
        expect(Array.isArray(candidate.frames)).toBe(true)
        expect(candidate.frames.length).toBeGreaterThanOrEqual(1)
        for (const frame of candidate.frames) {
          expect(typeof frame).toBe('string')
          expect(frame.length).toBeGreaterThanOrEqual(1)
        }
        expect(candidate.durations.length).toBe(candidate.frames.length)
        for (const duration of candidate.durations) {
          expect(typeof duration).toBe('number')
          expect(duration).toBeGreaterThan(0)
        }
        expect(typeof candidate.loop).toBe('boolean')
        if (candidate.fallback !== undefined) expect(typeof candidate.fallback).toBe('string')
      }
      expect(typeof parsed.phases.idle).toBe('string')
      expect(parsed.tracks[parsed.phases.idle]).toBeDefined()
      for (const skin of parsed.skins ?? []) {
        expect(typeof skin.id).toBe('string')
        expect(typeof skin.label).toBe('string')
        expect(typeof skin.idleTrack).toBe('string')
        expect(parsed.tracks[skin.idleTrack]?.loop).toBe(true)
        for (const action of skin.clickActions ?? []) {
          expect(parsed.tracks[action.track]).toBeDefined()
          expect(action.probability).toBeGreaterThan(0)
          expect(action.probability).toBeLessThanOrEqual(1)
          if (action.phrases !== undefined) expect(Array.isArray(action.phrases)).toBe(true)
        }
        for (const target of Object.values(skin.gameplayTracks ?? {})) {
          expect(parsed.tracks[target]).toBeDefined()
        }
      }
    }, { seed: SEED_FRAMES2D, runs: 250 })
  })
})
