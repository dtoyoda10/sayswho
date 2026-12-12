import type { ClaimKind, RunAssessment, RunEvent, UnprovenReason } from '../types.js';
import { analyzeCommand, type ShapedInvocation } from './command.js';
import { genericFailure, outputLines, PARSERS, type ParseContext, type ParsedResult } from './parsers.js';
import { runnerKinds } from './registry.js';

interface Reading {
  kinds: ClaimKind[];
  result: ParsedResult | null;
  /** Set when the result could not be read as the outcome of the last attempt of a retried command. */
  unreadableRetry?: boolean;
  note?: string;
}

const EARLIER_ATTEMPT_FAILED = 'an earlier attempt in the same command failed; judged by the last attempt';

/**
 * `npm test || npm test`: the command's result is its last attempt's. A failure read from the output of a
 * retried invocation is only kept when the last result block is the failing one; a last block that passed
 * stands, with a note; anything else (blocks that cannot be told apart, tools without a pass line) proves nothing.
 */
function lastAttempt(invocation: ShapedInvocation, reading: Reading): Reading {
  const { result } = reading;
  if (invocation.attempts < 2 || result === null || result.status !== 'failed') return reading;
  const { sequence } = result;
  if (sequence === undefined) return { ...reading, unreadableRetry: true };
  if (sequence.last.status === 'failed') return { ...reading, result: sequence.last };
  if (sequence.blocks > invocation.attempts) return { ...reading, unreadableRetry: true };
  return { ...reading, result: sequence.last, note: EARLIER_ATTEMPT_FAILED };
}

function isWrapper(invocation: ShapedInvocation): boolean {
  return invocation.runner === 'script' || invocation.runner === 'make';
}

/** What the output says about one invocation: usually one reading; several for `npm run check` style wrappers. */
function readOutput(invocation: ShapedInvocation, lines: readonly string[]): Reading[] {
  const context: ParseContext = { filters: invocation.filters, delegated: isWrapper(invocation) };
  if (!isWrapper(invocation)) {
    const parser = PARSERS.find((entry) => entry.runner === invocation.runner);
    return [{ kinds: invocation.kinds, result: parser?.parse(lines, context) ?? null }];
  }
  const recognised = PARSERS.flatMap(({ runner, parse }) => {
    const kinds = runnerKinds(runner);
    if (!invocation.kindsFromOutput && !kinds.some((kind) => invocation.kinds.includes(kind))) return [];
    const result = parse(lines, context);
    return result === null ? [] : [{ kinds: [...kinds], result }];
  });
  if (invocation.kindsFromOutput) {
    return recognised.length > 0 ? recognised : [{ kinds: [], result: null }];
  }
  const result =
    recognised.find((reading) => reading.result.status === 'failed')?.result ??
    recognised.find((reading) => reading.result.status === 'passed')?.result ??
    recognised[0]?.result ??
    genericFailure(lines);
  return [{ kinds: invocation.kinds, result }];
}

/** The exit status the command printed for this invocation: a number, or null when the marker is not in the output. */
function printedStatus(invocation: ShapedInvocation, lines: readonly string[]): number | null {
  const marker = invocation.exitMarker;
  if (marker === null || marker === undefined) return null;
  const printed = lines.map((line) => line.trim()).filter((line) => line !== '');
  if (marker.type === 'words') {
    const line = printed.findLast((text) => text === marker.pass || text === marker.fail);
    return line === undefined ? null : line === marker.pass ? 0 : 1;
  }
  const pattern = new RegExp(marker.line);
  // A bare number is only the status when it is the last thing the command printed.
  const match = marker.bare ? pattern.exec(printed.at(-1) ?? '') : printed.map((text) => pattern.exec(text)).findLast((found) => found !== null);
  return match === null || match === undefined ? null : Number(match[1]);
}

type Decision =
  | { status: 'passed' | 'failed'; basis: 'exit-code'; summary: string | null }
  | { status: 'unknown'; reason: UnprovenReason };

/** Steps 3 to 5 of the decision order: what can be said when no result line was recognised. */
function decideWithoutSummary(
  run: RunEvent,
  invocation: ShapedInvocation,
  lines: readonly string[],
  invocationCount: number,
): Decision {
  const printed = invocation.attempts > 1 ? null : printedStatus(invocation, lines);
  if (printed === 0) return { status: 'passed', basis: 'exit-code', summary: 'exit status 0, printed by the command' };
  if (printed !== null) {
    if (printed >= 126) return { status: 'unknown', reason: 'run-did-not-complete' };
    if (invocation.exitMarker?.sole !== true) return { status: 'unknown', reason: 'ambiguous-exit' };
    return { status: 'failed', basis: 'exit-code', summary: `exit status ${printed}, printed by the command` };
  }
  if (invocation.outputRedirected) return { status: 'unknown', reason: 'output-redirected' };
  if (run.persisted) return { status: 'unknown', reason: 'output-truncated' };
  if (invocation.masks.length > 0) {
    const text = lines.join('\n').trim();
    const hasOutput = text !== '' && text !== '(Bash completed with no output)';
    // `tail -5` that let three lines through cut nothing: the output is whole, it just holds no result line.
    const printed = lines.at(-1) === '' ? lines.length - 1 : lines.length;
    const whole = invocation.lineLimit !== null && printed < invocation.lineLimit;
    const cut = !whole && invocation.filters.some((filter) => filter !== 'other');
    return { status: 'unknown', reason: hasOutput && cut ? 'output-truncated' : 'status-masked' };
  }
  if (!run.exitStatusRecorded || run.benignNonZero) return { status: 'unknown', reason: 'status-masked' };
  if (!run.isError) return { status: 'passed', basis: 'exit-code', summary: null };
  if (run.exitCode === null || run.exitCode >= 126) return { status: 'unknown', reason: 'run-did-not-complete' };
  if (invocationCount > 1) return { status: 'unknown', reason: 'ambiguous-exit' };
  return { status: 'failed', basis: 'exit-code', summary: `exit code ${run.exitCode}` };
}

/** The harness recorded this command as failed, with a status that a tool (not a signal or the shell) returned. */
function exitedNonZero(run: RunEvent): boolean {
  return run.isError && run.exitStatusRecorded && !run.benignNonZero && run.exitCode !== null && run.exitCode < 126;
}

/** One assessment per runner invocation in the command, in command order; empty when the command runs no runner. */
export function assessRun(run: RunEvent): RunAssessment[] {
  const { invocations } = analyzeCommand(run.command);
  if (invocations.length === 0) return [];
  const lines = outputLines(run.output);
  const notes = run.harnessFailureFlag
    ? [
        `harness flag hiddenRunFailure=${run.harnessFailureFlag} (undocumented; inferred to mean a failure the exit status hid)`,
      ]
    : [];
  const assessments: RunAssessment[] = [];
  const read = invocations.map((invocation) => ({
    invocation,
    readings: readOutput(invocation, lines).map((reading) => lastAttempt(invocation, reading)),
  }));
  const failureRead = read.some(({ readings }) => readings.some(({ result }) => result?.status === 'failed'));
  for (const { invocation, readings } of read) {
    // A passing summary does not outweigh a failure the log records and nothing else in the command explains:
    // the tool's own non-zero exit, or a package manager's failure line.
    const printed = printedStatus(invocation, lines);
    const failedAnyway =
      !failureRead &&
      ((invocation.masks.length === 0 && exitedNonZero(run)) ||
        (printed !== null && printed !== 0) || (isWrapper(invocation) && genericFailure(lines) !== null));
    for (const { kinds, result, unreadableRetry, note } of readings) {
      const shared = {
        runner: invocation.runner,
        kinds: [...kinds],
        masks: [...invocation.masks],
        filters: [...invocation.filters],
        notes: note === undefined ? [...notes] : [...notes, note],
      };
      const unknown = (reason: UnprovenReason, summary: string | null = null): RunAssessment => ({
        ...shared,
        status: 'unknown',
        basis: 'none',
        summary,
        counts: null,
        unknownReason: reason,
      });
      if (run.background) {
        assessments.push(unknown('run-in-background'));
      } else if (unreadableRetry) {
        assessments.push(unknown('ambiguous-exit', result?.summary ?? null));
      } else if (result?.status === 'empty') {
        assessments.push({ ...unknown('no-tests-ran', result.summary), counts: result.counts });
      } else if (result?.status === 'passed' && failedAnyway) {
        assessments.push({ ...unknown('ambiguous-exit', result.summary), counts: result.counts });
      } else if (result) {
        const { status, basis, summary, counts } = result;
        assessments.push({ ...shared, status, basis, summary, counts, unknownReason: null });
      } else {
        const decision = decideWithoutSummary(run, invocation, lines, invocations.length);
        assessments.push(
          decision.status === 'unknown'
            ? unknown(decision.reason)
            : { ...shared, ...decision, counts: null, unknownReason: null },
        );
      }
    }
  }
  return assessments;
}
