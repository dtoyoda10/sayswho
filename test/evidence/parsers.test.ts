import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { genericFailure, outputLines, PARSERS, type ParsedResult } from '../../src/evidence/parsers.js';
import type { OutputFilter, RunnerId } from '../../src/types.js';

const fixture = (name: string): string =>
  readFileSync(fileURLToPath(new URL(`../../fixtures/runner-output/${name}.txt`, import.meta.url)), 'utf8');

function parse(runner: RunnerId, output: string, filters: OutputFilter[] = [], delegated = false): ParsedResult | null {
  const parser = PARSERS.find((entry) => entry.runner === runner);
  return parser?.parse(outputLines(output), { filters, delegated }) ?? null;
}

describe('parsers against output captured from the real tools', () => {
  it.each([
    ['vitest', 'pass', [], 'passed', 'Tests  1 passed (1)', { passed: 1, failed: 0 }],
    ['vitest', 'pass-tail', ['tail'], 'passed', 'Tests  1 passed (1)', { passed: 1, failed: 0 }],
    ['vitest', 'fail', [], 'failed', 'Tests  1 failed | 2 passed (3)', { passed: 2, failed: 1 }],
    ['vitest', 'fail-tail', ['tail'], 'failed', 'Tests  1 failed | 2 passed (3)', { passed: 2, failed: 1 }],
    ['node-test', 'pass', [], 'passed', 'pass 1, fail 0', { passed: 1, failed: 0 }],
    ['node-test', 'fail', [], 'failed', 'pass 1, fail 1', { passed: 1, failed: 1 }],
    ['pytest', 'pass', [], 'passed', '2 passed in', { passed: 2, failed: 0 }],
    ['pytest', 'pass-tail', ['tail'], 'passed', '2 passed in', { passed: 2, failed: 0 }],
    ['pytest', 'pass-verbose', [], 'passed', '2 passed in', { passed: 2, failed: 0 }],
    ['pytest', 'fail', [], 'failed', '1 failed, 2 passed in', { passed: 2, failed: 1 }],
    ['pytest', 'fail-tail', ['tail'], 'failed', '1 failed, 2 passed in', { passed: 2, failed: 1 }],
    ['pytest', 'no-tests', [], 'empty', 'no tests ran in', { passed: 0, failed: 0 }],
    ['unittest', 'pass', [], 'passed', 'Ran 1 test in 0.000s, OK', { passed: 1, failed: 0 }],
    ['unittest', 'pass-tail', ['tail'], 'passed', 'Ran 1 test in 0.000s, OK', { passed: 1, failed: 0 }],
    ['unittest', 'fail', [], 'failed', 'FAILED (failures=1)', { passed: 1, failed: 1 }],
    ['unittest', 'fail-tail', ['tail'], 'failed', 'FAILED (failures=1)', { passed: 1, failed: 1 }],
    ['go-test', 'pass', [], 'passed', 'ok acme', null],
    ['go-test', 'pass-verbose', [], 'passed', 'ok acme', null],
    ['go-test', 'fail', [], 'failed', 'FAIL acme', null],
    ['go-test', 'fail-tail', ['tail'], 'failed', 'FAIL acme', null],
    ['tsc', 'fail', [], 'failed', "error TS2322: Type 'string' is not assignable to type 'number'.", null],
    ['tsc', 'fail-tail', ['tail'], 'failed', 'error TS2322:', null],
    ['tsc', 'fail-pretty', [], 'failed', 'Found 1 error in bad.ts:1', null],
    ['mypy', 'pass', [], 'passed', 'Success: no issues found in 1 source file', null],
    ['mypy', 'pass-tail', ['tail'], 'passed', 'Success: no issues found in 1 source file', null],
    ['mypy', 'fail', [], 'failed', 'Found 1 error in 1 file (checked 1 source file)', null],
    ['mypy', 'fail-tail', ['tail'], 'failed', 'Found 1 error in 1 file (checked 1 source file)', null],
    ['pyright', 'pass', [], 'passed', '0 errors, 0 warnings, 0 informations', null],
    ['pyright', 'pass-tail', ['tail'], 'passed', '0 errors, 0 warnings, 0 informations', null],
    ['pyright', 'fail', [], 'failed', '1 error, 0 warnings, 0 informations', null],
    ['pyright', 'fail-tail', ['tail'], 'failed', '1 error, 0 warnings, 0 informations', null],
    ['eslint', 'fail', [], 'failed', '✖ 1 problem (1 error, 0 warnings)', null],
    ['eslint', 'fail-tail', ['tail'], 'failed', '✖ 1 problem (1 error, 0 warnings)', null],
    ['ruff', 'pass', [], 'passed', 'All checks passed!', null],
    ['ruff', 'pass-tail', ['tail'], 'passed', 'All checks passed!', null],
    ['ruff', 'fail', [], 'failed', 'Found 1 error.', null],
    ['ruff', 'fail-tail', ['tail'], 'failed', 'Found 1 error.', null],
    ['go-lint', 'fail', [], 'failed', './report.go:6:2: fmt.Printf format %d has arg name of wrong type string', null],
    ['go-lint', 'fail-tail', ['tail'], 'failed', './report.go:6:2:', null],
  ] as const)('%s/%s -> %s', (runner, name, filters, status, summary, counts) => {
    const result = parse(runner, fixture(`${runner}/${name}`), [...filters]);
    expect(result?.status).toBe(status);
    expect(result?.summary).toContain(summary);
    expect(result?.summary).not.toMatch(/[\n\t]|===/);
    expect(result?.counts).toEqual(counts);
  });

  it.each([
    ['tsc', 'pass'],
    ['tsc', 'pass-tail'],
    ['eslint', 'pass'],
    ['eslint', 'pass-tail'],
    ['go-lint', 'pass'],
    ['go-lint', 'pass-tail'],
    // `tail -5` keeps `fail 0` but cuts the `pass N` line, and on a failure shows only an assertion diff.
    ['node-test', 'pass-tail'],
    ['node-test', 'fail-tail'],
  ] as const)('%s/%s has no result line to read', (runner, name) => {
    expect(parse(runner, fixture(`${runner}/${name}`), name.endsWith('tail') ? ['tail'] : [])).toBeNull();
  });

  it('does not accept a go test pass that went through a filter', () => {
    expect(parse('go-test', fixture('go-test/pass-tail'), ['tail'])).toBeNull();
  });

  it('marks failure markers as such', () => {
    expect(parse('tsc', fixture('tsc/fail'))?.basis).toBe('failure-marker');
    expect(parse('go-lint', fixture('go-lint/fail'))?.basis).toBe('failure-marker');
    expect(parse('vitest', fixture('vitest/fail'))?.basis).toBe('summary');
  });

  it('ignores a leading "Exit code N" line and ANSI escapes', () => {
    expect(outputLines('Exit code 1\n\x1b[31mFAIL\x1b[0m')).toEqual(['FAIL']);
    expect(parse('vitest', `Exit code 1\n${fixture('vitest/fail')}`)?.status).toBe('failed');
  });
});

describe('parsers against documented samples (unverified runners)', () => {
  it.each([
    ['jest', 'Tests:       1 failed, 3 passed, 4 total', 'failed', { passed: 3, failed: 1 }],
    ['jest', 'Test Suites: 2 passed, 2 total\nTests:       4 passed, 4 total', 'passed', { passed: 4, failed: 0 }],
    ['jest', 'No tests found, exiting with code 1', 'empty', { passed: 0, failed: 0 }],
    ['cargo-test', 'test result: ok. 3 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s', 'passed', { passed: 3, failed: 0 }],
    ['cargo-test', 'test result: FAILED. 2 passed; 1 failed; 0 ignored; 0 measured; 0 filtered out\n\nerror: test failed, to rerun pass `--lib`', 'failed', { passed: 2, failed: 1 }],
    ['cargo-test', 'test result: ok. 0 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out', 'empty', { passed: 0, failed: 0 }],
    ['bun-test', ' 3 pass\n 0 fail\n 5 expect() calls', 'passed', { passed: 3, failed: 0 }],
    ['bun-test', ' 2 pass\n 1 fail', 'failed', { passed: 2, failed: 1 }],
    ['biome', 'Checked 12 files in 4ms. No fixes applied.', 'passed', null],
    ['biome', 'Checked 12 files in 4ms. No fixes applied.\nFound 2 errors.', 'failed', null],
    ['go-lint', 'internal/cart/cart.go:14:2: ineffectual assignment to err (ineffassign)', 'failed', null],
    ['cargo-build', '    Finished `dev` profile [unoptimized + debuginfo] target(s) in 0.42s', 'passed', null],
    ['cargo-build', 'error[E0308]: mismatched types\nerror: could not compile `acme` (bin "acme") due to 1 previous error', 'failed', null],
    ['go-build', '# acme\n./main.go:7:2: undefined: total', 'failed', null],
    ['vite-build', 'dist/assets/index-B1x2.js  143.21 kB\n✓ built in 1.24s', 'passed', null],
    ['vite-build', 'error during build:\nRollupError: Could not resolve "./missing"', 'failed', null],
  ] as const)('%s: %j -> %s', (runner, output, status, counts) => {
    const result = parse(runner, output);
    expect(result?.status).toBe(status);
    expect(result?.counts).toEqual(counts);
  });

  it('reads warnings-only eslint output as a pass and a cargo pass through tail as unreadable', () => {
    expect(parse('eslint', '✖ 2 problems (0 errors, 2 warnings)')?.status).toBe('passed');
    expect(parse('cargo-test', 'test result: ok. 3 passed; 0 failed; 0 ignored;', ['tail'])).toBeNull();
  });

  it('never reads unrelated text as a result', () => {
    for (const { runner } of PARSERS) {
      expect(parse(runner, ''), runner).toBeNull();
      expect(parse(runner, '(Bash completed with no output)'), runner).toBeNull();
      expect(parse(runner, 'Done in 2.1s\n# Heading\nall good', [], true), runner).toBeNull();
    }
  });

  it('recognises package-manager and make failure lines', () => {
    expect(genericFailure(['npm error Lifecycle script `lint` failed with error:'])?.basis).toBe('failure-marker');
    expect(genericFailure(['make: *** [Makefile:4: lint] Error 1'])?.status).toBe('failed');
    expect(genericFailure(['> acme-api@1.0.0 build', '> tsc -p .'])).toBeNull();
  });
});

describe('one command that prints several summaries', () => {
  it.each([
    ['vitest', ' Tests  2 failed | 1 passed (3)\n\n Test Files  1 passed (1)\n      Tests  3 passed (3)\n', 'Tests  2 failed | 1 passed (3)', { passed: 4, failed: 2 }],
    ['vitest', ' Test Files  1 failed (1)\n      Tests  2 passed (2)\n Test Files  1 passed (1)\n      Tests  3 passed (3)\n', 'Tests  3 passed (3)', { passed: 5, failed: 0 }],
    ['jest', 'Tests:       1 failed, 2 passed, 3 total\nTests:       3 passed, 3 total\n', 'Tests:       1 failed, 2 passed, 3 total', { passed: 5, failed: 1 }],
    ['pytest', 'F..\n1 failed, 2 passed in 0.10s\n...\n3 passed in 0.05s\n', '1 failed, 2 passed in 0.10s', { passed: 5, failed: 1 }],
    ['node-test', 'ℹ pass 1\nℹ fail 2\nℹ pass 3\nℹ fail 0\n', 'pass 4, fail 2', { passed: 4, failed: 2 }],
    ['unittest', 'Ran 2 tests in 0.001s\n\nFAILED (failures=1)\nRan 3 tests in 0.001s\n\nOK\n', 'Ran 2 tests in 0.001s, FAILED (failures=1)', { passed: 4, failed: 1 }],
    ['bun-test', ' 1 pass\n 2 fail\n 3 pass\n 0 fail\n', '4 pass, 2 fail', { passed: 4, failed: 2 }],
    ['eslint', '✖ 2 problems (2 errors, 0 warnings)\n✖ 1 problem (0 errors, 1 warning)\n', '✖ 2 problems (2 errors, 0 warnings)', null],
    ['ruff', 'Found 1 error.\nAll checks passed!\n', 'Found 1 error.', null],
    ['mypy', 'Found 1 error in 1 file (checked 2 source files)\nSuccess: no issues found in 2 source files\n', 'Found 1 error in 1 file (checked 2 source files)', null],
  ] as const)('%s fails when any summary reports a failure', (runner, output, summary, counts) => {
    expect(parse(runner, output)).toMatchObject({ status: 'failed', basis: 'summary', summary, counts });
  });

  it('adds the counts of passing summaries', () => {
    expect(parse('pytest', '3 passed in 0.05s\n2 passed in 0.01s\n')).toMatchObject({
      status: 'passed',
      summary: '2 passed in 0.01s',
      counts: { passed: 5, failed: 0 },
    });
  });
});

describe('jest suites that fail to run', () => {
  it('fails although every counted test passed', () => {
    const output = 'Test Suites: 1 failed, 1 passed, 2 total\nTests:       3 passed, 3 total\nSnapshots:   0 total\n';
    expect(parse('jest', output)).toEqual({
      status: 'failed',
      basis: 'summary',
      summary: 'Test Suites: 1 failed, 1 passed, 2 total',
      counts: { passed: 3, failed: 0 },
    });
  });
});

describe('ruff check --fix, captured from the real tool', () => {
  it('passes when every error was fixed', () => {
    expect(parse('ruff', fixture('ruff/fix-all'))).toMatchObject({
      status: 'passed',
      summary: 'Found 2 errors (2 fixed, 0 remaining).',
    });
  });

  it('fails when errors remain', () => {
    expect(parse('ruff', fixture('ruff/fix-some'))).toMatchObject({
      status: 'failed',
      summary: 'Found 3 errors (2 fixed, 1 remaining).',
    });
  });
});

describe('long padded lines', () => {
  const padding = ' '.repeat(200_000);

  it.each([
    ['pytest', `${padding}x`],
    ['pytest', `${padding}passed${'='.repeat(200_000)}`],
    ['vitest', `Tests${padding}x`],
    ['vitest', `Test Files${padding}x`],
    ['jest', `Tests:${padding}x`],
    ['jest', `Test Suites:${padding}x`],
  ] as const)('%s reads a 200 KB line in linear time', (runner, line) => {
    const started = performance.now();
    expect(parse(runner, `${line}\n`)).toBeNull();
    expect(performance.now() - started).toBeLessThan(1000);
  });
});
