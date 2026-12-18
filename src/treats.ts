
export interface TreatConfig {
  turnsPerTreat: number
  timeTreatMs: number
  maxTreats: number
}

export const defaultTreatConfig: TreatConfig = {
  turnsPerTreat: 30,
  timeTreatMs: 300 * 60_000,
  maxTreats: 20,
}

export interface TreatLedger {
  treats: number
  lastTreatGrantAt: number
  turnsAtLastTreatGrant: number
}

export function emptyTreatLedger(): TreatLedger {
  return { treats: 0, lastTreatGrantAt: 0, turnsAtLastTreatGrant: 0 }
}

export interface TreatSettlement {
  ledger: TreatLedger
  gained: number
}

function cap(treats: number, max: number): number {
  return Math.min(max, Math.max(0, treats))
}

export function normalizeTreatConfig(config: Partial<TreatConfig> = {}): TreatConfig {
  const merged = { ...defaultTreatConfig, ...config }
  return {
    turnsPerTreat: Number.isFinite(merged.turnsPerTreat) && merged.turnsPerTreat > 0
      ? merged.turnsPerTreat
      : defaultTreatConfig.turnsPerTreat,
    timeTreatMs: Number.isFinite(merged.timeTreatMs) && merged.timeTreatMs > 0
      ? merged.timeTreatMs
      : defaultTreatConfig.timeTreatMs,
    maxTreats: Number.isFinite(merged.maxTreats) && merged.maxTreats >= 0
      ? Math.floor(merged.maxTreats)
      : defaultTreatConfig.maxTreats,
  }
}

function safeCount(value: number): number {
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0
}

export function settleTreatGrants(
  ledger: TreatLedger,
  turns: number,
  nowMs: number,
  config: TreatConfig = defaultTreatConfig,
): TreatSettlement {
  const effective = normalizeTreatConfig(config)
  const safeTurns = safeCount(turns)
  const safeNow = Number.isFinite(nowMs) ? Math.max(0, nowMs) : 0
  const safeTreats = safeCount(ledger.treats)
  const lastGrantAt = safeCount(ledger.lastTreatGrantAt)
  const turnsAtGrant = safeCount(ledger.turnsAtLastTreatGrant)
  const turnDelta = Math.max(0, safeTurns - turnsAtGrant)
  const workGrants = Math.floor(turnDelta / effective.turnsPerTreat)
  const timeAnchor = lastGrantAt === 0 ? safeNow : lastGrantAt
  const timeGrants = Math.floor(Math.max(0, safeNow - timeAnchor) / effective.timeTreatMs)
  const gained = workGrants + timeGrants
  const cappedTreats = cap(safeTreats, effective.maxTreats)
  if (gained <= 0) {
    if (lastGrantAt === 0) {
      return {
        ledger: {
          treats: cappedTreats,
          lastTreatGrantAt: safeNow,
          turnsAtLastTreatGrant: turnsAtGrant,
        },
        gained: 0,
      }
    }
    if (cappedTreats === ledger.treats && lastGrantAt === ledger.lastTreatGrantAt && turnsAtGrant === ledger.turnsAtLastTreatGrant) {
      return { ledger, gained: 0 }
    }
    return {
      ledger: {
        treats: cappedTreats,
        lastTreatGrantAt: lastGrantAt,
        turnsAtLastTreatGrant: turnsAtGrant,
      },
      gained: 0,
    }
  }
  return {
    ledger: {
      treats: cap(safeTreats + gained, effective.maxTreats),
      lastTreatGrantAt: timeGrants > 0
        ? timeAnchor + timeGrants * effective.timeTreatMs
        : timeAnchor,
      turnsAtLastTreatGrant: workGrants > 0
        ? safeTurns - (turnDelta % effective.turnsPerTreat)
        : turnsAtGrant,
    },
    gained,
  }
}

export function consumeTreat(
  ledger: TreatLedger,
): { ok: true; ledger: TreatLedger } | { ok: false } {
  if (!Number.isFinite(ledger.treats) || ledger.treats < 1) return { ok: false }
  return { ok: true, ledger: { ...ledger, treats: Math.floor(ledger.treats) - 1 } }
}
