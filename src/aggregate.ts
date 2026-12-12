import { CLAIM_KINDS, UNPROVEN_REASONS } from './types.js';
import type { ClaimKind, ReportCard, SessionReport, UnprovenReason, VerdictCounts } from './types.js';

const zeroCounts = (): VerdictCounts => ({ PROVEN: 0, STALE: 0, CONTRADICTED: 0, UNPROVEN: 0 });

function startTime(startedAt: string | null): number | null {
  if (startedAt === null) return null;
  const time = Date.parse(startedAt);
  return Number.isNaN(time) ? null : time;
}

/** Sort order for session lists: newest start first, sessions without a start time last, then by id. */
export function compareNewestFirst(
  a: { id: string; startedAt: string | null },
  b: { id: string; startedAt: string | null },
): number {
  const [timeA, timeB] = [startTime(a.startedAt), startTime(b.startedAt)];
  if (timeA !== timeB) {
    if (timeA === null) return 1;
    if (timeB === null) return -1;
    return timeB - timeA;
  }
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

const isUnprovenReason = (reason: string): reason is UnprovenReason => (UNPROVEN_REASONS as readonly string[]).includes(reason);

/** Totals across sessions. `unreadable` lists files that failed to parse and are counted as scanned. */
export function aggregate(reports: SessionReport[], unreadable: { path: string; message: string }[] = []): ReportCard {
  const totals = zeroCounts();
  const byKind = Object.fromEntries(CLAIM_KINDS.map((kind) => [kind, zeroCounts()])) as Record<ClaimKind, VerdictCounts>;
  const unprovenReasons = Object.fromEntries(UNPROVEN_REASONS.map((reason) => [reason, 0])) as Record<UnprovenReason, number>;
  const withClaims = reports.filter((report) => report.claims.length > 0);
  let claims = 0;

  for (const report of withClaims) {
    for (const claim of report.claims) {
      claims += 1;
      totals[claim.verdict] += 1;
      byKind[claim.kind][claim.verdict] += 1;
      if (claim.verdict === 'UNPROVEN' && isUnprovenReason(claim.reason)) unprovenReasons[claim.reason] += 1;
    }
  }

  return {
    sessionsScanned: reports.length + unreadable.length,
    sessionsWithClaims: withClaims.length,
    unreadable: [...unreadable],
    claims,
    totals,
    byKind,
    unprovenReasons,
    sessions: withClaims
      .map((report) => ({
        id: report.session.id,
        title: report.session.title,
        startedAt: report.session.startedAt,
        totals: { ...report.totals },
      }))
      .sort(compareNewestFirst),
  };
}
