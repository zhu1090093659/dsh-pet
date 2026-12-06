
import type { PetTrackDef } from '../registry.ts'
import type { PetAnimation } from '../state.ts'

export interface SequenceFrame {
  animation: PetAnimation
  frameIndex: number
}

export interface SequenceTimeline {
  frameAt(elapsedMs: number): SequenceFrame
  remainingAt(elapsedMs: number): number
}

interface SequencePoint {
  animation: PetAnimation
  track: PetTrackDef
  frameIndex: number
  offsetInFrame: number
}

export function createSequenceTimeline(
  sequence: readonly PetAnimation[],
  tracks: Record<PetAnimation, PetTrackDef>,
): SequenceTimeline {
  const itemDurations = sequence.map(animation => tracks[animation].durations.reduce((sum, value) => sum + value, 0))
  const sequenceDuration = itemDurations.reduce((sum, value) => sum + value, 0)
  const locate = (elapsedMs: number): SequencePoint => {
    let offset = sequenceDuration > 0 ? Math.max(0, elapsedMs) % sequenceDuration : 0
    let itemIndex = 0
    while (itemIndex < sequence.length - 1 && offset >= itemDurations[itemIndex]!) {
      offset -= itemDurations[itemIndex]!
      itemIndex += 1
    }
    const animation = sequence[itemIndex]!
    const track = tracks[animation]
    let frameIndex = 0
    while (frameIndex < track.frames.length - 1 && offset >= track.durations[frameIndex]!) {
      offset -= track.durations[frameIndex]!
      frameIndex += 1
    }
    return { animation, track, frameIndex, offsetInFrame: offset }
  }
  return {
    frameAt(elapsedMs: number): SequenceFrame {
      const point = locate(elapsedMs)
      return { animation: point.animation, frameIndex: point.frameIndex }
    },
    remainingAt(elapsedMs: number): number {
      const point = locate(elapsedMs)
      return Math.max(1, (point.track.durations[point.frameIndex] ?? 0) - point.offsetInFrame)
    },
  }
}

export function sequenceFrameAt(
  sequence: readonly PetAnimation[],
  tracks: Record<PetAnimation, PetTrackDef>,
  elapsedMs: number,
): SequenceFrame {
  return createSequenceTimeline(sequence, tracks).frameAt(elapsedMs)
}
