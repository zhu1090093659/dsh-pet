
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { dshHome } from './dsh-home.ts'
import { AFFINITY_MAX, emptyAffinity, type AffinityState } from './affinity.ts'
import { defaultTreatConfig, emptyTreatLedger, type TreatLedger } from './treats.ts'
import { DEFAULT_PET_ID, DEFAULT_PET_NAME } from './defaults.ts'
import type { PetGameplayState } from './gameplay.ts'

export { DEFAULT_PET_ID, DEFAULT_PET_NAME } from './defaults.ts'

export interface PetDisplayConfig {
  visible: boolean
  size: number
  right: number
  bottom: number
  bubbleScale: number
}

export const defaultDisplayConfig: PetDisplayConfig = {
  visible: true,
  size: 160,
  right: 24,
  bottom: 120,
  bubbleScale: 1,
}

export const DISPLAY_SIZE_MIN = 32
export const DISPLAY_SIZE_MAX = 1024
export const DISPLAY_INSET_MAX = 10_000

export const BUBBLE_SCALE_MIN = 0.5
export const BUBBLE_SCALE_MAX = 2
export const BUBBLE_BASE_FONT_PX = 12
export const BUBBLE_BASE_SIZE_PX = 160
export const BUBBLE_FONT_MIN_PX = 10
export const BUBBLE_FONT_MAX_PX = 24

export function bubbleScaleFor(display: Pick<PetDisplayConfig, 'size'> & { bubbleScale?: number }): number {
  const size = Number.isFinite(display.size) ? display.size : BUBBLE_BASE_SIZE_PX
  const multiplier = typeof display.bubbleScale === 'number' && Number.isFinite(display.bubbleScale)
    ? display.bubbleScale
    : 1
  const scaled = (size / BUBBLE_BASE_SIZE_PX) * multiplier
  const min = BUBBLE_FONT_MIN_PX / BUBBLE_BASE_FONT_PX
  const max = BUBBLE_FONT_MAX_PX / BUBBLE_BASE_FONT_PX
  return Math.round(Math.min(max, Math.max(min, scaled)) * 100) / 100
}

export interface PetPersist {
  petId: string
  names: Record<string, string>
  skins: Record<string, string>
  affinity: AffinityState
  treats: TreatLedger
  display: PetDisplayConfig
  gameplay: Record<string, PetGameplayState>
}

export const PET_NAME_MAX_LENGTH = 20

export function emptyPersist(): PetPersist {
  return {
    petId: DEFAULT_PET_ID,
    names: {},
    skins: {},
    affinity: emptyAffinity(),
    treats: emptyTreatLedger(),
    display: { ...defaultDisplayConfig },
    gameplay: {},
  }
}

export function petHomeDir(): string {
  return dshHome()
}

function finiteNum(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

type PetPersistDocument = Partial<PetPersist> & { name?: unknown }

function loadPetNames(parsed: PetPersistDocument): Record<string, string> {
  const names: Record<string, string> = {}
  if (Array.isArray(parsed.names) || typeof parsed.names !== 'object' || parsed.names === null) return names
  for (const [id, value] of Object.entries(parsed.names as Record<string, unknown>)) {
    if (id === '' || typeof value !== 'string') continue
    const name = value.trim().slice(0, PET_NAME_MAX_LENGTH).trim()
    if (name === '') continue
    names[id] = name
  }
  return names
}

function loadPetSkins(parsed: PetPersistDocument): Record<string, string> {
  const skins: Record<string, string> = {}
  if (Array.isArray(parsed.skins) || typeof parsed.skins !== 'object' || parsed.skins === null) return skins
  for (const [id, value] of Object.entries(parsed.skins as Record<string, unknown>)) {
    if (id === '' || typeof value !== 'string') continue
    const skin = value.trim()
    if (skin === '') continue
    skins[id] = skin
  }
  return skins
}

function clamp(value: number, max: number): number {
  return Math.min(max, Math.max(0, value))
}

const GAMEPLAY_LOAD_STAT_CAP = 1_000_000
const GAMEPLAY_LOAD_CURRENCY_CAP = 9_999_999

function loadGameplay(parsed: PetPersistDocument): Record<string, PetGameplayState> {
  const result: Record<string, PetGameplayState> = {}
  if (Array.isArray(parsed.gameplay) || typeof parsed.gameplay !== 'object' || parsed.gameplay === null) return result
  for (const [petId, raw] of Object.entries(parsed.gameplay as Record<string, unknown>)) {
    if (petId === '' || typeof raw !== 'object' || raw === null) continue
    const record = raw as Partial<PetGameplayState>
    const stats: Record<string, number> = {}
    if (!Array.isArray(record.stats) && typeof record.stats === 'object' && record.stats !== null) {
      for (const [key, value] of Object.entries(record.stats)) {
        if (key === '' || typeof value !== 'number' || !Number.isFinite(value)) continue
        stats[key] = Math.min(GAMEPLAY_LOAD_STAT_CAP, Math.max(0, value))
      }
    }
    const currencies: Record<string, number> = {}
    if (!Array.isArray(record.currencies) && typeof record.currencies === 'object' && record.currencies !== null) {
      for (const [key, value] of Object.entries(record.currencies)) {
        if (key === '' || typeof value !== 'number' || !Number.isFinite(value)) continue
        currencies[key] = Math.min(GAMEPLAY_LOAD_CURRENCY_CAP, Math.max(0, Math.floor(value)))
      }
    }
    const item: PetGameplayState = {
      stats,
      currencies,
      mode: typeof record.mode === 'string' && record.mode.length > 0 && record.mode.length <= 24 ? record.mode : null,
      settledAt: clamp(finiteNum(record.settledAt, 0), Number.MAX_SAFE_INTEGER),
    }
    if (typeof record.incomeCarryMs === 'number' && Number.isFinite(record.incomeCarryMs)) {
      item.incomeCarryMs = Math.max(0, record.incomeCarryMs)
    }
    if (typeof record.restoreCarryMs === 'number' && Number.isFinite(record.restoreCarryMs)) {
      item.restoreCarryMs = Math.max(0, record.restoreCarryMs)
    }
    result[petId] = item
  }
  return result
}

export function loadPetPersist(dir: string = petHomeDir()): PetPersist {
  try {
    const raw = readFileSync(join(dir, 'pet.json'), 'utf8')
    const parsed = JSON.parse(raw) as PetPersistDocument
    const base = emptyPersist()
    const rawAffinity = (parsed.affinity ?? {}) as Partial<AffinityState>
    const affinity: AffinityState = {
      points: clamp(finiteNum(rawAffinity.points, 0), AFFINITY_MAX),
      lastPetAt: clamp(finiteNum(rawAffinity.lastPetAt, 0), Number.MAX_SAFE_INTEGER),
      lastFeedAt: clamp(finiteNum(rawAffinity.lastFeedAt, 0), Number.MAX_SAFE_INTEGER),
      pets: clamp(finiteNum(rawAffinity.pets, 0), Number.MAX_SAFE_INTEGER),
      feeds: clamp(finiteNum(rawAffinity.feeds, 0), Number.MAX_SAFE_INTEGER),
      petRejects: clamp(finiteNum(rawAffinity.petRejects, 0), Number.MAX_SAFE_INTEGER),
      feedRejects: clamp(finiteNum(rawAffinity.feedRejects, 0), Number.MAX_SAFE_INTEGER),
      turns: clamp(finiteNum(rawAffinity.turns, 0), Number.MAX_SAFE_INTEGER),
    }
    const rawTreats = (parsed.treats ?? {}) as Partial<TreatLedger>
    const treats: TreatLedger = {
      treats: clamp(Math.floor(finiteNum(rawTreats.treats, 0)), defaultTreatConfig.maxTreats),
      lastTreatGrantAt: clamp(finiteNum(rawTreats.lastTreatGrantAt, 0), Number.MAX_SAFE_INTEGER),
      turnsAtLastTreatGrant: clamp(finiteNum(rawTreats.turnsAtLastTreatGrant, 0), Number.MAX_SAFE_INTEGER),
    }
    const rawDisplay = (parsed.display ?? {}) as Partial<PetDisplayConfig>
    const display: PetDisplayConfig = {
      visible: typeof rawDisplay.visible === 'boolean' ? rawDisplay.visible : base.display.visible,
      size: Math.round(Math.min(DISPLAY_SIZE_MAX, Math.max(DISPLAY_SIZE_MIN, finiteNum(rawDisplay.size, base.display.size)))),
      right: Math.round(clamp(finiteNum(rawDisplay.right, base.display.right), DISPLAY_INSET_MAX)),
      bottom: Math.round(clamp(finiteNum(rawDisplay.bottom, base.display.bottom), DISPLAY_INSET_MAX)),
      bubbleScale: Math.min(BUBBLE_SCALE_MAX, Math.max(BUBBLE_SCALE_MIN, finiteNum(rawDisplay.bubbleScale, base.display.bubbleScale))),
    }
    const petId = typeof parsed.petId === 'string' && parsed.petId.trim() !== ''
      ? parsed.petId.trim()
      : base.petId
    const names = loadPetNames(parsed)
    const legacyName = typeof parsed.name === 'string' ? parsed.name.trim().slice(0, PET_NAME_MAX_LENGTH).trim() : ''
    if (legacyName !== '' && names[petId] === undefined) {
      names[petId] = legacyName
    }
    return {
      petId,
      names,
      skins: loadPetSkins(parsed),
      affinity,
      treats,
      display,
      gameplay: loadGameplay(parsed),
    }
  } catch {
    return emptyPersist()
  }
}

export function savePetPersist(data: PetPersist, dir: string = petHomeDir()): void {
  mkdirSync(dir, { recursive: true })
  const target = join(dir, 'pet.json')
  const tmp = `${target}.tmp`
  writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8')
  renameSync(tmp, target)
}
