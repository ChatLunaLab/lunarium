import type { PendingShare, WorldEvent } from './types'

const HOUR_MS = 3_600_000
const SHARE_HALF_LIFE_HOURS = 24
const SHARE_MAX_AGE_MS = 72 * HOUR_MS
const MAX_PENDING_SHARES = 8

/** Salience halved every day, so a fresh trifle does not outrank something that mattered this morning. */
export function shareScore(share: PendingShare, now: number): number {
  const ageHours = Math.max(0, now - share.createdAt) / HOUR_MS
  return share.salience * Math.pow(0.5, ageHours / SHARE_HALF_LIFE_HOURS)
}

/** Untold, unexpired shares worth mentioning now, best first and without repeated wording. */
export function rankShares(shares: readonly PendingShare[], now: number): PendingShare[] {
  const seen = new Set<string>()
  return shares
    .filter((share) => !share.sharedAt && now - share.createdAt < SHARE_MAX_AGE_MS)
    .sort((a, b) => shareScore(b, now) - shareScore(a, now) || b.createdAt - a.createdAt)
    .filter((share) => {
      if (seen.has(share.summary)) return false
      seen.add(share.summary)
      return true
    })
}

/** Adds a share; when full, drops already told entries first, then the least worth telling. */
export function appendPendingShare(list: readonly PendingShare[], incoming: PendingShare): PendingShare[] {
  const next = [incoming, ...list]
  if (next.length <= MAX_PENDING_SHARES) return next
  const now = incoming.createdAt
  const value = (share: PendingShare) => (share.sharedAt ? -1 : shareScore(share, now))
  const kept = new Set([...next].sort((a, b) => value(b) - value(a)).slice(0, MAX_PENDING_SHARES))
  return next.filter((share) => kept.has(share))
}

/** An encounter is one event with two sides; the partner reads their own side of it. */
export function eventSummaryFor(event: WorldEvent, presetId: string): string {
  const partnerSummary = event.meta?.['partnerSummary']
  return event.partnerPresetId === presetId && typeof partnerSummary === 'string' ? partnerSummary : event.summary
}
