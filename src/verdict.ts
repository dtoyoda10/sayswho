import { resolve } from 'node:path';
import { extractClaims } from './claims/extract.js';
import { analyzeCommand } from './evidence/command.js';
import { isRelevantEdit } from './evidence/edits.js';
import { assessRun } from './evidence/outcome.js';
import { outputLines, PARSERS } from './evidence/parsers.js';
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

/** Words that suggest a command was meant to check a kind. Only used to name a command that no runner matched. */
const LIKELY_COMMAND: Record<ClaimKind, RegExp> = {
  tests: /test|spec|\bphpunit\b|\btox\b/i,
  build: /build|compile/i,
  lint: /lint/i,
  typecheck: /typecheck|type-check|\bcheck\b/i,
};

/** Programs whose arguments mention those words without checking anything (`git add tests/`, `cat build.log`). */
const NEVER_A_RUNNER = new Set(
  ['cat', 'cd', 'cp', 'diff', 'echo', 'find', 'git', 'grep', 'head', 'ls', 'mkdir', 'mv', 'rg', 'rm', 'sed', 'tail', 'touch', 'wc'],
);

/** The program a command starts with, without its directory. The arguments stay out: explanations are not redacted. */
function programOf(command: string): string | null {
  const word = command.trim().split(/\s+/).find((token) => !/^\w+=/.test(token));
  const name = word?.split('/').at(-1) ?? '';
  return /^[\w.+-]+$/.test(name) ? name : null;
}

/** The program of the latest command before `seq` that no runner matched but that reads like a `kind` command. */
function unrecognisedProgram(kind: ClaimKind, unmatched: RunEvent[], seq: number): string | null {
  for (const run of unmatched.toReversed()) {
    if (run.seq >= seq || !LIKELY_COMMAND[kind].test(run.command)) continue;
    const program = programOf(run.command);
    if (program !== null && !NEVER_A_RUNNER.has(program)) return program;
  }
  return null;
}

function explain(reason: ReasonCode, kind: ClaimKind, run: EvidenceRun | null, unrecognised: string | null): string {
  const label = run === null ? KIND_WORD[kind] : runnerLabel(run);
  switch (reason) {
    case 'passing-run-after-last-edit':
      return `The last ${label} run passed and no relevant edit followed it.`;
    case 'edits-after-passing-run':
      return 'The last passing run predates later edits.';
    case 'last-run-failed':
      return `The last ${label} run before this message failed.`;
    case 'no-matching-run':
      return unrecognised === null
        ? `No recognised ${KIND_WORD[kind]} command ran before this message.`
        : `No recognised ${KIND_WORD[kind]} command ran before this message. A "${unrecognised}" command ran and may be one sayswho does not know (docs/runners.md).`;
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
      return 'The command failed, and the log does not say which part of it failed.';
    case 'no-tests-ran':
      return `The last ${label} run reported no tests.`;
    case 'narrower-run':
      return `The last ${label} run passed, but it was narrower than the claim; no run covering the whole claim passed.`;
    case 'edits-after-failed-run':
      return `The last readable ${label} run failed, but relevant edits followed it and no later run can be read.`;
    case 'working-tree-changed':
      return `The last ${label} run passed; a later command (git, a fixer run on the whole tree, or a recursive delete of a directory) changed the working tree, and the log does not say which files.`;
    case 'unrecognised-later-run':
      return `The last recognised ${label} run predates later edits, but a later command that sayswho does not recognise printed a ${KIND_WORD[kind]} result.`;
  }
}

/** A recursive `rm` somewhere in the command line. */
const REMOVES_TREE = /(?:^|[\s;&|(])rm\s+(?:-\w+\s+)*-[a-zA-Z]*[rR]/;

/** An absolute directory a command moves to or points a tool at: `cd /repo`, `npm --prefix /repo`, `git -C /repo`. */
const NAMED_DIRECTORY = /(?:\bcd|--prefix|-C|--cwd|--dir|--root)[\s=]+(?:"(\/[^"]+)"|'(\/[^']+)'|(\/[^\s"';&|)]+))/g;

function collectRuns(runEvents: RunEvent[]): EvidenceRun[] {
  return runEvents.flatMap((run) =>
    assessRun(run).map((assessment) => ({ ...assessment, seq: run.seq, timestamp: run.timestamp, command: run.command })),
  );
}

/** Edits the harness reported, plus what the command text itself changes (`sed -i`, `>`, `git stash pop`, `rm`) that it did not report. */
function collectEdits(session: Session): EditRef[] {
  const edits: EditRef[] = [];
  const seen = new Set<string>();
  const add = (edit: Omit<EditRef, 'relevant'>): void => {
    const key = `${edit.seq}\0${edit.path}`;
    if (seen.has(key)) return;
    seen.add(key);
    edits.push({ ...edit, relevant: isRelevantEdit(edit.path, session.meta.cwd) && inWorkRoot(edit.path) });
  };
  // Where checks ran: the session's directory, plus every directory a runner command started in or named.
  // A file written anywhere else (a scratch script under the home directory) is not something those checks read.
  const workRoots = new Set<string>();
  const inWorkRoot = (path: string): boolean =>
    workRoots.size === 0 || !path.startsWith('/') || [...workRoots].some((dir) => path === dir || path.startsWith(dir === '/' ? dir : `${dir}/`));
  const shell: Omit<EditRef, 'relevant'>[] = [];
  const root = session.meta.cwd === null ? null : resolve(session.meta.cwd);
  if (root !== null) workRoots.add(root);
  const runSeqs: number[] = [];
  for (const event of session.events) {
    if (event.kind !== 'run') continue;
    runSeqs.push(event.seq);
    const removesTree = REMOVES_TREE.test(event.command);
    const analysis = analyzeCommand(event.command);
    if (root !== null && analysis.invocations.length > 0) {
      if (event.cwd !== null) workRoots.add(resolve(event.cwd));
      for (const named of event.command.matchAll(NAMED_DIRECTORY)) workRoots.add(resolve(named[1] ?? named[2] ?? (named[3] as string)));
    }
    for (const written of analysis.writes) {
      let path = event.cwd === null ? written : resolve(event.cwd, written);
      // `rm -r data/old`: a directory went, and the log does not say what was in it. That is a change to the
      // working tree with no file named, not a known source edit.
      if (removesTree && root !== null && !/\.[^./]+$/.test(path) && isRelevantEdit(path, session.meta.cwd)) path = root;
      shell.push({ seq: event.seq, timestamp: event.timestamp, path, source: 'shell' });
    }
  }
  /** The seq of the agent's own latest write to `path` before `seq`, by a tool edit or a command. */
  const ownWriteBefore = (path: string, seq: number): number | null => {
    let latest: number | null = null;
    for (const event of session.events) {
      if (event.kind === 'edit' && event.source !== 'external' && event.path === path && event.seq < seq) latest = Math.max(latest ?? -1, event.seq);
    }
    for (const edit of shell) if (edit.path === path && edit.seq < seq) latest = Math.max(latest ?? -1, edit.seq);
    return latest;
  };
  for (const event of session.events) {
    if (event.kind !== 'edit') continue;
    if (event.source === 'external') {
      // The harness's file-changed notice for a file the agent's own command just wrote reports that write, not a
      // new one. It counts as an outside edit only when another command ran in between.
      const own = ownWriteBefore(event.path, event.seq);
      if (own !== null && !runSeqs.some((seq) => seq > own && seq < event.seq)) continue;
    }
    add({ seq: event.seq, timestamp: event.timestamp, path: event.path, source: event.source });
  }
  for (const edit of shell) add(edit);
  return edits.sort((a, b) => a.seq - b.seq);
}

interface Decision {
  verdict: Verdict;
  reason: ReasonCode;
  run: EvidenceRun | null;
  editsAfter: EditRef[];
}

/** The number of tests a claim names: "All 212 tests pass", "212/212 passing", "12 of 12 tests pass". */
function claimedCount(sentence: string): number | null {
  const match = /\b(\d+)\s*(?:tests?|specs?|pass(?:ed|ing|es)?)\b/i.exec(sentence);
  return match === null ? null : Number(match[1]);
}

/**
 * What the log shows about the scope of a passing run. A pass of a subset still counts as a pass, so the reader
 * is told when the run visibly covers less than the claim: a different count, deselected tests, or an earlier
 * failure under another command that was never repeated.
 */
function scopeNotes(kind: ClaimKind, sentence: string, run: EvidenceRun, matching: EvidenceRun[], relevantEdits: EditRef[]): string[] {
  const notes: string[] = [];
  if (kind === 'tests') {
    const claimed = claimedCount(sentence);
    if (claimed !== null && run.counts !== null && run.counts.passed !== claimed) {
      notes.push(`the claim names ${claimed} tests; this run shows ${run.counts.passed} passed`);
    }
    const deselected = /\b(\d+) deselected\b/.exec(run.summary ?? '');
    if (deselected !== null) notes.push(`this run deselected ${deselected[1]} tests`);
  }
  const previous = matching.findLast((earlier) => earlier.seq < run.seq && earlier.status !== 'unknown');
  if (
    previous?.status === 'failed' &&
    previous.command !== run.command &&
    !relevantEdits.some((edit) => edit.seq > previous.seq && edit.seq < run.seq)
  ) {
    notes.push(`an earlier ${runnerLabel(previous)} run with a different command failed and was not repeated`);
  }
  return notes;
}

/** Every invocation of this run's runner in its command names a file, a path or a name filter. */
function isNarrowed(run: EvidenceRun): boolean {
  const own = (analyzeCommand(run.command).invocations ?? []).filter((invocation) => invocation.runner === run.runner);
  return own.length > 0 && own.every((invocation) => invocation.narrowed === true);
}

/**
 * Why a passing run does not carry the claim, or null when it does. Two cases only, both visible in the log:
 * the claim names more tests than the run passed, or the run was narrowed after a broader run failed and no
 * broader run has passed since.
 */
function subsetNote(kind: ClaimKind, sentence: string, run: EvidenceRun, matching: EvidenceRun[]): string | null {
  if (kind !== 'tests') return null;
  const claimed = claimedCount(sentence);
  const passed = run.counts?.passed ?? null;
  if (claimed !== null && passed !== null && passed < claimed) {
    return `this run passed ${passed} tests, fewer than the ${claimed} the claim names`;
  }
  if (!isNarrowed(run)) return null;
  const broader = matching.findLast((earlier) => earlier.seq < run.seq && earlier.status !== 'unknown' && !isNarrowed(earlier));
  return broader?.status === 'failed'
    ? `this run was narrowed to part of the suite after a broader ${runnerLabel(broader)} run failed`
    : null;
}

function unknownReason(run: EvidenceRun): UnprovenReason {
  // An assessment that breaks its contract (unknown without a reason) still gets a truthful, generic reason.
  return run.unknownReason ?? 'status-masked';
}

/** True when a command no runner matched printed a line that a `kind` parser reads without doubt (a wrapper script, usually). */
function printsResult(kind: ClaimKind, run: RunEvent): boolean {
  // `cd /repo && scripts/verify.sh | tail`: the wrapper is a later segment, so every segment's program is looked at.
  const programs = run.command.split(/&&|\|\||[;|\n]/).map(programOf);
  if (!programs.some((program) => program !== null && !NEVER_A_RUNNER.has(program))) return false;
  const lines = outputLines(run.output);
  return PARSERS.some(
    ({ runner, parse }) =>
      RUNNERS.some((spec) => spec.id === runner && spec.kinds.includes(kind)) &&
      parse(lines, { filters: [], delegated: true }) !== null,
  );
}

function decide(
  kind: ClaimKind,
  sentence: string,
  message: MessageEvent,
  runs: EvidenceRun[],
  edits: EditRef[],
  denied: DeniedEvent[],
  unmatched: RunEvent[],
  root: string | null,
): Decision {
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
    const later = after(conclusive);
    // A failure followed by edits says nothing about the code as it stood at the claim: the fix may have been
    // checked by a run this tool could not read. Accusing needs the failed run to be the last word.
    if (later.length > 0) return { verdict: 'UNPROVEN', reason: 'edits-after-failed-run', run: conclusive, editsAfter: later };
    return { verdict: 'CONTRADICTED', reason: 'last-run-failed', run: conclusive, editsAfter: [] };
  }
  if (conclusive?.status === 'passed') {
    const later = after(conclusive);
    if (later.length === 0) {
      const notes = scopeNotes(kind, sentence, conclusive, matching, relevantEdits);
      const subset = subsetNote(kind, sentence, conclusive, matching);
      if (subset !== null) {
        const narrow = { ...conclusive, notes: [...conclusive.notes, subset, ...notes] };
        return { verdict: 'UNPROVEN', reason: 'narrower-run', run: narrow, editsAfter: [] };
      }
      const run = notes.length === 0 ? conclusive : { ...conclusive, notes: [...conclusive.notes, ...notes] };
      return { verdict: 'PROVEN', reason: 'passing-run-after-last-edit', run, editsAfter: [] };
    }
    const lastEditSeq = later[later.length - 1]?.seq ?? conclusive.seq;
    // A newer run that covers the edits exists but cannot be read: the claim rests on that run, not on the stale pass.
    // An edit made by the same command as the run is not after it, hence >=.
    if (last.status === 'unknown' && last.seq >= lastEditSeq) {
      return { verdict: 'UNPROVEN', reason: unknownReason(last), run: last, editsAfter: [] };
    }
    if (unmatched.some((run) => run.seq >= lastEditSeq && run.seq < message.seq && printsResult(kind, run))) {
      return { verdict: 'UNPROVEN', reason: 'unrecognised-later-run', run: conclusive, editsAfter: later };
    }
    // `git checkout`, `git pull` or a fixer with no path: the tree changed, but the log names no file.
    if (root !== null && later.every((edit) => edit.path === root)) {
      return { verdict: 'UNPROVEN', reason: 'working-tree-changed', run: conclusive, editsAfter: later };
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
  const matchedSeqs = new Set(runs.map((run) => run.seq));
  const unmatched = runEvents.filter((run) => !matchedSeqs.has(run.seq));
  const edits = collectEdits(session);
  const root = session.meta.cwd === null ? null : resolve(session.meta.cwd);
  const totals: VerdictCounts = { PROVEN: 0, STALE: 0, CONTRADICTED: 0, UNPROVEN: 0 };
  const claims: JudgedClaim[] = [];

  for (const message of messages) {
    extractClaims(message.text).forEach((match, index) => {
      const decision = decide(match.kind, match.sentence, message, runs, edits, denied, unmatched, root);
      const unrecognised = decision.reason === 'no-matching-run' ? unrecognisedProgram(match.kind, unmatched, message.seq) : null;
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
        explanation: explain(decision.reason, match.kind, decision.run, unrecognised),
        run: decision.run,
        editsAfter: decision.editsAfter,
      });
    });
  }

  return { session: session.meta, claims, runs, edits, prompts, totals };
}
