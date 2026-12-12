import type {
  EditRef,
  EvidenceRun,
  JudgedClaim,
  OutputDocument,
  ReportCard,
  SessionReport,
  UnprovenReason,
  VerdictCounts,
} from '../types.js';
import { CLAIM_KINDS, UNPROVEN_REASONS } from '../types.js';

// Every object is rebuilt key by key: the output order then depends on this file alone, not on how the
// caller happened to assemble its objects, which is what makes the same input give the same bytes.

function counts(totals: VerdictCounts): VerdictCounts {
  return {
    PROVEN: totals.PROVEN ?? 0,
    STALE: totals.STALE ?? 0,
    CONTRADICTED: totals.CONTRADICTED ?? 0,
    UNPROVEN: totals.UNPROVEN ?? 0,
  };
}

function run(source: EvidenceRun): EvidenceRun {
  return {
    seq: source.seq,
    timestamp: source.timestamp,
    command: source.command,
    runner: source.runner,
    kinds: [...source.kinds],
    status: source.status,
    basis: source.basis,
    summary: source.summary,
    counts: source.counts === null ? null : { passed: source.counts.passed, failed: source.counts.failed },
    unknownReason: source.unknownReason,
    masks: [...source.masks],
    filters: [...source.filters],
    notes: [...source.notes],
  };
}

function edit(source: EditRef): EditRef {
  return { seq: source.seq, timestamp: source.timestamp, path: source.path, source: source.source, relevant: source.relevant };
}

function claim(source: JudgedClaim): JudgedClaim {
  return {
    id: source.id,
    kind: source.kind,
    sentence: source.sentence,
    patternId: source.patternId,
    seq: source.seq,
    timestamp: source.timestamp,
    verdict: source.verdict,
    reason: source.reason,
    explanation: source.explanation,
    run: source.run === null ? null : run(source.run),
    editsAfter: source.editsAfter.map(edit),
  };
}

function report(source: SessionReport): SessionReport {
  const { session } = source;
  return {
    session: {
      id: session.id,
      path: session.path,
      harness: session.harness,
      cwd: session.cwd,
      title: session.title,
      versions: [...session.versions],
      startedAt: session.startedAt,
      endedAt: session.endedAt,
      lineCount: session.lineCount,
      skippedLines: session.skippedLines,
    },
    claims: source.claims.map(claim),
    runs: source.runs.map(run),
    edits: source.edits.map(edit),
    prompts: source.prompts.map((prompt) => ({ seq: prompt.seq, timestamp: prompt.timestamp })),
    totals: counts(source.totals),
  };
}

function card(source: ReportCard): ReportCard {
  return {
    sessionsScanned: source.sessionsScanned,
    sessionsWithClaims: source.sessionsWithClaims,
    unreadable: source.unreadable.map((entry) => ({ path: entry.path, message: entry.message })),
    claims: source.claims,
    totals: counts(source.totals),
    byKind: Object.fromEntries(CLAIM_KINDS.map((kind) => [kind, counts(source.byKind[kind] ?? ({} as VerdictCounts))])) as ReportCard['byKind'],
    unprovenReasons: Object.fromEntries(
      UNPROVEN_REASONS.map((reason) => [reason, source.unprovenReasons[reason] ?? 0]),
    ) as Record<UnprovenReason, number>,
    sessions: source.sessions.map((summary) => ({
      id: summary.id,
      title: summary.title,
      startedAt: summary.startedAt,
      totals: counts(summary.totals),
    })),
  };
}

/** The document as JSON: fixed key order, 2-space indent, trailing newline, no generation timestamp. */
export function renderJson(document: OutputDocument): string {
  const ordered: OutputDocument = {
    tool: document.tool,
    version: document.version,
    schema: document.schema,
    mode: document.mode,
    redacted: document.redacted,
    sessions: document.sessions.map(report),
    card: document.card === null ? null : card(document.card),
  };
  return `${JSON.stringify(ordered, null, 2)}\n`;
}
