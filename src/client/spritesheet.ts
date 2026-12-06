
import { rowOf, type PetAnimation } from '../state.ts'
import type { PetCell, PetTrackDef } from '../registry.ts'

export type TrackDef = PetTrackDef

export function rowOfTrack(animation: PetAnimation): number {
  return rowOf(animation)
}

export function scaledCellSize(cell: PetCell, scale: number): { width: number; height: number } {
  return {
    width: Math.max(1, Math.round(cell.width * scale)),
    height: Math.max(1, Math.round(cell.height * scale)),
  }
}

export function framePosition(cell: PetCell, row: number, col: number, scale = 1): { x: number; y: number } {
  const scaled = scaledCellSize(cell, scale)
  return { x: -col * scaled.width, y: -row * scaled.height }
}

export function trimTrack(track: TrackDef, frameCount: number): TrackDef {
  const n = Math.max(1, Math.min(frameCount, track.frames.length, track.durations.length))
  return {
    frames: track.frames.slice(0, n),
    durations: track.durations.slice(0, n),
    loop: track.loop,
    ...(track.fallback === undefined ? {} : { fallback: track.fallback }),
  }
}
