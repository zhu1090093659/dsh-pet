import { describe, expect, it } from 'vitest'
import type { AssistantStreamFrame } from '@deepseek-ai/dsh-agent'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import {
  declaredModes,
  isDeclaredMode,
  modeRestoreOf,
  modeStateOf,
  parseGameplayManifest,
  type PetGameplayManifest,
} from '../src/gameplay.ts'
import {
  emptyProjectionRuntime,
  isActivityPhase,
  projectAssistantStreamFrame,
  projectOfficialEvent,
  type ProjectionRuntime,
} from '../src/event-projection.ts'
import { arb, forAll } from './support/pbt.ts'

const SEED_MODES = 0x91a2b3c4
const SEED_EVENTS = 0xa2b3c4d5

function parseGameplay(raw: unknown): { def: PetGameplayManifest | undefined; errors: string[] } {
  const errors: string[] = []
  const def = parseGameplayManifest(raw, {
    stateNames: new Set(['idle', 'work', 'success', 'fail', 'bath', 'play', 'happy']),
    error: (message) => errors.push(message),
  })
  return { def, errors }
}

describe('gameplay invariants', () => {
  it('operator sees gameplay mode helpers agree for every declared mode', () => {
    // Given a manifest assembled from optional work, sleep and named modes
    const input = arb.record({
      hasWork: arb.boolean(),
      hasSleep: arb.boolean(),
      bath: arb.boolean(),
      play: arb.boolean(),
      rest: arb.boolean(),
    })
    // When the manifest is parsed and the mode helpers are queried
    forAll(input, ({ hasWork, hasSleep, bath, play, rest }) => {
      const modes: Record<string, unknown> = {}
      if (bath) modes.bath = { state: 'bath' }
      if (play) modes.play = { state: 'happy' }
      if (rest) modes.rest = { state: 'idle', restore: { stat: 'mood', amount: 2, intervalMs: 1000 } }
      const raw: Record<string, unknown> = { stats: { mood: { max: 100, initial: 50 } } }
      if (hasWork) raw.work = { state: 'work', successState: 'success', failState: 'fail', tickMs: 1000, successProbability: 0.5 }
      if (hasSleep) raw.sleep = { state: 'idle', restore: { stat: 'mood', amount: 1, intervalMs: 1000 } }
      if (Object.keys(modes).length > 0) raw.modes = modes
      const { def, errors } = parseGameplay(raw)
      expect(errors).toEqual([])
      expect(def).toBeDefined()
      if (def === undefined) return
      const expected = [
        ...(hasSleep ? ['sleep'] : []),
        ...Object.keys(modes),
      ]
      // Then declared modes list sleep first, every helper agrees and prototypes never leak
      expect(declaredModes(def)).toEqual(expected)
      for (const mode of expected) {
        expect(isDeclaredMode(def, mode)).toBe(true)
        expect(typeof modeStateOf(def, mode)).toBe('string')
        if (mode === 'sleep') expect(modeRestoreOf(def, mode)).toEqual(def.sleep?.restore)
        else if (mode !== 'work') expect(modeRestoreOf(def, mode)).toEqual(def.modes?.[mode]?.restore)
      }
      expect(isDeclaredMode(def, 'work')).toBe(hasWork)
      expect(modeStateOf(def, 'work')).toBe(hasWork ? 'work' : undefined)
      expect(modeRestoreOf(def, 'work')).toBeUndefined()
      for (const ghost of ['constructor', 'toString', '__proto__', 'wash']) {
        expect(isDeclaredMode(def, ghost)).toBe(false)
        expect(modeStateOf(def, ghost)).toBeUndefined()
        expect(modeRestoreOf(def, ghost)).toBeUndefined()
      }
    }, { seed: SEED_MODES, runs: 150 })
  })
})

describe('event projection invariants', () => {
  it('operator sees projected tool bookkeeping clean up at turn boundaries and step resets', () => {
    // Given arbitrary sequences of turn, step, tool-call and tool-result events
    const eventArb = arb.constantFrom(
      { type: 'turn/start' } as const,
      { type: 'step/start' } as const,
      { type: 'tool/call', callId: 'c0', name: 'bash' } as const,
      { type: 'tool/call', callId: 'c1', name: 'run_tests' } as const,
      { type: 'tool/call', callId: 'c2', name: 'bash' } as const,
      { type: 'tool/result', callId: 'c0', failed: false } as const,
      { type: 'tool/result', callId: 'c1', failed: false } as const,
      { type: 'tool/result', callId: 'c2', failed: true } as const,
      { type: 'turn/end', reason: 'completed', turn: 3 } as const,
      { type: 'turn/end', reason: 'error', turn: 4 } as const,
      { type: 'turn/end', reason: 'aborted', turn: 5 } as const,
    )
    const sequence = arb.array(eventArb, 1, 24)
    // When each event is projected into a fresh runtime
    forAll(sequence, (events) => {
      const runtime: ProjectionRuntime = emptyProjectionRuntime()
      for (let index = 0; index < events.length; index += 1) {
        const spec = events[index]!
        const now = 1000 + index * 100
        let event: SessionEvent
        if (spec.type === 'tool/call') {
          event = { type: 'tool/call', data: { callId: spec.callId, name: spec.name, arguments: '{}' } } as unknown as SessionEvent
        } else if (spec.type === 'tool/result') {
          const message = spec.failed
            ? { toolCallId: spec.callId, isError: true }
            : { toolCallId: spec.callId, isError: false }
          event = { type: 'tool/result', data: { message } } as unknown as SessionEvent
        } else if (spec.type === 'turn/end') {
          event = { type: 'turn/end', data: { reason: { kind: spec.reason }, turn: spec.turn } } as unknown as SessionEvent
        } else {
          event = { type: spec.type } as unknown as SessionEvent
        }
        const transition = projectOfficialEvent(event, runtime, now)
        expect(transition).toBeDefined()
        if (transition === undefined) continue
        expect(isActivityPhase(transition.input.phase)).toBe(true)
        if (spec.type === 'turn/start') {
          expect(runtime.activeTools.size).toBe(0)
          expect(runtime.testCalls.size).toBe(0)
          expect(runtime.stepHadFailure).toBe(false)
        } else if (spec.type === 'step/start') {
          expect(runtime.activeTools.size).toBe(0)
          expect(runtime.stepHadFailure).toBe(false)
        } else if (spec.type === 'tool/call') {
          expect(runtime.activeTools.has(spec.callId)).toBe(true)
          expect(runtime.testCalls.has(spec.callId)).toBe(spec.name === 'run_tests')
          expect(transition.input.phase).toBe('tool')
        } else if (spec.type === 'tool/result') {
          expect(runtime.activeTools.has(spec.callId)).toBe(false)
          expect(runtime.testCalls.has(spec.callId)).toBe(false)
          if (spec.failed) expect(runtime.stepHadFailure).toBe(true)
          const expectedPhase = runtime.activeTools.size > 0
            ? 'tool'
            : runtime.stepHadFailure ? 'failed' : 'thinking'
          expect(transition.input.phase).toBe(expectedPhase)
        } else {
          expect(runtime.activeTools.size).toBe(0)
          expect(runtime.testCalls.size).toBe(0)
          expect(transition.input.phase).toBe(spec.reason === 'completed' ? 'done' : spec.reason === 'aborted' ? 'idle' : 'failed')
          if (spec.reason === 'completed') expect(transition.completedTurn).toBe(spec.turn)
        }
      }
    }, { seed: SEED_EVENTS, runs: 200 })
  })

  it('operator sees terminal reasons, activity phase checks and stream frames map exhaustively', () => {
    // Given every documented turn-end reason
    const reasons: readonly [string, string][] = [
      ['completed', 'done'],
      ['error', 'failed'],
      ['max-tokens', 'failed'],
      ['interrupted', 'failed'],
      ['blocked', 'waiting'],
      ['aborted', 'idle'],
      ['unknown-reason', 'idle'],
    ]
    for (const [reason, expectedPhase] of reasons) {
      const runtime = emptyProjectionRuntime()
      runtime.activeTools.add('x')
      runtime.testCalls.add('x')
      // When the turn ends with that reason
      const event = { type: 'turn/end', data: { reason: { kind: reason }, turn: 7 } } as unknown as SessionEvent
      const transition = projectOfficialEvent(event, runtime, 5000)
      // Then the phase follows the mapping and pending tools clear
      expect(transition?.input.phase).toBe(expectedPhase)
      expect(runtime.activeTools.size).toBe(0)
      expect(runtime.testCalls.size).toBe(0)
    }
    // Given the phase guard
    const valid = ['idle', 'waiting', 'thinking', 'tool', 'review', 'done', 'failed']
    for (const phase of valid) expect(isActivityPhase(phase)).toBe(true)
    for (const phase of ['', 'IDLE', 'tool-use', 'unknown', 'done ']) expect(isActivityPhase(phase)).toBe(false)
    // Given every frame kind and delta pair
    const frameCases: Array<[unknown, string | undefined]> = [
      [{ type: 'chunk', chunk: { type: 'reasoning-delta', text: '' } }, undefined],
      [{ type: 'chunk', chunk: { type: 'reasoning-delta', text: 'x' } }, 'thinking'],
      [{ type: 'chunk', chunk: { type: 'text-delta', text: '' } }, undefined],
      [{ type: 'chunk', chunk: { type: 'text-delta', text: 'y' } }, 'review'],
      [{ type: 'chunk', chunk: { type: 'tool-call-delta', text: 'z' } }, undefined],
      [{ type: 'done' }, undefined],
      [{ type: 'error' }, undefined],
    ]
    for (const [frame, expectedPhase] of frameCases) {
      const runtime = emptyProjectionRuntime()
      // When the assistant stream frame is projected
      const transition = projectAssistantStreamFrame(frame as unknown as AssistantStreamFrame, runtime, 6000)
      // Then only non-empty reasoning/text chunks produce the mapped phase
      if (expectedPhase === undefined) expect(transition).toBeUndefined()
      else expect(transition?.input.phase).toBe(expectedPhase)
    }
  })
})
