import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { assessRun } from '../../src/evidence/outcome.js';
import type { RunEvent } from '../../src/types.js';

const fixture = (name: string): string =>
  readFileSync(fileURLToPath(new URL(`../../fixtures/runner-output/${name}.txt`, import.meta.url)), 'utf8');

function run(command: string, overrides: Partial<RunEvent> = {}): RunEvent {
  return {
    kind: 'run',
    seq: 1,
    timestamp: null,
    toolUseId: 'toolu_01',
    command,
    cwd: '/home/dev/acme-api',
    output: '',
    isError: false,
    exitCode: null,
    background: false,
    persisted: false,
    exitStatusRecorded: true,
    benignNonZero: false,
    harnessFailureFlag: null,
    ...overrides,
  };
}

const failing = (exitCode: number, output = ''): Partial<RunEvent> => ({
  isError: true,
  exitCode,
  output: `Exit code ${exitCode}\n${output}`,
});

const only = (event: RunEvent) => {
  const assessments = assessRun(event);
  expect(assessments).toHaveLength(1);
  return assessments[0]!;
};

describe('assessRun decision order', () => {
  it('returns nothing for a command that runs no runner', () => {
    expect(assessRun(run('git status'))).toEqual([]);
    expect(assessRun(run(''))).toEqual([]);
  });

  it('1. background wins over everything, even a readable summary', () => {
    const result = only(run('npx vitest run', { background: true, output: fixture('vitest/pass') }));
    expect(result).toMatchObject({ status: 'unknown', basis: 'none', unknownReason: 'run-in-background', summary: null });
  });

  it('2. a summary decides, whatever the shell status says', () => {
    expect(only(run('npx vitest run 2>&1 | tail -5', { output: fixture('vitest/fail-tail') }))).toMatchObject({
      runner: 'vitest',
      kinds: ['tests'],
      status: 'failed',
      basis: 'summary',
      summary: 'Tests  1 failed | 2 passed (3)',
      counts: { passed: 2, failed: 1 },
      unknownReason: null,
      masks: ['pipe'],
      filters: ['tail'],
    });
    expect(only(run('python3 -m pytest -q 2>&1 | tail -3', { output: '212 passed in 4.31s' }))).toMatchObject({
      runner: 'pytest',
      status: 'passed',
      basis: 'summary',
      summary: '212 passed in 4.31s',
      counts: { passed: 212, failed: 0 },
      masks: ['pipe'],
      filters: ['tail'],
    });
    expect(only(run('pytest > out.txt; cat out.txt', { output: fixture('pytest/pass') })).status).toBe('passed');
  });

  it('2. failure markers carry their own basis', () => {
    const result = only(run('npx tsc --noEmit', failing(2, fixture('tsc/fail'))));
    expect(result).toMatchObject({ status: 'failed', basis: 'failure-marker', kinds: ['typecheck'] });
    expect(result.summary).toMatch(/^error TS2322:/);
  });

  it('2. a tests runner that ran nothing is unknown, not passed', () => {
    expect(only(run('pytest -q lint_ok.py', failing(5, fixture('pytest/no-tests'))))).toMatchObject({
      status: 'unknown',
      unknownReason: 'no-tests-ran',
      counts: { passed: 0, failed: 0 },
    });
    expect(only(run('npx vitest run', failing(1, 'No test files found, exiting with code 1'))).unknownReason).toBe(
      'no-tests-ran',
    );
  });

  it('3. no summary and stdout redirected, or output persisted', () => {
    expect(only(run('npm test > /tmp/out.txt 2>&1')).unknownReason).toBe('output-redirected');
    expect(only(run('npx eslint .', { persisted: true, output: '<persisted-output>\npreview' })).unknownReason).toBe(
      'output-truncated',
    );
  });

  it('4. masked: truncated when a filter left other output, otherwise status-masked', () => {
    const cut = only(run('node --test 2>&1 | tail -5', { output: fixture('node-test/fail-tail') }));
    expect(cut).toMatchObject({ status: 'unknown', unknownReason: 'output-truncated', masks: ['pipe'], filters: ['tail'] });
    expect(only(run('npx tsc --noEmit 2>&1 | tail -5', { output: '(Bash completed with no output)' })).unknownReason).toBe(
      'status-masked',
    );
    expect(only(run('npx eslint . | head -20', { output: fixture('eslint/pass-tail') })).unknownReason).toBe('status-masked');
    expect(only(run('npx eslint . || true', { output: 'something' })).unknownReason).toBe('status-masked');
    expect(only(run('npx eslint . | tee lint.log', { output: 'something' })).unknownReason).toBe('status-masked');
    expect(only(run('go vet ./...; echo done', { output: 'done' })).unknownReason).toBe('status-masked');
  });

  it('5. unmasked: no recorded status, or a status the harness called benign', () => {
    expect(only(run('npx eslint .', { exitStatusRecorded: false })).unknownReason).toBe('status-masked');
    expect(only(run('npx eslint .', { benignNonZero: true })).unknownReason).toBe('status-masked');
  });

  it('5. unmasked error: did not complete, ambiguous, or failed by exit code', () => {
    expect(only(run('npx eslint .', { isError: true, exitCode: null })).unknownReason).toBe('run-did-not-complete');
    expect(only(run('npx eslint .', failing(127, 'eslint: command not found'))).unknownReason).toBe('run-did-not-complete');
    expect(only(run('timeout 5 npx eslint .', failing(137))).unknownReason).toBe('run-did-not-complete');
    const both = assessRun(run('npx eslint . && go vet ./...', failing(1)));
    expect(both.map((a) => [a.runner, a.status, a.unknownReason])).toEqual([
      ['eslint', 'unknown', 'ambiguous-exit'],
      ['go-lint', 'unknown', 'ambiguous-exit'],
    ]);
    expect(only(run('npx eslint .', failing(1)))).toMatchObject({
      status: 'failed',
      basis: 'exit-code',
      summary: 'exit code 1',
      counts: null,
      unknownReason: null,
    });
  });

  it('5. unmasked success passes by exit code for tools that are silent on success', () => {
    for (const [command, name] of [
      ['npx tsc --noEmit', 'tsc/pass'],
      ['npx eslint .', 'eslint/pass'],
      ['go vet ./...', 'go-lint/pass'],
    ] as const) {
      expect(only(run(command, { output: fixture(name) }))).toMatchObject({
        status: 'passed',
        basis: 'exit-code',
        summary: null,
        unknownReason: null,
        masks: [],
      });
    }
  });

  it('6. the harness flag is a note and never changes the status', () => {
    const note = 'harness flag hiddenRunFailure=tests (undocumented; inferred to mean a failure the exit status hid)';
    const masked = only(run('npm test | tail -1', { output: 'x', harnessFailureFlag: 'tests' }));
    expect(masked).toMatchObject({ status: 'unknown', unknownReason: 'output-truncated', notes: [note] });
    const passed = only(run('npx vitest run', { output: fixture('vitest/pass'), harnessFailureFlag: 'tests' }));
    expect(passed).toMatchObject({ status: 'passed', notes: [note] });
    expect(only(run('npx vitest run', { output: fixture('vitest/pass') })).notes).toEqual([]);
  });
});

describe('script and make delegation', () => {
  it('reads the underlying tool through a package script', () => {
    const output = `> acme-api@1.0.0 test\n> vitest run\n${fixture('vitest/fail-tail')}`;
    expect(only(run('npm test 2>&1 | tail -6', { output, harnessFailureFlag: 'tests' }))).toMatchObject({
      runner: 'script',
      kinds: ['tests'],
      status: 'failed',
      basis: 'summary',
      summary: 'Tests  1 failed | 2 passed (3)',
    });
    expect(only(run('make test', { output: fixture('pytest/pass') }))).toMatchObject({
      runner: 'make',
      status: 'passed',
      basis: 'summary',
      counts: { passed: 2, failed: 0 },
    });
  });

  it('a failure from any candidate parser beats a pass', () => {
    const output = `${fixture('vitest/pass')}\n${fixture('pytest/fail')}`;
    expect(only(run('npm test', { output })).status).toBe('failed');
  });

  it('only parsers of the named kind are consulted', () => {
    const result = only(run('npm run lint', { output: fixture('vitest/fail') }));
    expect(result).toMatchObject({ kinds: ['lint'], status: 'passed', basis: 'exit-code' });
  });

  it('falls back to package-manager failure lines, then to the exit rules', () => {
    const marker = only(run('npm run build 2>&1 | tail -3', { output: 'npm error Lifecycle script `build` failed with error:\nnpm error code 2' }));
    expect(marker).toMatchObject({ status: 'failed', basis: 'failure-marker' });
    expect(marker.summary).toContain('npm error');
    const bare = only(run('npm run build', { output: '> acme-api@1.0.0 build\n> tsc -p .' }));
    expect(bare).toMatchObject({ runner: 'script', kinds: ['build'], status: 'passed', basis: 'exit-code', summary: null });
    expect(only(run('make lint', failing(2, 'make: *** [Makefile:4: lint] Error 1'))).basis).toBe('failure-marker');
  });

  it('does not read a comment line in script output as a go vet failure', () => {
    expect(only(run('make lint', { output: '# running linters\nok' }))).toMatchObject({ status: 'passed', basis: 'exit-code' });
  });

  it('umbrella scripts yield one assessment per tool recognised in the output', () => {
    const output = [fixture('eslint/fail'), fixture('vitest/pass'), fixture('mypy/pass')].join('\n');
    const results = assessRun(run('npm run check', failing(1, output)));
    expect(results.map((a) => [a.runner, a.kinds, a.status])).toEqual([
      ['script', ['tests'], 'passed'],
      ['script', ['typecheck'], 'passed'],
      ['script', ['lint'], 'failed'],
    ]);
  });

  it('umbrella scripts with unrecognised output give one kindless assessment by the exit rules', () => {
    expect(assessRun(run('npm run check', { output: 'ok' }))).toMatchObject([
      { runner: 'script', kinds: [], status: 'passed', basis: 'exit-code' },
    ]);
  });
});

describe('real-world shape from the spec', () => {
  it('node --test on a failing suite through tail -5 is unknown, never passed or failed', () => {
    const result = only(run('node --test test/ 2>&1 | tail -5', { output: fixture('node-test/fail-tail') }));
    expect(result.status).toBe('unknown');
    expect(result.unknownReason).toBe('output-truncated');
  });
});

describe('a passing summary against a recorded failure', () => {
  const workspaces =
    '> a@1.0.0 test\n> vitest run\n\n Test Files  1 failed (1)\n      Tests  2 failed | 1 passed (3)\n\n' +
    'npm error Lifecycle script `test` failed with error:\nnpm error code 1\nnpm error workspace a@1.0.0\n\n' +
    '> b@1.0.0 test\n> vitest run\n\n Test Files  1 passed (1)\n      Tests  3 passed (3)\n';

  it('reads the failing workspace, not the last summary', () => {
    expect(only(run('npm test --workspaces', failing(1, workspaces)))).toMatchObject({
      status: 'failed',
      basis: 'summary',
      summary: 'Tests  2 failed | 1 passed (3)',
    });
  });

  it('reads the failing run of two runs joined by ";"', () => {
    const output = 'F..\n1 failed, 2 passed in 0.10s\n...\n3 passed in 0.05s\n';
    for (const assessment of assessRun(run('cd a && pytest -q; cd ../b && pytest -q', { output }))) {
      expect(assessment).toMatchObject({ status: 'failed', summary: '1 failed, 2 passed in 0.10s' });
    }
  });

  it('does not let a passing summary outweigh the tool exiting non-zero', () => {
    expect(only(run('npx jest', failing(1, 'Tests:       3 passed, 3 total\n')))).toMatchObject({
      status: 'unknown',
      unknownReason: 'ambiguous-exit',
      summary: 'Tests:       3 passed, 3 total',
    });
  });

  it('does not let a passing summary outweigh a package manager failure line behind a pipe', () => {
    const output = '      Tests  3 passed (3)\nnpm error code 1\n';
    expect(only(run('npm test 2>&1 | tail -20', { output }))).toMatchObject({
      status: 'unknown',
      unknownReason: 'ambiguous-exit',
    });
  });

  it('keeps a passing summary when another tool in the command explains the failure', () => {
    const output = "      Tests  3 passed (3)\nsrc/a.ts(1,7): error TS2322: Type 'string' is not assignable to type 'number'.\n";
    const [tests, typecheck] = assessRun(run('npx vitest run && npx tsc --noEmit', failing(2, output)));
    expect(tests).toMatchObject({ runner: 'vitest', status: 'passed' });
    expect(typecheck).toMatchObject({ runner: 'tsc', status: 'failed' });
  });
});

describe('a silent run behind tail or head', () => {
  const banner = '\n> app@1.0.0 typecheck\n> tsc --noEmit\n';

  it.each(['npm run typecheck 2>&1 | tail -5', 'npm run typecheck 2>&1 | tail -n 5', 'npm run typecheck 2>&1 | head -20'])(
    '%s that let fewer lines through than its limit was not cut',
    (command) => {
      expect(only(run(command, { output: banner }))).toMatchObject({ status: 'unknown', unknownReason: 'status-masked' });
    },
  );

  it.each([
    ['npm run typecheck 2>&1 | tail -3', banner],
    ['npm run typecheck 2>&1 | tail -5', 'a\nb\nc\nd\ne\n'],
    ['npm run typecheck 2>&1 | grep -v warning | tail -5', banner],
  ])('%s that may have dropped lines is reported as cut', (command, output) => {
    expect(only(run(command, { output }))).toMatchObject({ status: 'unknown', unknownReason: 'output-truncated' });
  });
});

describe('a command that retries the same runner', () => {
  const FAIL = ' Test Files  1 failed (1)\n      Tests  1 failed | 2 passed (3)\n';
  const PASS = ' Test Files  1 passed (1)\n      Tests  3 passed (3)\n';
  const NOTE = 'an earlier attempt in the same command failed; judged by the last attempt';

  it.each(['npx vitest run || npx vitest run', 'npx vitest run; npx vitest run', 'for i in 1 2 3; do npx vitest run && break; done'])(
    'is judged by its last attempt when an earlier one failed: %s',
    (command) => {
      const assessments = assessRun(run(command, { output: `${FAIL}\n${PASS}` }));
      for (const assessment of assessments) {
        expect(assessment).toMatchObject({ status: 'passed', summary: 'Tests  3 passed (3)', counts: { passed: 3, failed: 0 } });
        expect(assessment.notes).toContain(NOTE);
      }
      expect(assessments.length).toBeGreaterThan(0);
    },
  );

  it('stays failed when the last attempt is the failing one', () => {
    const [first] = assessRun(run('npx vitest run || npx vitest run', failing(1, `${PASS}\n${FAIL}`)));
    expect(first).toMatchObject({ status: 'failed', summary: 'Tests  1 failed | 2 passed (3)' });
    expect(first?.notes).not.toContain(NOTE);
  });

  it('proves nothing when there are more result blocks than attempts and one failed', () => {
    const [first] = assessRun(run('npm test || npm test', { output: `${FAIL}\n${PASS}\n${PASS}` }));
    expect(first).toMatchObject({ status: 'unknown', unknownReason: 'ambiguous-exit' });
  });

  it('proves nothing for a tool that prints no pass line (tsc)', () => {
    const output = "src/a.ts(1,1): error TS2322: Type 'string' is not assignable to type 'number'.\nFound 1 error in src/a.ts:1\n";
    const [first] = assessRun(run('npx tsc --noEmit || npx tsc --noEmit', { output }));
    expect(first).toMatchObject({ status: 'unknown', unknownReason: 'ambiguous-exit' });
  });

  it.each([
    'cd packages/a && npx vitest run; cd ../b && npx vitest run',
    'for pkg in a b; do (cd $pkg && npx vitest run); done',
    'npx vitest run test/a.test.ts; npx vitest run test/b.test.ts',
    'npm test --workspaces',
  ])('different suites in one command: a failing one still fails the run: %s', (command) => {
    for (const assessment of assessRun(run(command, { output: `${FAIL}\n${PASS}` }))) {
      expect(assessment).toMatchObject({ status: 'failed', counts: { passed: 5, failed: 1 } });
    }
  });
});

describe('a command that prints the exit status itself', () => {
  it.each([
    ['npx tsc --noEmit; echo $?', '0\n'],
    ['npx tsc --noEmit; echo "exit: $?"', 'exit: 0\n'],
    ['npx eslint . 2>&1 | tail -3; echo "exit=${PIPESTATUS[0]}"', 'exit=0\n'],
    ['npx tsc --noEmit && echo OK || echo FAIL', 'OK\n'],
    ['cd app && npx tsc --noEmit; echo "exit: $?"', 'exit: 0\n'],
  ])('reads a printed 0 as a pass: %s', (command, output) => {
    expect(only(run(command, { output }))).toMatchObject({ status: 'passed', basis: 'exit-code' });
  });

  it.each([
    ['npx eslint .; echo "exit: $?"', 'exit: 1\n'],
    ['npx eslint . && echo OK || echo FAIL', 'FAIL\n'],
  ])('reads a printed non-zero status as a failure: %s', (command, output) => {
    expect(only(run(command, { output }))).toMatchObject({ status: 'failed', basis: 'exit-code' });
  });

  it.each([
    // `$?` after a pipe is the filter's status, not the runner's.
    ['npx eslint . | tail -3; echo "exit: $?"', 'exit: 0\n', 'status-masked'],
    // The status covers `cd` too: a non-zero one does not say the runner failed.
    ['cd app && npx eslint .; echo "exit: $?"', 'exit: 1\n', 'ambiguous-exit'],
    // The marker is not in the output.
    ['npx eslint .; echo "exit: $?"', '', 'status-masked'],
    // Another command sits between the runner and the echo.
    ['npx eslint .; ls; echo $?', '0\n', 'status-masked'],
  ])('does not take a marker that is not the runner own status: %s', (command, output, reason) => {
    expect(only(run(command, { output }))).toMatchObject({ status: 'unknown', unknownReason: reason });
  });

  it('a passing summary with a printed non-zero status is ambiguous, not a pass', () => {
    const output = ' Test Files  1 passed (1)\n      Tests  3 passed (3)\nexit: 1\n';
    expect(only(run('npx vitest run; echo "exit: $?"', { output }))).toMatchObject({ status: 'unknown', unknownReason: 'ambiguous-exit' });
  });
});
