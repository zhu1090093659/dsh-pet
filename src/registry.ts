
import { closeSync, existsSync, openSync, readFileSync, readSync, readdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { ActivityPhase, PetAnimation } from './state.ts'
import { normalizePetRemarks, type PetRemarks, type PetRemarksManifest } from './remarks.ts'
import { mergeVoicePacks, normalizeVoicePack, type PetPanelView, type VoicePack } from './voice-pack.ts'
import { parseDecorationManifest } from './decoration.ts'
import { imageDimensions } from './image-dimensions.ts'
import { PET_DECORATION_API_VERSION, type DecorationView } from './contracts/status-decoration.ts'
import { dshHome } from './dsh-home.ts'
import { parsePetManifest, type PetManifestLive2d, type PetManifestV2, type PetRendererKind } from './manifest-v2.ts'
import type { PetGameplayManifest } from './gameplay.ts'
import { collectModel3References } from './model3.ts'
import { DEFAULT_PET_ID } from './defaults.ts'

export const PET_ROW_ORDER: readonly PetAnimation[] = [
  'idle',
  'running-right',
  'running-left',
  'waving',
  'jumping',
  'failed',
  'waiting',
  'running',
  'review',
]

export interface PetCell {
  width: number
  height: number
}

export const DEFAULT_PET_CELL: PetCell = { width: 192, height: 208 }
export const DEFAULT_PET_COLUMNS = 8
export const DEFAULT_PET_ROW_COUNT = 9

export const DEFAULT_FRAME_COUNTS: readonly number[] = [6, 8, 8, 4, 5, 8, 6, 6, 6]

export function petPackageRoot(importMetaUrl: string): string {
  return fileURLToPath(new URL('../', importMetaUrl))
}

export function codexPetsDir(env: NodeJS.ProcessEnv = process.env, home: string = homedir()): string {
  const raw = env.CODEX_HOME !== undefined && env.CODEX_HOME.trim() !== ''
    ? env.CODEX_HOME.trim()
    : join(home, '.codex')
  const expanded = raw === '~'
    ? home
    : (raw.startsWith('~/') || raw.startsWith('~\\')) ? join(home, raw.slice(2)) : raw
  return join(expanded, 'pets')
}

function finiteInt(value: unknown, fallback: number, max: number): number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= max
    ? value
    : fallback
}

function assetUrl(prefix: string, id: string, file: string): string {
  const path = file.split('/').filter(segment => segment !== '').join('/')
  return prefix + '/' + encodeURIComponent(id) + '/' + path
}

function encodeAssetRel(rel: string): string {
  return rel.split('/').map(segment => encodeURIComponent(segment)).join('/')
}

export interface PetTrackDef {
  frames: number[]
  durations: number[]
  loop: boolean
  fallback?: PetAnimation
}

export const DEFAULT_TRACK_PATTERNS: Record<PetAnimation, {
  durations: number[]
  loop: boolean
  fallback?: PetAnimation
}> = {
  idle: { durations: [500, 500, 600, 500, 500, 600], loop: true },
  'running-right': { durations: [300, 300, 300, 300, 300, 300, 300, 400], loop: true },
  'running-left': { durations: [300, 300, 300, 300, 300, 300, 300, 400], loop: true },
  waving: { durations: [450, 450, 450, 450], loop: true },
  jumping: { durations: [400, 400, 400, 450, 450], loop: false, fallback: 'idle' },
  failed: { durations: [550, 550, 550, 600, 650, 700, 550, 550], loop: false, fallback: 'idle' },
  waiting: { durations: [550, 550, 600, 550, 550, 600], loop: true },
  running: { durations: [330, 330, 330, 330, 330, 400], loop: true },
  review: { durations: [650, 650, 650, 650, 650, 650], loop: true },
}

export interface PetManifest {
  id: string
  displayName: string
  description?: string
  spritesheetPath: string
  cell?: { width?: number; height?: number }
  columns?: number
  frames?: number[]
  tracks?: Partial<Record<PetAnimation, PetTrackOverride>>
  sequences?: Partial<Record<ActivityPhase, PetAnimation[]>>
  remarks?: PetRemarksManifest
}

export interface PetTrackOverride {
  durations?: number[]
  loop?: boolean
  fallback?: PetAnimation
}

export interface PetLive2dDefinition {
  modelUrl: string
  modelPath: string
  scale?: number
  translate?: { x?: number; y?: number }
  motions: Partial<Record<ActivityPhase, string>> & { idle: string }
  expressions?: Partial<Record<ActivityPhase, string>>
  hitAreas?: string[]
}

export interface PetFrames2dTrackView {
  frames: string[]
  durations: number[]
  loop: boolean
  fallback?: string
}

export interface PetFrames2dDefinition {
  tracks: Record<string, PetFrames2dTrackView>
  phases: Partial<Record<ActivityPhase, string>> & { idle: string }
  skins?: PetSkinDefinition[]
}

export interface PetSkinDefinition {
  id: string
  label: string
  idleTrack: string
  clickActions?: PetSkinClickActionDefinition[]
  gameplayTracks?: Record<string, string>
}

export interface PetSkinClickActionDefinition {
  track: string
  probability: number
  phrases?: string[]
}

export interface PetDefinition {
  id: string
  displayName: string
  description: string
  renderer: PetRendererKind
  live2d?: PetLive2dDefinition
  frames2d?: PetFrames2dDefinition
  gameplay?: PetGameplayManifest
  cell: PetCell
  columns: number
  rows: number[]
  atlasRows: number
  tracks: Record<PetAnimation, PetTrackDef>
  sequences?: Partial<Record<ActivityPhase, PetAnimation[]>>
  atlasUrl: string
  manifestUrl: string
  panel?: PetPanelView
}

export interface PetEntry extends PetDefinition {
  dir: string
  spritesheetPath: string
  servable: readonly string[]
  remarks?: PetRemarks
  voice?: VoicePack
}

export interface PetRegistry {
  entries: PetEntry[]
  warnings: string[]
  diagnostics: PetRegistryDiagnostic[]
  byId(id: string): PetEntry | undefined
  defaultEntry(): PetEntry
  globalVoice?: VoicePack
  decorations?: DecorationEntry[]
  decorationById?(id: string): DecorationEntry | undefined
}

export interface DecorationEntry extends DecorationView {
  dir: string
  entryPath: string
  servable: readonly string[]
  license: string
}

export interface PetRegistryDiagnostic {
  level: 'error' | 'warning'
  source: string
  message: string
}

export interface PetRegistryOptions {
  packageRoot: string
  assetPrefix?: string
  petsDir?: string
  dshPetsDir?: string
  extra?: readonly PetManifest[]
}

const PET_ID_PATTERN = /^[a-z0-9][a-z0-9-]*$/
const PATH_SEGMENT_PATTERN = /^[A-Za-z0-9._-]+$/
const PET_NAME_MAX_LENGTH = 80
const PET_PHASES: readonly ActivityPhase[] = ['idle', 'waiting', 'thinking', 'tool', 'review', 'done', 'failed']

function normalizeSequences(
  raw: unknown,
  id: string,
  warn: (message: string) => void,
): Partial<Record<ActivityPhase, PetAnimation[]>> | undefined {
  if (raw === undefined) return undefined
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    warn('manifest ' + id + ': sequences must be an object keyed by activity phase')
    return undefined
  }
  const sequences: Partial<Record<ActivityPhase, PetAnimation[]>> = {}
  for (const [phase, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!PET_PHASES.includes(phase as ActivityPhase)) {
      warn('manifest ' + id + ': unknown sequence phase ' + JSON.stringify(phase))
      continue
    }
    if (!Array.isArray(value) || value.length < 5) {
      warn('manifest ' + id + ': sequence ' + phase + ' must contain at least 5 animations')
      continue
    }
    const unknownIndex = value.findIndex(animation => typeof animation !== 'string' || !PET_ROW_ORDER.includes(animation as PetAnimation))
    if (unknownIndex !== -1) {
      const unknown = value[unknownIndex]
      warn('manifest ' + id + ': sequence ' + phase + ' contains unknown animation ' + JSON.stringify(unknown))
      continue
    }
    sequences[phase as ActivityPhase] = value as PetAnimation[]
  }
  return Object.keys(sequences).length === 0 ? undefined : sequences
}

function buildTracks(
  rows: readonly number[],
  columns: number,
  trackOverrides: Partial<Record<PetAnimation, PetTrackOverride>>,
  warn: (message: string) => void,
): Record<PetAnimation, PetTrackDef> | undefined {
  const tracks = {} as Record<PetAnimation, PetTrackDef>
  for (const [row, animation] of PET_ROW_ORDER.entries()) {
    const pattern = DEFAULT_TRACK_PATTERNS[animation]
    const override = trackOverrides[animation]
    const durations = Array.isArray(override?.durations) && override.durations.length > 0
      ? override.durations.filter((value): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0)
      : pattern.durations
    if (durations.length === 0) {
      warn('track ' + animation + ' carries no usable durations')
      return undefined
    }
    const frameCount = Math.max(1, Math.min(rows[row]!, columns))
    const sized = durations.length >= frameCount
      ? durations.slice(0, frameCount)
      : Array.from({ length: frameCount }, (_, index) => durations[index % durations.length]!)
    tracks[animation] = {
      frames: Array.from({ length: frameCount }, (_, index) => index),
      durations: sized,
      loop: typeof override?.loop === 'boolean' ? override.loop : pattern.loop,
      ...(override?.fallback === undefined
        ? pattern.fallback === undefined ? {} : { fallback: pattern.fallback }
        : PET_ROW_ORDER.includes(override.fallback)
          ? { fallback: override.fallback }
          : pattern.fallback === undefined ? {} : { fallback: pattern.fallback }),
    }
  }
  return tracks
}

export function resolvePetManifest(
  raw: unknown,
  dir: string,
  options: { assetPrefix?: string; warnings?: string[] } = {},
): PetEntry | undefined {
  const { assetPrefix = '/pet', warnings = [] } = options
  const warn = (message: string): void => { warnings.push(message) }
  if (typeof raw !== 'object' || raw === null) {
    warn('manifest is not an object')
    return undefined
  }
  const source = raw as Record<string, unknown>
  const id = typeof source.id === 'string' ? source.id.trim() : ''
  if (!PET_ID_PATTERN.test(id)) {
    warn('manifest id ' + JSON.stringify(String(source.id)) + ' is not a lowercase kebab id')
    return undefined
  }
  const displayName = typeof source.displayName === 'string' && source.displayName.trim() !== ''
    ? source.displayName.trim().slice(0, PET_NAME_MAX_LENGTH)
    : id
  const description = typeof source.description === 'string'
    ? source.description.trim()
    : ''
  const spritesheet = typeof source.spritesheetPath === 'string' && source.spritesheetPath.trim() !== ''
    ? source.spritesheetPath.trim()
    : 'spritesheet.webp'
  const spritesheetPath = spritesheet.split('/').filter(segment => segment !== '')
  if (
    spritesheetPath.length === 0
    || isAbsolute(spritesheet)
    || spritesheet.includes('\\')
    || spritesheetPath.some(segment => segment === '..' || !PATH_SEGMENT_PATTERN.test(segment))
  ) {
    warn('manifest spritesheetPath ' + JSON.stringify(spritesheet) + ' is not a safe relative path')
    return undefined
  }
  const rawCell = (typeof source.cell === 'object' && source.cell !== null ? source.cell : {}) as Record<string, unknown>
  const cell = {
    width: finiteInt(rawCell.width, DEFAULT_PET_CELL.width, 2048),
    height: finiteInt(rawCell.height, DEFAULT_PET_CELL.height, 2048),
  }
  const columns = finiteInt(source.columns, DEFAULT_PET_COLUMNS, 32)
  const atlasRowCount = source.spriteVersionNumber === 2 ? 11 : DEFAULT_PET_ROW_COUNT
  const rows = DEFAULT_FRAME_COUNTS.map((fallback, index) => {
    const value = Array.isArray(source.frames) ? source.frames[index] : undefined
    return finiteInt(value, fallback, columns)
  })
  const remarks = normalizePetRemarks(source.remarks, message => warn('manifest ' + id + ': ' + message))
  const sequences = normalizeSequences(source.sequences, id, warn)
  const trackOverrides = (typeof source.tracks === 'object' && source.tracks !== null ? source.tracks : {}) as Partial<Record<PetAnimation, PetTrackOverride>>
  const tracks = buildTracks(rows, columns, trackOverrides, message => warn('manifest ' + id + ': ' + message))
  if (tracks === undefined) return undefined
  const sheet = spritesheetPath.join('/')
  const urlPrefix = assetPrefix + '/' + encodeURIComponent(id) + '/'
  return {
    id,
    displayName,
    description,
    renderer: 'sprite2d' as const,
    cell,
    columns,
    rows,
    atlasRows: atlasRowCount,
    tracks,
    ...(sequences === undefined ? {} : { sequences }),
    atlasUrl: urlPrefix + sheet,
    manifestUrl: urlPrefix + 'pet.json',
    dir,
    spritesheetPath: sheet,
    servable: [sheet],
    ...(remarks === undefined ? {} : { remarks }),
  }
}

function flattenV2Sprite2d(manifest: PetManifestV2): Record<string, unknown> | undefined {
  const block = manifest.sprite2d
  if (block === undefined) return undefined
  const legacy: Record<string, unknown> = {
    id: manifest.id,
    displayName: manifest.displayName,
    spritesheetPath: block.spritesheetPath,
  }
  if (manifest.description !== undefined) legacy.description = manifest.description
  if (block.cell !== undefined) legacy.cell = block.cell
  if (block.columns !== undefined) legacy.columns = block.columns
  if (block.frames !== undefined) legacy.frames = block.frames
  if (block.tracks !== undefined) legacy.tracks = block.tracks
  if (block.atlasRows !== undefined) {
    if (block.atlasRows === 11) legacy.spriteVersionNumber = 2
    else if (block.atlasRows !== DEFAULT_PET_ROW_COUNT) return undefined
  }
  if (manifest.sequences !== undefined) legacy.sequences = manifest.sequences
  if (manifest.remarks !== undefined) legacy.remarks = manifest.remarks
  return legacy
}

function resolveLive2dEntry(
  manifest: PetManifestV2,
  dir: string,
  options: { assetPrefix?: string; warnings?: string[]; diagnostics?: PetRegistryDiagnostic[] },
): PetEntry | undefined {
  const assetPrefix = options.assetPrefix ?? '/pet'
  const record = (level: 'error' | 'warning', message: string): void => {
    options.diagnostics?.push({ level, source: dir, message })
    options.warnings?.push(message)
  }
  const block = manifest.live2d as PetManifestLive2d | undefined
  if (block === undefined) {
    record('error', 'pet ' + manifest.id + ': renderer live2d requires a live2d block')
    return undefined
  }
  const modelFile = join(dir, block.model)
  let model3: unknown
  try {
    if (guardedScannedJsonStat(modelFile, options, 'live2d model ' + block.model, PET_SCAN_LIVE2D_MODEL_CAP) === undefined) {
      statSync(modelFile)
      return undefined
    }
    model3 = JSON.parse(readFileSync(modelFile, 'utf8'))
  } catch (error) {
    record('error', 'pet ' + manifest.id + ': live2d model ' + block.model + ' is not readable: '
      + (error instanceof Error ? error.message : String(error)))
    return undefined
  }
  const { references, errors } = collectModel3References(model3)
  if (errors.length > 0) {
    for (const message of errors) {
      record('error', 'pet ' + manifest.id + ': live2d model ' + block.model + ': ' + message)
    }
    return undefined
  }
  for (const reference of references) {
    if (!existsSync(join(dir, reference))) {
      record('warning', 'pet ' + manifest.id + ': live2d closure file missing: ' + reference)
    }
  }
  const tracks = buildTracks(DEFAULT_FRAME_COUNTS, DEFAULT_PET_COLUMNS, {}, message => record('warning', 'pet ' + manifest.id + ': ' + message))
  if (tracks === undefined) return undefined
  const remarks = normalizePetRemarks(manifest.remarks, message => record('warning', 'pet ' + manifest.id + ': ' + message))
  const urlPrefix = assetPrefix + '/' + encodeURIComponent(manifest.id) + '/'
  const modelUrl = urlPrefix + block.model
  const live2d: PetLive2dDefinition = {
    modelUrl,
    modelPath: block.model,
    ...(block.scale === undefined ? {} : { scale: block.scale }),
    ...(block.translate === undefined ? {} : { translate: block.translate }),
    motions: block.motions,
    ...(block.expressions === undefined ? {} : { expressions: block.expressions }),
    ...(block.hitAreas === undefined ? {} : { hitAreas: block.hitAreas }),
  }
  return {
    id: manifest.id,
    displayName: manifest.displayName,
    description: manifest.description ?? '',
    renderer: 'live2d' as const,
    live2d,
    cell: { ...DEFAULT_PET_CELL },
    columns: DEFAULT_PET_COLUMNS,
    rows: [...DEFAULT_FRAME_COUNTS],
    atlasRows: DEFAULT_PET_ROW_COUNT,
    tracks,
    atlasUrl: modelUrl,
    manifestUrl: urlPrefix + 'pet.json',
    dir,
    spritesheetPath: block.model,
    servable: [block.model, ...references],
    ...(remarks === undefined ? {} : { remarks }),
  }
}

const FRAMES2D_FILENAME_MS = /_(\d+)\.[^.]+$/
const FRAMES2D_FRAME_INDEX = /(\d+)(?:_\d+)?\.[^.]+$/
const FRAMES2D_DEFAULT_FRAME_MS = 200
const FRAMES2D_IMAGE_EXTENSIONS = new Set(['.webp', '.png', '.gif', '.jpg', '.jpeg'])

function resolveFrames2dEntry(
  manifest: PetManifestV2,
  dir: string,
  options: { assetPrefix?: string; warnings?: string[]; diagnostics?: PetRegistryDiagnostic[] },
): PetEntry | undefined {
  const assetPrefix = options.assetPrefix ?? '/pet'
  const urlPrefix = assetPrefix + '/' + encodeURIComponent(manifest.id) + '/'
  const record = (level: 'error' | 'warning', message: string): void => {
    options.diagnostics?.push({ level, source: dir, message })
    options.warnings?.push(message)
  }
  const block = manifest.frames2d
  if (block === undefined) {
    record('error', 'pet ' + manifest.id + ': renderer frames2d requires a frames2d block')
    return undefined
  }
  const root = block.dir ?? '.'
  const defaultMs = block.defaultFrameMs ?? FRAMES2D_DEFAULT_FRAME_MS
  const idleTrack = block.phases.idle
  const tracks: Record<string, PetFrames2dTrackView> = {}
  const servable: string[] = []
  const firstFrameRel: Record<string, string> = {}
  for (const [name, track] of Object.entries(block.tracks)) {
    const trackDir = root === '.' ? name : root + '/' + name
    let relFrames: string[] = []
    if (track.frames !== undefined) {
      for (const frame of track.frames) {
        const rel = trackDir + '/' + frame
        if (!existsSync(join(dir, rel))) {
          record('warning', 'pet ' + manifest.id + ': frames2d frame missing: ' + rel)
          continue
        }
        relFrames.push(rel)
      }
    } else {
      let files: string[] = []
      try {
        files = readdirSync(join(dir, trackDir)).filter(file => {
          if (file.startsWith('.')) return false
          const dot = file.lastIndexOf('.')
          return dot > 0 && FRAMES2D_IMAGE_EXTENSIONS.has(file.slice(dot).toLowerCase())
        })
      } catch {
        files = []
      }
      const indexes = new Map<string, number | undefined>()
      for (const file of files) {
        const match = FRAMES2D_FRAME_INDEX.exec(file)?.[1]
        indexes.set(file, match === undefined ? undefined : Number(match))
      }
      files.sort((a, b) => {
        const ia = indexes.get(a)
        const ib = indexes.get(b)
        if (ia !== undefined && ib !== undefined && ia !== ib) return ia - ib
        if (ia !== undefined && ib === undefined) return -1
        if (ia === undefined && ib !== undefined) return 1
        return a < b ? -1 : a > b ? 1 : 0
      })
      relFrames = files.map(file => trackDir + '/' + file)
    }
    if (relFrames.length === 0) {
      record('warning', 'pet ' + manifest.id + ': frames2d track ' + JSON.stringify(name) + ' has no frames on disk; dropped')
      continue
    }
    const durations = relFrames.map((rel, index) => {
      if (track.frameMs !== undefined) return track.frameMs[index] ?? defaultMs
      const match = FRAMES2D_FILENAME_MS.exec(rel)
      if (match !== null) {
        const ms = Number(match[1])
        if (Number.isInteger(ms) && ms >= 16 && ms <= 5000) return ms
      }
      return defaultMs
    })
    const loop = track.loop ?? true
    const view: PetFrames2dTrackView = {
      frames: relFrames.map(rel => urlPrefix + encodeAssetRel(rel)),
      durations,
      loop,
      ...(loop ? {} : { fallback: track.fallback ?? idleTrack }),
    }
    tracks[name] = view
    firstFrameRel[name] = relFrames[0]!
    servable.push(...relFrames)
  }
  if (tracks[idleTrack] === undefined) {
    record('error', 'pet ' + manifest.id + ': frames2d idle track ' + JSON.stringify(idleTrack) + ' has no frames on disk')
    return undefined
  }
  const phases = { ...block.phases }
  for (const [phase, target] of Object.entries(phases)) {
    if (target !== undefined && tracks[target] === undefined) {
      record('warning', 'pet ' + manifest.id + ': frames2d phase ' + phase + ' maps to dropped track ' + JSON.stringify(target) + '; using idle')
      phases[phase as ActivityPhase] = idleTrack
    }
  }
  let skins: PetSkinDefinition[] | undefined
  if (block.skins !== undefined) {
    const resolved: PetSkinDefinition[] = []
    for (const skin of block.skins) {
      if (tracks[skin.idleTrack] === undefined) {
        record('warning', 'pet ' + manifest.id + ': frames2d skin ' + JSON.stringify(skin.id) + ' idleTrack dropped; skipping')
        continue
      }
      let clickActions: PetSkinClickActionDefinition[] | undefined
      if (skin.clickActions !== undefined) {
        const kept: PetSkinClickActionDefinition[] = []
        for (const action of skin.clickActions) {
          if (tracks[action.track] === undefined) {
            record('warning', 'pet ' + manifest.id + ': frames2d skin ' + JSON.stringify(skin.id)
              + ' click action track ' + JSON.stringify(action.track) + ' dropped')
            continue
          }
          kept.push(action)
        }
        if (kept.length > 0) clickActions = kept
      }
      let gameplayTracks: Record<string, string> | undefined
      if (skin.gameplayTracks !== undefined) {
        const kept: Record<string, string> = {}
        for (const [state, gTrack] of Object.entries(skin.gameplayTracks)) {
          if (tracks[gTrack] === undefined) {
            record('warning', 'pet ' + manifest.id + ': frames2d skin ' + JSON.stringify(skin.id)
              + ' gameplay track override ' + JSON.stringify(state) + ' -> ' + JSON.stringify(gTrack) + ' dropped')
            continue
          }
          kept[state] = gTrack
        }
        if (Object.keys(kept).length > 0) gameplayTracks = kept
      }
      resolved.push({ ...skin, ...(clickActions === undefined ? {} : { clickActions }), ...(gameplayTracks === undefined ? {} : { gameplayTracks }) })
    }
    if (resolved.length > 0) skins = resolved
  }
  const remarks = normalizePetRemarks(manifest.remarks, message => record('warning', 'pet ' + manifest.id + ': ' + message))
  let gameplay: PetGameplayManifest | undefined
  if (manifest.gameplay !== undefined) {
    gameplay = manifest.gameplay
    if (gameplay.shop !== undefined) {
      const items = []
      for (const item of gameplay.shop.items) {
        if (item.image === undefined) {
          items.push(item)
          continue
        }
        if (!existsSync(join(dir, item.image))) {
          record('warning', 'pet ' + manifest.id + ': gameplay shop item ' + item.id + ' image missing: ' + item.image)
          const { image, ...rest } = item
          items.push(rest)
          continue
        }
        servable.push(item.image)
        items.push({ ...item, image: urlPrefix + encodeAssetRel(item.image) })
      }
      gameplay = { ...gameplay, shop: { ...gameplay.shop, items } }
    }
  }
  const flatTracks = buildTracks(DEFAULT_FRAME_COUNTS, DEFAULT_PET_COLUMNS, {}, message => record('warning', 'pet ' + manifest.id + ': ' + message))
  if (flatTracks === undefined) return undefined
  const firstAbs = join(dir, firstFrameRel[idleTrack]!)
  const dims = readImageDimensions(firstAbs)
  const cell = dims !== undefined && dims.width >= 1 && dims.height >= 1 ? dims : { ...DEFAULT_PET_CELL }
  return {
    id: manifest.id,
    displayName: manifest.displayName,
    description: manifest.description ?? '',
    renderer: 'frames2d' as const,
    frames2d: { tracks, phases, ...(skins === undefined ? {} : { skins }) },
    ...(gameplay === undefined ? {} : { gameplay }),
    cell,
    columns: DEFAULT_PET_COLUMNS,
    rows: [...DEFAULT_FRAME_COUNTS],
    atlasRows: DEFAULT_PET_ROW_COUNT,
    tracks: flatTracks,
    atlasUrl: tracks[idleTrack]!.frames[0]!,
    manifestUrl: urlPrefix + 'pet.json',
    dir,
    spritesheetPath: firstFrameRel[idleTrack]!,
    servable,
    ...(remarks === undefined ? {} : { remarks }),
  }
}

const PET_INSTALL_STAGING_NAME = /\.install-[0-9a-z]{1,11}-[0-9a-z]{1,11}$/

function isPetInstallStagingName(name: string): boolean {
  return PET_INSTALL_STAGING_NAME.test(name)
}

function scanPetDir(dir: string, options: { assetPrefix?: string; warnings?: string[]; diagnostics?: PetRegistryDiagnostic[] }): PetEntry[] {
  let names: string[] = []
  try {
    names = readdirSync(dir).filter(name => !name.startsWith('.'))
  } catch {
    return []
  }
  names.sort()
  const entries: PetEntry[] = []
  for (const name of names) {
    if (isPetInstallStagingName(name)) {
      const leftover = join(dir, name)
      const message = 'skipping install staging leftover ' + name + ' (' + leftover
        + '): an interrupted install left it behind, and it is ignored so it cannot override the finished pet with the same id'
      options.warnings?.push(message)
      options.diagnostics?.push({ level: 'warning', source: leftover, message })
      continue
    }
    const manifestFile = join(dir, name, 'pet.json')
    const parsed = readPetJson(manifestFile, options)
    if (parsed === undefined) continue
    const entryDir = join(dir, name)
    const verdict = parsePetManifest(parsed, entryDir)
    for (const diagnostic of verdict.diagnostics) {
      options.diagnostics?.push({ level: diagnostic.level, source: entryDir, message: diagnostic.message })
      options.warnings?.push(diagnostic.message)
    }
    if (!verdict.ok) continue
    let entry: PetEntry | undefined
    if (verdict.manifest.renderer === 'live2d') {
      entry = resolveLive2dEntry(verdict.manifest, entryDir, options)
    } else if (verdict.manifest.renderer === 'frames2d') {
      entry = resolveFrames2dEntry(verdict.manifest, entryDir, options)
    } else {
      const legacy = flattenV2Sprite2d(verdict.manifest)
      if (legacy === undefined) {
        const note = 'pet ' + verdict.manifest.id + ': sprite2d.atlasRows only supports 9 or 11 under the v1 compat resolver'
        options.diagnostics?.push({ level: 'error', source: entryDir, message: note })
        options.warnings?.push(note)
        continue
      }
      entry = resolvePetManifest(legacy, entryDir, options)
    }
    if (entry === undefined) continue
    const voice = loadVoicePackFile(join(entryDir, 'voice.json'), options)
    entries.push({ ...entry, ...(voice === undefined ? {} : { voice }) })
  }
  return entries
}

function readPetJson(
  file: string,
  options: { warnings?: string[]; diagnostics?: PetRegistryDiagnostic[] },
): unknown {
  if (guardedScannedJsonStat(file, options, 'pet manifest') === undefined) return undefined
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch (error) {
    options.warnings?.push('skipping ' + file + ': ' + (error instanceof Error ? error.message : String(error)))
    return undefined
  }
}

export const PET_SCAN_JSON_CAP = 64 * 1024

export const PET_SCAN_LIVE2D_MODEL_CAP = 32 * 1024 * 1024

function guardedScannedJsonStat(
  file: string,
  options: { warnings?: string[]; diagnostics?: PetRegistryDiagnostic[] },
  what: string,
  cap: number = PET_SCAN_JSON_CAP,
): ReturnType<typeof statSync> | undefined {
  let st: ReturnType<typeof statSync>
  try {
    st = statSync(file)
  } catch {
    return undefined
  }
  const warn = (message: string): void => {
    options.warnings?.push(file + ': ' + message)
    options.diagnostics?.push({ level: 'warning', source: file, message: file + ': ' + message })
  }
  if (!st.isFile()) {
    warn(what + ' is not a regular file; ignored')
    return undefined
  }
  if (st.size > cap) {
    warn(what + ' exceeds the ' + cap + '-byte scan ceiling; ignored')
    return undefined
  }
  return st
}

function loadVoicePackFile(
  file: string,
  options: { warnings?: string[]; diagnostics?: PetRegistryDiagnostic[] },
): VoicePack | undefined {
  if (guardedScannedJsonStat(file, options, 'voice pack') === undefined) return undefined
  const warn = (message: string): void => {
    options.warnings?.push(file + ': ' + message)
    options.diagnostics?.push({ level: 'warning', source: file, message: file + ': ' + message })
  }
  let raw: unknown
  try {
    raw = JSON.parse(readFileSync(file, 'utf8'))
  } catch (error) {
    warn('voice pack is not valid JSON; ignored: ' + (error instanceof Error ? error.message : String(error)))
    return undefined
  }
  return normalizeVoicePack(raw, warn)
}

export const DECORATION_ASSET_PREFIX = '/api/pet/decoration'

function readImageDimensions(file: string): { width: number; height: number } | undefined {
  let header: Buffer
  try {
    const fd = openSync(file, 'r')
    try {
      header = Buffer.alloc(64)
      const read = readSync(fd, header, 0, header.length, 0)
      if (read < 0) return undefined
      header = header.subarray(0, read)
    } finally {
      closeSync(fd)
    }
  } catch {
    return undefined
  }
  return imageDimensions(header)
}

function scanDecorationDir(dir: string, options: { warnings?: string[]; diagnostics?: PetRegistryDiagnostic[] }): DecorationEntry[] {
  let names: string[] = []
  try {
    names = readdirSync(dir).filter(name => !name.startsWith('.'))
  } catch {
    return []
  }
  names.sort()
  const entries: DecorationEntry[] = []
  for (const name of names) {
    const entryDir = join(dir, name)
    const manifestFile = join(entryDir, 'decoration.json')
    if (guardedScannedJsonStat(manifestFile, options, 'decoration descriptor') === undefined) continue
    let raw: unknown
    try {
      raw = JSON.parse(readFileSync(manifestFile, 'utf8'))
    } catch (error) {
      const message = 'skipping ' + manifestFile + ': ' + (error instanceof Error ? error.message : String(error))
      options.warnings?.push(message)
      options.diagnostics?.push({ level: 'error', source: entryDir, message })
      continue
    }
    const verdict = parseDecorationManifest(raw, manifestFile)
    for (const diagnostic of verdict.diagnostics) {
      options.diagnostics?.push({ level: diagnostic.level, source: entryDir, message: diagnostic.message })
      options.warnings?.push(diagnostic.message)
    }
    if (!verdict.ok) continue
    const manifest = verdict.manifest
    if (!existsSync(join(entryDir, manifest.entry))) {
      const message = 'decoration ' + manifest.id + ': strip file missing: ' + manifest.entry
      options.warnings?.push(message)
      options.diagnostics?.push({ level: 'warning', source: entryDir, message })
    } else {
      const actual = readImageDimensions(join(entryDir, manifest.entry))
      if (actual !== undefined) {
        const expectedWidth = manifest.cell.width * manifest.columns
        if (actual.width !== expectedWidth || actual.height !== manifest.cell.height) {
          const message = 'decoration ' + manifest.id + ': strip ' + actual.width + 'x' + actual.height
            + ' does not match cell ' + manifest.cell.width + 'x' + manifest.cell.height + ' x ' + manifest.columns
            + ' columns (expected ' + expectedWidth + 'x' + manifest.cell.height + '); frames will render wrong'
          options.warnings?.push(message)
          options.diagnostics?.push({ level: 'warning', source: entryDir, message })
        }
      }
    }
    entries.push({
      apiVersion: PET_DECORATION_API_VERSION,
      id: manifest.id,
      dir: entryDir,
      entryPath: manifest.entry,
      servable: ['decoration.json', manifest.entry],
      license: manifest.license,
      assetBase: DECORATION_ASSET_PREFIX + '/' + encodeURIComponent(manifest.id),
      entryUrl: DECORATION_ASSET_PREFIX + '/' + encodeURIComponent(manifest.id) + '/' + manifest.entry,
      cell: manifest.cell,
      columns: manifest.columns,
      durations: manifest.durations,
      loop: manifest.loop,
      phases: manifest.phases,
    })
  }
  return entries
}

interface CachedBuiltinAssets {
  fingerprint: string
  entries: PetEntry[]
  petWarnings: string[]
  petDiagnostics: PetRegistryDiagnostic[]
  decorations: DecorationEntry[]
  decorationWarnings: string[]
  decorationDiagnostics: PetRegistryDiagnostic[]
  watches: Array<[string, string]>
}

const BUILTIN_ASSETS_CACHE = new Map<string, CachedBuiltinAssets>()

function statMarker(file: string): string {
  try {
    const st = statSync(file)
    return st.size + ':' + st.mtimeMs + ':' + st.ctimeMs + ':' + st.ino
  } catch {
    return '-'
  }
}

function builtinFingerprint(assetsDir: string): string | undefined {
  let names: string[]
  try {
    names = readdirSync(assetsDir).filter(name => !name.startsWith('.')).sort()
  } catch {
    return undefined
  }
  const parts: string[] = [names.join(',')]
  for (const name of names) {
    if (name === 'decorations') continue
    const dir = join(assetsDir, name)
    parts.push(name + '|' + statMarker(join(dir, 'pet.json')) + '|' + statMarker(join(dir, 'voice.json')))
  }
  const decDir = join(assetsDir, 'decorations')
  let decNames: string[] = []
  try {
    decNames = readdirSync(decDir).filter(name => !name.startsWith('.')).sort()
  } catch {
    decNames = []
  }
  parts.push('decorations:' + decNames.join(','))
  for (const name of decNames) {
    parts.push(name + '|' + statMarker(join(decDir, name, 'decoration.json')))
  }
  return parts.join('/')
}

function assetRelFromUrl(assetPrefix: string, petId: string, url: string): string | undefined {
  const prefix = assetPrefix + '/' + encodeURIComponent(petId) + '/'
  if (!url.startsWith(prefix)) return undefined
  const rel = url.slice(prefix.length)
  return rel.split('/').map(segment => {
    try {
      return decodeURIComponent(segment)
    } catch {
      return segment
    }
  }).join('/')
}

function entryWatches(entry: PetEntry, assetPrefix: string): Array<[string, string]> {
  const paths = new Set<string>()
  paths.add(entry.dir)
  paths.add(join(entry.dir, entry.spritesheetPath))
  if (entry.frames2d !== undefined) {
    let firstIdle: string | undefined
    for (const [name, track] of Object.entries(entry.frames2d.tracks)) {
      const first = track.frames[0]
      if (first === undefined) continue
      const rel = assetRelFromUrl(assetPrefix, entry.id, first)
      if (rel === undefined) continue
      const slash = rel.lastIndexOf('/')
      paths.add(join(entry.dir, slash === -1 ? '.' : rel.slice(0, slash)))
      if (name === entry.frames2d.phases.idle) firstIdle = join(entry.dir, rel)
    }
    if (firstIdle !== undefined) paths.add(firstIdle)
  } else if (entry.live2d !== undefined) {
    paths.add(join(entry.dir, entry.live2d.modelPath))
    for (const rel of entry.servable) paths.add(join(entry.dir, rel))
  }
  return [...paths].sort().map(path => [path, statMarker(path)] as [string, string])
}

function decorationWatches(entry: DecorationEntry): Array<[string, string]> {
  const paths = [entry.dir, join(entry.dir, 'decoration.json'), join(entry.dir, entry.entryPath)]
  return [...new Set(paths)].sort().map(path => [path, statMarker(path)] as [string, string])
}

function watchesFresh(watches: ReadonlyArray<readonly [string, string]>): boolean {
  for (const [path, marker] of watches) {
    if (statMarker(path) !== marker) return false
  }
  return true
}

// Built-in assets ship with the package and are immutable for a process lifetime;
// the manifest fingerprint plus per-entry watch markers still revalidate manifests,
// voice packs, model closures and frame directories so a modified install or fixture
// root rescans, while user pet directories are never cached.
function loadBuiltinAssets(assetsDir: string, assetPrefix: string): CachedBuiltinAssets {
  const fingerprint = builtinFingerprint(assetsDir)
  const cacheKey = assetPrefix + '\u0000' + assetsDir
  if (fingerprint !== undefined) {
    const cached = BUILTIN_ASSETS_CACHE.get(cacheKey)
    if (cached !== undefined && cached.fingerprint === fingerprint && watchesFresh(cached.watches)) return cached
  }
  const petWarnings: string[] = []
  const petDiagnostics: PetRegistryDiagnostic[] = []
  const decorationWarnings: string[] = []
  const decorationDiagnostics: PetRegistryDiagnostic[] = []
  const entries = fingerprint === undefined
    ? []
    : scanPetDir(assetsDir, { assetPrefix, warnings: petWarnings, diagnostics: petDiagnostics })
  const decorations = fingerprint === undefined
    ? []
    : scanDecorationDir(join(assetsDir, 'decorations'), { warnings: decorationWarnings, diagnostics: decorationDiagnostics })
  const watches: Array<[string, string]> = []
  for (const entry of entries) watches.push(...entryWatches(entry, assetPrefix))
  for (const entry of decorations) watches.push(...decorationWatches(entry))
  const result: CachedBuiltinAssets = {
    fingerprint: fingerprint ?? '',
    entries,
    petWarnings,
    petDiagnostics,
    decorations,
    decorationWarnings,
    decorationDiagnostics,
    watches,
  }
  if (fingerprint !== undefined) {
    if (BUILTIN_ASSETS_CACHE.size >= 64) BUILTIN_ASSETS_CACHE.clear()
    BUILTIN_ASSETS_CACHE.set(cacheKey, result)
  }
  return result
}

export function loadPetRegistry(options: PetRegistryOptions): PetRegistry {
  const { packageRoot, assetPrefix = '/pet' } = options
  const warnings: string[] = []
  const diagnostics: PetRegistryDiagnostic[] = []
  const byId = new Map<string, PetEntry>()
  const builtinIds = new Set<string>()
  const builtin = loadBuiltinAssets(join(packageRoot, 'assets'), assetPrefix)
  warnings.push(...builtin.petWarnings)
  diagnostics.push(...builtin.petDiagnostics)

  for (const entry of builtin.entries) {
    if (byId.has(entry.id)) {
      warnings.push('duplicate built-in pet id ' + entry.id + '; the first one wins')
      continue
    }
    byId.set(entry.id, entry)
    builtinIds.add(entry.id)
  }

  const petsDir = options.petsDir ?? codexPetsDir()
  if (petsDir !== '') {
    for (const entry of scanPetDir(petsDir, { assetPrefix, warnings, diagnostics })) {
      if (byId.has(entry.id)) warnings.push('custom pet ' + entry.id + ' overrides the built-in one')
      byId.set(entry.id, entry)
    }
  }

  const dshPetsDir = options.dshPetsDir ?? join(dshHome(), 'pets')
  let globalVoice: VoicePack | undefined
  if (dshPetsDir !== '') {
    for (const entry of scanPetDir(dshPetsDir, { assetPrefix, warnings, diagnostics })) {
      if (byId.has(entry.id)) warnings.push('user pet ' + entry.id + ' overrides an earlier registration')
      byId.set(entry.id, entry)
    }
    globalVoice = loadVoicePackFile(join(dshPetsDir, '.voice.json'), { warnings, diagnostics })
  }

  for (const manifest of options.extra ?? []) {
    const raw = manifest.spritesheetPath
    const dir = raw === undefined || isAbsolute(raw)
      ? join(packageRoot, 'assets', 'extra')
      : dirname(resolve(packageRoot, raw))
    const source = raw === undefined || isAbsolute(raw)
      ? manifest
      : { ...manifest, spritesheetPath: basename(raw) }
    const entry = resolvePetManifest(source, dir, { assetPrefix, warnings })
    if (entry === undefined) continue
    if (byId.has(entry.id)) warnings.push('composed pet ' + entry.id + ' overrides an earlier registration')
    byId.set(entry.id, entry)
  }

  const decorationById = new Map<string, DecorationEntry>()
  warnings.push(...builtin.decorationWarnings)
  diagnostics.push(...builtin.decorationDiagnostics)
  for (const entry of builtin.decorations) {
    decorationById.set(entry.id, entry)
  }
  if (dshPetsDir !== '') {
    for (const entry of scanDecorationDir(join(dshPetsDir, 'decorations'), { warnings, diagnostics })) {
      if (decorationById.has(entry.id)) {
        warnings.push('user decoration ' + entry.id + ' overrides the built-in one')
      }
      decorationById.set(entry.id, entry)
    }
  }

  const entries = [...byId.values()]
  const decorations = [...decorationById.values()]
  return {
    entries,
    warnings,
    diagnostics,
    byId: (id: string) => byId.get(id),
    defaultEntry: () => entries.find(entry => (
      entry.id === DEFAULT_PET_ID && builtinIds.has(entry.id)
    )) ?? entries.find(entry => builtinIds.has(entry.id)) ?? entries[0]!,
    ...(globalVoice === undefined ? {} : { globalVoice }),
    decorations,
    decorationById: (id: string) => decorationById.get(id),
  }
}

export const DEFAULT_DECORATION_ID = 'whale'

export function decorationView(entry: DecorationEntry): DecorationView {
  return {
    apiVersion: PET_DECORATION_API_VERSION,
    id: entry.id,
    assetBase: entry.assetBase,
    entryUrl: entry.entryUrl,
    cell: entry.cell,
    columns: entry.columns,
    durations: entry.durations,
    loop: entry.loop,
    phases: entry.phases,
  }
}

export function petEntryView(entry: PetEntry, globalVoice?: VoicePack): PetDefinition {
  const panel = globalVoice === undefined
    ? entry.voice?.panel
    : mergeVoicePacks(globalVoice, entry.voice)?.panel
  return {
    id: entry.id,
    displayName: entry.displayName,
    description: entry.description,
    renderer: entry.renderer,
    ...(entry.live2d === undefined ? {} : { live2d: entry.live2d }),
    ...(entry.frames2d === undefined ? {} : { frames2d: entry.frames2d }),
    ...(entry.gameplay === undefined ? {} : { gameplay: entry.gameplay }),
    cell: entry.cell,
    columns: entry.columns,
    rows: entry.rows,
    atlasRows: entry.atlasRows,
    tracks: entry.tracks,
    ...(entry.sequences === undefined ? {} : { sequences: entry.sequences }),
    atlasUrl: entry.atlasUrl,
    manifestUrl: entry.manifestUrl,
    ...(panel === undefined ? {} : { panel }),
  }
}

export function petAtlasFile(entry: PetEntry): string {
  return join(entry.dir, entry.spritesheetPath)
}

