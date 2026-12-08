
import { BUILTIN_REMARKS, builtinRemark } from './remarks.ts'

export type PetInteraction = 'pet' | 'feed'

export interface AffinityState {
  points: number
  lastPetAt: number
  lastFeedAt: number
  pets: number
  feeds: number
  petRejects: number
  feedRejects: number
  turns: number
}

export const AFFINITY_MAX = 999_999_999

export const AFFINITY_RANKS = [
  { min: 0, name: '幼鲸', emoji: '*' },
  { min: 25, name: '伙伴', emoji: '**' },
  { min: 50, name: '挚友', emoji: '***' },
  { min: 80, name: '深海羁绊', emoji: '****' },
  { min: 200, name: '心有灵犀', emoji: '*****' },
  { min: 500, name: '传说羁绊', emoji: '******' },
  { min: 2_000, name: '神话羁绊', emoji: '*******' },
  { min: 10_000, name: '永恒之契', emoji: '********' },
  { min: 100_000, name: '鲸生共渡', emoji: '*********' },
] as const

export interface AffinityRankName {
  min: number
  name: string
  nameEn?: string
}

export interface AffinityRank {
  min: number
  name: string
  nameEn?: string
  emoji: string
}

export const AFFINITY_RANKS_EN: Readonly<Record<string, string>> = {
  '幼鲸': 'Baby Whale',
  '伙伴': 'Companion',
  '挚友': 'Close Friend',
  '深海羁绊': 'Deep Sea Bond',
  '心有灵犀': 'Kindred Spirit',
  '传说羁绊': 'Legendary Bond',
  '神话羁绊': 'Mythic Bond',
  '永恒之契': 'Eternal Covenant',
  '鲸生共渡': 'Lifelong Companion',
}

export interface AffinityConfig {
  turnReward: number
  petReward: number
  petCooldownMs: number
  feedReward: number
  feedCooldownMs: number
}

export const defaultAffinityConfig: AffinityConfig = {
  turnReward: 1,
  petReward: 1,
  petCooldownMs: 10_000,
  feedReward: 5,
  feedCooldownMs: 30_000,
}

export function emptyAffinity(): AffinityState {
  return {
    points: 0,
    lastPetAt: 0,
    lastFeedAt: 0,
    pets: 0,
    feeds: 0,
    petRejects: 0,
    feedRejects: 0,
    turns: 0,
  }
}

export interface InteractionOutcome {
  affinity: AffinityState
  delta: number
  reaction: string
  accepted: boolean
}

function builtinRankOf(points: number): (typeof AFFINITY_RANKS)[number] {
  let rank: (typeof AFFINITY_RANKS)[number] = AFFINITY_RANKS[0]!
  for (const candidate of AFFINITY_RANKS) {
    if (points >= candidate.min) rank = candidate
  }
  return rank
}

export function rankOf(points: number, ladder?: readonly AffinityRankName[]): AffinityRank {
  const builtin = builtinRankOf(points)
  if (ladder === undefined || ladder.length === 0) return builtin
  let selected = ladder[0]!
  for (const candidate of ladder) {
    if (points >= candidate.min) selected = candidate
  }
  return {
    min: selected.min,
    name: selected.name,
    ...(selected.nameEn === undefined ? {} : { nameEn: selected.nameEn }),
    emoji: builtin.emoji,
  }
}

export interface PetAffinityView {
  points: number
  rank: string
  rankEn?: string
  rankEmoji: string
  pets: number
  feeds: number
  turns: number
  petCooldown: boolean
  feedCooldown: boolean
}

export function affinityViewOf(
  state: AffinityState,
  nowMs: number,
  config: AffinityConfig = defaultAffinityConfig,
  ladder?: readonly AffinityRankName[],
): PetAffinityView {
  const safePoints = clamp(state.points)
  const rank = rankOf(safePoints, ladder)
  return {
    points: safePoints,
    rank: rank.name,
    ...(rank.nameEn === undefined ? {} : { rankEn: rank.nameEn }),
    rankEmoji: rank.emoji,
    pets: state.pets,
    feeds: state.feeds,
    turns: state.turns,
    petCooldown: isOnCooldown(nowMs, state.lastPetAt, config.petCooldownMs),
    feedCooldown: isOnCooldown(nowMs, state.lastFeedAt, config.feedCooldownMs),
  }
}

function isOnCooldown(nowMs: number, lastAt: number, cooldownMs: number): boolean {
  if (lastAt === 0 || !Number.isFinite(nowMs) || !Number.isFinite(lastAt)) return false
  const elapsed = nowMs - lastAt
  return elapsed >= 0 && elapsed < cooldownMs
}

function clamp(points: number): number {
  if (!Number.isFinite(points)) return 0
  return Math.min(AFFINITY_MAX, Math.max(0, points))
}

function countedRemark(kind: 'pet' | 'petCooldown' | 'feed' | 'feedCooldown', count: number): string {
  const pool = BUILTIN_REMARKS[kind]
  return pool[Math.max(0, Math.floor(count)) % pool.length] ?? builtinRemark(kind)
}

export function applyInteraction(
  state: AffinityState,
  kind: PetInteraction,
  nowMs: number,
  config: AffinityConfig = defaultAffinityConfig,
): InteractionOutcome {
  const next = { ...state, points: clamp(state.points) }
  if (kind === 'pet') {
    if (isOnCooldown(nowMs, state.lastPetAt, config.petCooldownMs)) {
      next.petRejects += 1
      return {
        affinity: next,
        delta: 0,
        reaction: countedRemark('petCooldown', state.petRejects),
        accepted: false,
      }
    }
    const basePoints = clamp(state.points)
    next.lastPetAt = nowMs
    next.pets += 1
    next.points = clamp(basePoints + config.petReward)
    return {
      affinity: next,
      delta: next.points - basePoints,
      reaction: countedRemark('pet', state.pets),
      accepted: true,
    }
  }
  if (kind === 'feed') {
    if (isOnCooldown(nowMs, state.lastFeedAt, config.feedCooldownMs)) {
      next.feedRejects += 1
      return {
        affinity: next,
        delta: 0,
        reaction: countedRemark('feedCooldown', state.feedRejects),
        accepted: false,
      }
    }
    const basePoints = clamp(state.points)
    next.lastFeedAt = nowMs
    next.feeds += 1
    next.points = clamp(basePoints + config.feedReward)
    return {
      affinity: next,
      delta: next.points - basePoints,
      reaction: countedRemark('feed', state.feeds),
      accepted: true,
    }
  }
  return { affinity: state, delta: 0, reaction: '', accepted: false }
}

export function applyTurnReward(
  state: AffinityState,
  config: AffinityConfig = defaultAffinityConfig,
): AffinityState {
  const next = { ...state, points: clamp(state.points) }
  next.turns += 1
  next.points = clamp(state.points + config.turnReward)
  return next
}
