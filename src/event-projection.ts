
import type { AssistantStreamFrame } from '@deepseek-ai/dsh-agent'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import type { PetStateInput } from './state.ts'
import {
  StatusVoice,
  toolArgHint,
  toolCategory,
  WhisperEngine,
  whisperCategoryOf,
  looksLikeTestTool,
  type VoicePoolsProvider,
} from './chatter.ts'

export interface ActivityStatusEventLike {
  phase?: string
  line?: string
  phrase?: string
}

export interface ProjectionRuntime {
  activeTools: Set<string>
  testCalls: Set<string>
  officialEventsSeen: boolean
  stepHadFailure: boolean
  voice: StatusVoice
  whispers: WhisperEngine
}

export interface PetActivityTransition {
  input: PetStateInput
  completedTurn?: number
  whisper?: string
}

export function emptyProjectionRuntime(pools?: VoicePoolsProvider): ProjectionRuntime {
  return {
    activeTools: new Set(),
    testCalls: new Set(),
    officialEventsSeen: false,
    stepHadFailure: false,
    voice: new StatusVoice(pools),
    whispers: new WhisperEngine(pools),
  }
}

function displayToolName(name: string): string {
  const compact = name.replace(/\s+/g, ' ').trim() || '工具'
  return compact.length <= 24 ? compact : compact.slice(0, 21) + '...'
}

const ACTIVITY_PHASES: ReadonlySet<string> = new Set(['idle', 'waiting', 'thinking', 'tool', 'review', 'done', 'failed'])

export function isActivityPhase(phase: string): phase is PetStateInput['phase'] {
  return ACTIVITY_PHASES.has(phase)
}

export function projectOfficialEvent(
  event: SessionEvent,
  runtime: ProjectionRuntime,
  nowMs: number = Date.now(),
): PetActivityTransition | undefined {
  switch (event.type) {
    case 'turn/start':
      runtime.activeTools.clear()
      runtime.testCalls.clear()
      runtime.stepHadFailure = false
      return { input: { phase: 'waiting', line: runtime.voice.scene('prepare', nowMs) } }
    case 'step/start':
      runtime.activeTools.clear()
      runtime.testCalls.clear()
      runtime.stepHadFailure = false
      return { input: { phase: 'waiting', line: runtime.voice.scene('waiting', nowMs) } }
    case 'assistant/message':
      return { input: { phase: 'review', line: runtime.voice.scene('review', nowMs) } }
    case 'tool/call': {
      const callId = String(event.data.callId)
      runtime.activeTools.add(callId)
      if (looksLikeTestTool(event.data.name, event.data.arguments)) runtime.testCalls.add(callId)
      const whisper = runtime.whispers.feed(whisperCategoryOf(toolCategory(event.data.name)), nowMs)
      return {
        input: {
          phase: 'tool',
          line: runtime.voice.tool(
            event.data.name,
            displayToolName(event.data.name),
            toolArgHint(event.data.name, event.data.arguments),
            nowMs,
          ),
        },
        ...(whisper === undefined ? {} : { whisper }),
      }
    }
    case 'tool/result': {
      const { message } = event.data
      const callId = String(message.toolCallId)
      const failed = event.data.error !== undefined || message.isError === true
      const wasTest = runtime.testCalls.delete(callId)
      runtime.activeTools.delete(callId)
      runtime.stepHadFailure ||= failed
      const whisper = failed
        ? runtime.whispers.result('fail', nowMs)
        : wasTest
          ? runtime.whispers.result('pass', nowMs)
          : undefined
      const whisperSpread = whisper === undefined ? {} : { whisper }
      if (runtime.activeTools.size > 0) {
        return {
          input: {
            phase: 'tool',
            line: runtime.voice.toolRemaining(runtime.activeTools.size, nowMs),
          },
          ...whisperSpread,
        }
      }
      return runtime.stepHadFailure
        ? { input: { phase: 'failed', line: runtime.voice.scene('toolFailed', nowMs) }, ...whisperSpread }
        : { input: { phase: 'thinking', line: runtime.voice.scene('toolResult', nowMs) }, ...whisperSpread }
    }
    case 'turn/end': {
      runtime.activeTools.clear()
      runtime.testCalls.clear()
      switch (event.data.reason.kind) {
        case 'completed': {
          const whisper = runtime.whispers.result('done', nowMs)
          return {
            input: { phase: 'done', line: runtime.voice.scene('done', nowMs) },
            completedTurn: event.data.turn,
            ...(whisper === undefined ? {} : { whisper }),
          }
        }
        case 'error': {
          const whisper = runtime.whispers.result('fail', nowMs)
          return {
            input: { phase: 'failed', line: runtime.voice.scene('failed', nowMs) },
            ...(whisper === undefined ? {} : { whisper }),
          }
        }
        case 'max-tokens':
          return { input: { phase: 'failed', line: runtime.voice.scene('maxTokens', nowMs) } }
        case 'interrupted':
          return { input: { phase: 'failed', line: runtime.voice.scene('interrupted', nowMs) } }
        case 'blocked':
          return { input: { phase: 'waiting', line: runtime.voice.scene('blocked', nowMs) } }
        case 'aborted':
          return { input: { phase: 'idle' } }
        default:
          return { input: { phase: 'idle' } }
      }
    }
    default:
      return undefined
  }
}

export function projectAssistantStreamFrame(
  frame: AssistantStreamFrame,
  runtime: ProjectionRuntime,
  nowMs: number = Date.now(),
): PetActivityTransition | undefined {
  if (frame.type !== 'chunk') return undefined
  const { chunk } = frame
  if (chunk.type === 'reasoning-delta' && chunk.text.length > 0) {
    const whisper = runtime.whispers.feed('thinking', nowMs)
    return {
      input: { phase: 'thinking', line: runtime.voice.scene('thinking', nowMs) },
      ...(whisper === undefined ? {} : { whisper }),
    }
  }
  if (chunk.type === 'text-delta' && chunk.text.length > 0) {
    const whisper = runtime.whispers.feed('writing', nowMs)
    return {
      input: { phase: 'review', line: runtime.voice.scene('review', nowMs) },
      ...(whisper === undefined ? {} : { whisper }),
    }
  }
  return undefined
}
