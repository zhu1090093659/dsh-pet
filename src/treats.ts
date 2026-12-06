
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

export function settleTreatGrants(
  ledger: TreatLedger,
  turns: number,
  nowMs: number,
  config: TreatConfig = defaultTreatConfig,
): TreatSettlement {
  const turnDelta = Math.max(0, turns - ledger.turnsAtLastTreatGrant)
  const workGrants = Math.floor(turnDelta / config.turnsPerTreat)
  const timeAnchor = ledger.lastTreatGrantAt === 0 ? nowMs : ledger.lastTreatGrantAt
  const timeGrants = Math.floor(Math.max(0, nowMs - timeAnchor) / config.timeTreatMs)
  const gained = workGrants + timeGrants
  if (gained <= 0) {
    if (ledger.lastTreatGrantAt === 0) {
      return { ledger: { ...ledger, lastTreatGrantAt: nowMs }, gained: 0 }
    }
    return { ledger, gained: 0 }
  }
  return {
    ledger: {
      treats: cap(ledger.treats + gained, config.maxTreats),
      lastTreatGrantAt: timeGrants > 0
        ? timeAnchor + timeGrants * config.timeTreatMs
        : timeAnchor,
      turnsAtLastTreatGrant: workGrants > 0
        ? turns - (turnDelta % config.turnsPerTreat)
        : ledger.turnsAtLastTreatGrant,
    },
    gained,
  }
}

export function consumeTreat(
  ledger: TreatLedger,
): { ok: true; ledger: TreatLedger } | { ok: false } {
  if (ledger.treats <= 0) return { ok: false }
  return { ok: true, ledger: { ...ledger, treats: ledger.treats - 1 } }
}
