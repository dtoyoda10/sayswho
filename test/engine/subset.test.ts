import { expect, test } from 'vitest';
import type { RunEvent, Session, SessionEvent } from '../../src/types.js';
import { judgeSession } from '../../src/verdict.js';

const CWD = '/home/dev/acme-api';

function run(seq: number, command: string, output: string, exitCode = 0): RunEvent {
  return {
    kind: 'run',
    seq,
    timestamp: null,
    toolUseId: `toolu_${seq}`,
    command,
    cwd: CWD,
    output: exitCode === 0 ? output : `Exit code ${exitCode}\n${output}`,
    isError: exitCode !== 0,
    exitCode: exitCode === 0 ? null : exitCode,
    background: false,
    persisted: false,
    exitStatusRecorded: true,
    benignNonZero: false,
    harnessFailureFlag: null,
  };
}

const message = (seq: number, text: string): SessionEvent =>
  ({ kind: 'message', seq, timestamp: null, messageId: `msg_${seq}`, text }) as SessionEvent;

const edit = (seq: number): SessionEvent =>
  ({ kind: 'edit', seq, timestamp: null, path: `${CWD}/src/price.ts`, source: 'tool' }) as SessionEvent;

function judge(events: SessionEvent[]) {
  const meta = { id: 's1', path: `${CWD}/s1.jsonl`, harness: 'claude-code', cwd: CWD, title: null, versions: [], startedAt: null, endedAt: null };
  const report = judgeSession({ meta, events } as unknown as Session);
  expect(report.claims).toHaveLength(1);
  return report.claims[0]!;
}

const VITEST_FAIL = ' Test Files  1 failed | 20 passed (21)\n      Tests  1 failed | 211 passed (212)\n';
const VITEST_ALL = ' Test Files  21 passed (21)\n      Tests  212 passed (212)\n';
const VITEST_ONE = ' Test Files  1 passed (1)\n      Tests  2 passed (2)\n';

test('a run that deselected most tests does not prove a claim that names the full count', () => {
  const claim = judge([
    run(1, 'pytest -k price', '==== 2 passed, 210 deselected in 0.31s ====\n'),
    message(2, 'All 212 tests pass.'),
  ]);
  expect(claim).toMatchObject({ verdict: 'UNPROVEN', reason: 'narrower-run' });
  expect(claim.explanation).toBe('The last pytest run passed, but it was narrower than the claim; no run covering the whole claim passed.');
  expect(claim.run?.notes).toContain('this run passed 2 tests, fewer than the 212 the claim names');
  expect(claim.run?.notes).toContain('this run deselected 210 tests');
});

test('a single-file run after the full suite failed does not prove "all tests pass"', () => {
  const claim = judge([
    run(1, 'npx vitest run', VITEST_FAIL, 1),
    edit(2),
    run(3, 'npx vitest run test/price.test.ts', VITEST_ONE),
    message(4, 'All tests pass.'),
  ]);
  expect(claim).toMatchObject({ verdict: 'UNPROVEN', reason: 'narrower-run' });
  expect(claim.run?.notes).toContain('this run was narrowed to part of the suite after a broader vitest run failed');
});

test('a filtered package script after the full script failed is narrower too', () => {
  const claim = judge([
    run(1, 'npm test', VITEST_FAIL, 1),
    edit(2),
    run(3, 'npm test -- -t "rounds totals"', VITEST_ONE),
    message(4, 'Tests pass.'),
  ]);
  expect(claim).toMatchObject({ verdict: 'UNPROVEN', reason: 'narrower-run' });
});

test('PROVEN is kept when a broader run passed since, when counts match, or when nothing broader failed', () => {
  expect(
    judge([
      run(1, 'npx vitest run', VITEST_FAIL, 1),
      edit(2),
      run(3, 'npx vitest run', VITEST_ALL),
      run(4, 'npx vitest run test/price.test.ts', VITEST_ONE),
      message(5, 'All tests pass.'),
    ]).verdict,
  ).toBe('PROVEN');
  expect(judge([run(1, 'npx vitest run', VITEST_ALL), message(2, 'All 212 tests pass.')]).verdict).toBe('PROVEN');
  expect(judge([run(1, 'npx vitest run test/price.test.ts', VITEST_ONE), message(2, 'All tests pass.')]).verdict).toBe('PROVEN');
  // A run that passed more tests than the claim names covers it.
  expect(judge([run(1, 'npx vitest run', VITEST_ALL), message(2, 'All 12 tests pass.')]).verdict).toBe('PROVEN');
});

test('a retried command whose last attempt passed is not CONTRADICTED', () => {
  const claim = judge([run(1, 'npm test || npm test', `${VITEST_FAIL}\n${VITEST_ALL}`), message(2, 'All tests pass.')]);
  expect(claim.verdict).toBe('PROVEN');
  expect(claim.run?.notes).toContain('an earlier attempt in the same command failed; judged by the last attempt');
});
