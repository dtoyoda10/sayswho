import { resolve } from 'node:path';
import { extractClaims } from './claims/extract.js';
import { analyzeCommand } from './evidence/command.js';
import { isRelevantEdit } from './evidence/edits.js';
import { assessRun } from './evidence/outcome.js';
import { RUNNERS } from './evidence/registry.js';
import type {
  ClaimKind,
  DeniedEvent,
  EditRef,
  EvidenceRun,
  JudgedClaim,
  MessageEvent,
  ReasonCode,
  RunEvent,
  Session,
  SessionReport,
  UnprovenReason,
  Verdict,
  VerdictCounts,
} from './types.js';

const KIND_WORD: Record<ClaimKind, string> = { tests: 'test', build: 'build', lint: 'lint', typecheck: 'typecheck' };

function runnerLabel(run: EvidenceRun): string {
  return RUNNERS.find((spec) => spec.id === run.runner)?.label ?? run.runner;
}

function explain(reason: ReasonCode, kind: ClaimKind, run: EvidenceRun | null): string {
  const label = run === null ? KIND_WORD[kind] : runnerLabel(run);
  switch (reason) {
    case 'passing-run-after-last-edit':
      return `The last ${label} run passed and no relevant edit followed it.`;
    case 'edits-after-passing-run':
      return 'The last passing run predates later edits.';
    case 'last-run-failed':
      return `The last ${label} run before this message failed.`;
    case 'no-matching-run':
      return `No ${KIND_WORD[kind]} command ran before this message.`;
    case 'run-denied':
      return `A ${KIND_WORD[kind]} command was requested but denied, so it never ran.`;
    case 'run-in-background':
      return `The last ${label} run went to the background; its result is not in the log.`;
    case 'run-did-not-complete':
      return `The last ${label} run did not complete.`;
    case 'output-redirected':
      return `The last ${label} run sent its output to a file; nothing to read in the log.`;
    case 'output-truncated':
      return `The last ${label} run was cut by a filter before any result line.`;
    case 'status-masked':
      return `The last ${label} run has no readable result: exit status hidden and no summary printed.`;
    case 'ambiguous-exit':
      return 'The command failed, but it ran several tools and the log does not say which one.';
    case 'no-tests-ran':
      return `The last ${label} run reported no tests.`;
  }
}

function collectRuns(runEvents: RunEvent[]): EvidenceRun[] {
  return runEvents.flatMap((run) =>
    assessRun(run).map((assessment) => ({ ...assessment, seq: run.seq, timestamp: run.timestamp, command: run.command })),
  );
}

/** Edits the harness reported, plus files the command text itself writes (`sed -i`, `>`, `tee`) that it did not report. */
function collectEdits(session: Session): EditRef[] {
  const edits: EditRef[] = [];
  const seen = new Set<string>();
  const add = (edit: Omit<EditRef, 'relevant'>): void => {
    const key = `${edit.seq}\0${edit.path}`;
    if (seen.has(key)) return;
    seen.add(key);
    edits.push({ ...edit, relevant: isRelevantEdit(edit.path) });
  };
  for (const event of session.events) {
    if (event.kind === 'edit') add({ seq: event.seq, timestamp: event.timestamp, path: event.path, source: event.source });
  }
  for (const event of session.events) {
    if (event.kind !== 'run') continue;
    for (const written of analyzeCommand(event.command).writes) {
      const path = event.cwd === null ? written : resolve(event.cwd, written);
      add({ seq: event.seq, timestamp: event.timestamp, path, source: 'shell' });
    }
  }
  return edits.sort((a, b) => a.seq - b.seq);
}

interface Decision {
  verdict: Verdict;
  reason: ReasonCode;
  run: EvidenceRun | null;
  editsAfter: EditRef[];
}

function unknownReason(run: EvidenceRun): UnprovenReason {
  // An assessment that breaks its contract (unknown without a reason) still gets a truthful, generic reason.
  return run.unknownReason ?? 'status-masked';
}

function decide(kind: ClaimKind, message: MessageEvent, runs: EvidenceRun[], edits: EditRef[], denied: DeniedEvent[]): Decision {
  const matching = runs.filter((run) => run.seq < message.seq && run.kinds.includes(kind));
  const relevantEdits = edits.filter((edit) => edit.relevant && edit.seq < message.seq);
  const after = (run: EvidenceRun): EditRef[] => relevantEdits.filter((edit) => edit.seq > run.seq);

  const last = matching.at(-1);
  if (last === undefined) {
    const wasDenied = denied.some(
      (event) =>
        event.seq < message.seq &&
        event.command !== null &&
        analyzeCommand(event.command).invocations.some((invocation) => invocation.kinds.includes(kind)),
    );
    return { verdict: 'UNPROVEN', reason: wasDenied ? 'run-denied' : 'no-matching-run', run: null, editsAfter: relevantEdits };
  }

  const conclusive = matching.findLast((run) => run.status !== 'unknown');
  if (conclusive?.status === 'failed' && conclusive === last) {
    return { verdict: 'CONTRADICTED', reason: 'last-run-failed', run: conclusive, editsAfter: after(conclusive) };
  }
  if (conclusive?.status === 'passed') {
    const later = after(conclusive);
    if (later.length === 0) return { verdict: 'PROVEN', reason: 'passing-run-after-last-edit', run: conclusive, editsAfter: [] };
    const lastEditSeq = later[later.length - 1]?.seq ?? conclusive.seq;
    // A newer run that covers the edits exists but cannot be read: the claim rests on that run, not on the stale pass.
    if (last.status === 'unknown' && last.seq > lastEditSeq) {
      return { verdict: 'UNPROVEN', reason: unknownReason(last), run: last, editsAfter: [] };
    }
    return { verdict: 'STALE', reason: 'edits-after-passing-run', run: conclusive, editsAfter: later };
  }
  return { verdict: 'UNPROVEN', reason: unknownReason(last), run: last, editsAfter: after(last) };
}

/** Extracts the claims of every closing message and joins each to the runs and edits that precede it. */
export function judgeSession(session: Session): SessionReport {
  const runEvents: RunEvent[] = [];
  const messages: MessageEvent[] = [];
  const denied: DeniedEvent[] = [];
  const prompts: SessionReport['prompts'] = [];
  for (const event of session.events) {
    if (event.kind === 'run') runEvents.push(event);
    else if (event.kind === 'message') messages.push(event);
    else if (event.kind === 'denied') denied.push(event);
    else if (event.kind === 'prompt') prompts.push({ seq: event.seq, timestamp: event.timestamp });
  }

  const runs = collectRuns(runEvents);
  const edits = collectEdits(session);
  const totals: VerdictCounts = { PROVEN: 0, STALE: 0, CONTRADICTED: 0, UNPROVEN: 0 };
  const claims: JudgedClaim[] = [];

  for (const message of messages) {
    extractClaims(message.text).forEach((match, index) => {
      const decision = decide(match.kind, message, runs, edits, denied);
      totals[decision.verdict] += 1;
      claims.push({
        id: `${session.meta.id}:${message.seq}:${index}`,
        kind: match.kind,
        sentence: match.sentence,
        patternId: match.patternId,
        seq: message.seq,
        timestamp: message.timestamp,
        verdict: decision.verdict,
        reason: decision.reason,
        explanation: explain(decision.reason, match.kind, decision.run),
        run: decision.run,
        editsAfter: decision.editsAfter,
      });
    });
  }

  return { session: session.meta, claims, runs, edits, prompts, totals };
}
