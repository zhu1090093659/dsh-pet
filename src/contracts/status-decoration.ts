
import type { ActivityPhase } from '../state.ts'

export const PET_DECORATION_API_VERSION = 'x-org.linxin666.pet-center/status-decoration-v1' as const

export type PhaseSegment = { from: number; to: number } | 'hide'

export type PhaseBindings = Partial<Record<ActivityPhase, PhaseSegment>>

export interface DecorationManifest {
  decorationManifestVersion: 1
  id: string
  displayName: string
  license: string
  entry: string
  cell: { width: number; height: number }
  columns: number
  durations: number[]
  loop: boolean
  phases: PhaseBindings
}

export interface DecorationDiagnostic {
  level: 'error' | 'warning'
  message: string
}

export type DecorationManifestParse =
  | { ok: true; manifest: DecorationManifest; diagnostics: DecorationDiagnostic[] }
  | { ok: false; diagnostics: DecorationDiagnostic[] }

export interface DecorationView {
  apiVersion: typeof PET_DECORATION_API_VERSION
  id: string
  assetBase: string
  entryUrl: string
  cell: { width: number; height: number }
  columns: number
  durations: number[]
  loop: boolean
  phases: PhaseBindings
}