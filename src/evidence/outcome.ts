import type { ClaimKind, RunAssessment, RunEvent, RunnerInvocation, UnprovenReason } from '../types.js';
import { analyzeCommand } from './command.js';
import { genericFailure, outputLines, PARSERS, type ParseContext, type ParsedResult } from './parsers.js';
import { runnerKinds } from './registry.js';

interface Reading {
  kinds: ClaimKind[];
  result: ParsedResult | null;
}

function isWrapper(invocation: RunnerInvocation): boolean {
  return invocation.runner === 'script' || invocation.runner === 'make';
}

/** What the output says about one invocation: usually one reading; several for `npm run check` style wrappers. */
function readOutput(invocation: RunnerInvocation, lines: readonly string[]): Reading[] {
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

type Decision =
  | { status: 'passed' | 'failed'; basis: 'exit-code'; summary: string | null }
  | { status: 'unknown'; reason: UnprovenReason };

/** Steps 3 to 5 of the decision order: what can be said when no result line was recognised. */
function decideWithoutSummary(
  run: RunEvent,
  invocation: RunnerInvocation,
  lines: readonly string[],
  invocationCount: number,
): Decision {
  if (invocation.outputRedirected) return { status: 'unknown', reason: 'output-redirected' };
  if (run.persisted) return { status: 'unknown', reason: 'output-truncated' };
  if (invocation.masks.length > 0) {
    const text = lines.join('\n').trim();
    const hasOutput = text !== '' && text !== '(Bash completed with no output)';
    const cut = invocation.filters.some((filter) => filter !== 'other');
    return { status: 'unknown', reason: hasOutput && cut ? 'output-truncated' : 'status-masked' };
  }
  if (!run.exitStatusRecorded || run.benignNonZero) return { status: 'unknown', reason: 'status-masked' };
  if (!run.isError) return { status: 'passed', basis: 'exit-code', summary: null };
  if (run.exitCode === null || run.exitCode >= 126) return { status: 'unknown', reason: 'run-did-not-complete' };
  if (invocationCount > 1) return { status: 'unknown', reason: 'ambiguous-exit' };
  return { status: 'failed', basis: 'exit-code', summary: `exit code ${run.exitCode}` };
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
  for (const invocation of invocations) {
    for (const { kinds, result } of readOutput(invocation, lines)) {
      const shared = {
        runner: invocation.runner,
        kinds: [...kinds],
        masks: [...invocation.masks],
        filters: [...invocation.filters],
        notes: [...notes],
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
      } else if (result?.status === 'empty') {
        assessments.push({ ...unknown('no-tests-ran', result.summary), counts: result.counts });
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
