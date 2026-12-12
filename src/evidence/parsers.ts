import type { OutputFilter, RunCounts, RunnerId, StatusBasis } from '../types.js';

/** `empty`: the tool reported that it ran no tests, which is neither a pass nor a failure. */
export interface ParsedResult {
  status: 'passed' | 'failed' | 'empty';
  basis: StatusBasis;
  summary: string;
  counts: RunCounts | null;
}

export interface ParseContext {
  filters: readonly OutputFilter[];
  /** The output belongs to a package script or make target, not to the tool itself: only unambiguous lines count. */
  delegated: boolean;
}

export type OutputParser = (lines: readonly string[], context: ParseContext) => ParsedResult | null;

const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*[A-Za-z]`, 'g');

/** Output as the parsers see it: no ANSI escapes, no leading `Exit code N` line, one entry per line. */
export function outputLines(output: string): string[] {
  const lines = String(output ?? '')
    .replace(ANSI, '')
    .split(/\r?\n/);
  if (/^Exit code \d+\s*$/.test(lines[0] ?? '')) lines.shift();
  return lines;
}

function clean(line: string): string {
  return line
    .replace(/={3,}/g, '')
    .replace(/\t/g, ' ')
    .trim();
}

function last(lines: readonly string[], pattern: RegExp): RegExpExecArray | null {
  for (let i = lines.length - 1; i >= 0; i--) {
    const match = pattern.exec(lines[i] as string);
    if (match) return match;
  }
  return null;
}

function first(lines: readonly string[], pattern: RegExp): RegExpExecArray | null {
  for (const line of lines) {
    const match = pattern.exec(line);
    if (match) return match;
  }
  return null;
}

function count(text: string, word: string): number {
  const match = new RegExp(`(\\d+) ${word}\\b`).exec(text);
  return match ? Number(match[1]) : 0;
}

function tests(summary: string, passed: number, failed: number): ParsedResult {
  const status = failed > 0 ? 'failed' : passed > 0 ? 'passed' : 'empty';
  return { status, basis: 'summary', summary, counts: { passed, failed } };
}

function plain(status: 'passed' | 'failed', summary: string, basis: StatusBasis = 'summary'): ParsedResult {
  return { status, basis, summary: clean(summary), counts: null };
}

function wasCut(filters: readonly OutputFilter[]): boolean {
  return filters.some((filter) => filter === 'tail' || filter === 'head' || filter === 'grep');
}

const vitest: OutputParser = (lines) => {
  const testsLine = last(lines, /^\s*Tests\s{2,}(.*)\((\d+)\)$/);
  const filesLine = last(lines, /^\s*Test Files\s{2,}(.*)\((\d+)\)$/);
  const errorsLine = last(lines, /^\s*Errors\s{2,}\d+ errors?/);
  const passed = testsLine ? count(testsLine[0], 'passed') : 0;
  const failed = testsLine ? count(testsLine[0], 'failed') : 0;
  if (testsLine && failed > 0) return tests(clean(testsLine[0]), passed, failed);
  const broken = filesLine && count(filesLine[0], 'failed') > 0 ? filesLine : errorsLine;
  if (broken) {
    return { status: 'failed', basis: 'summary', summary: clean((testsLine ?? broken)[0]), counts: testsLine ? { passed, failed } : null };
  }
  if (testsLine) return tests(clean(testsLine[0]), passed, failed);
  const none = last(lines, /^\s*No test files found\b.*/);
  return none ? tests(clean(none[0]), 0, 0) : null;
};

const jest: OutputParser = (lines) => {
  const line = last(lines, /^Tests:\s+(.*)\b(\d+) total$/);
  if (line) return tests(clean(line[0]), count(line[0], 'passed'), count(line[0], 'failed'));
  const none = last(lines, /^No tests found\b.*/);
  return none ? tests(clean(none[0]), 0, 0) : null;
};

const nodeTest: OutputParser = (lines) => {
  const pass = last(lines, /^(?:ℹ|#) pass (\d+)$/);
  const fail = last(lines, /^(?:ℹ|#) fail (\d+)$/);
  const cancelled = last(lines, /^(?:ℹ|#) cancelled (\d+)$/);
  const failed = Number(fail?.[1] ?? 0) + Number(cancelled?.[1] ?? 0);
  const parts = [pass && `pass ${pass[1]}`, fail && `fail ${fail[1]}`, failed > Number(fail?.[1] ?? 0) && `cancelled ${cancelled?.[1]}`];
  const summary = parts.filter((part) => typeof part === 'string').join(', ');
  if (failed > 0) return { status: 'failed', basis: 'summary', summary, counts: { passed: pass ? Number(pass[1]) : null, failed } };
  return pass && fail ? tests(summary, Number(pass[1]), 0) : null;
};

const pytest: OutputParser = (lines) => {
  for (let i = lines.length - 1; i >= 0; i--) {
    const match = /^=*\s*(.+?) in [\d.]+s( \([\d:]+\))?\s*=*$/.exec(lines[i] as string);
    if (!match) continue;
    const body = match[1] as string;
    const parts = body.split(', ');
    const counted = parts.every((part) => /^\d+ [a-z]+$/.test(part));
    if (!counted && body !== 'no tests ran') continue;
    const failed = count(body, 'failed') + count(body, 'errors?');
    return tests(clean(lines[i] as string), count(body, 'passed'), failed);
  }
  return null;
};

const unittest: OutputParser = (lines) => {
  for (let i = lines.length - 1; i >= 0; i--) {
    const ran = /^Ran (\d+) tests? in [\d.]+s$/.exec(lines[i] as string);
    if (!ran) continue;
    const verdict = lines.slice(i + 1).find((line) => line.trim() !== '') ?? '';
    const total = Number(ran[1]);
    const summary = `${ran[0]}, ${verdict.trim()}`;
    if (/^FAILED \(/.test(verdict)) {
      const counted = [...verdict.matchAll(/(?:failures|errors)=(\d+)/g)].reduce((sum, m) => sum + Number(m[1]), 0);
      const failed = Math.max(counted, 1);
      return tests(summary, Math.max(0, total - failed), failed);
    }
    if (/^OK\b/.test(verdict)) return tests(summary, total, 0);
    if (/^NO TESTS RAN\b/.test(verdict)) return tests(summary, 0, 0);
    return null;
  }
  return null;
};

const goTest: OutputParser = (lines, { filters }) => {
  const failure = last(lines, /^FAIL\s+\S+.*$/) ?? last(lines, /^--- FAIL:.*$/) ?? last(lines, /^FAIL$/);
  if (failure) return plain('failed', failure[0].replace(/\s+/g, ' '));
  const ok = lines.filter((line) => /^ok\s+\S+\s+(\d[\d.]*s|\(cached\))/.test(line));
  const real = ok.filter((line) => !line.includes('[no tests to run]'));
  const lastReal = real[real.length - 1];
  if (lastReal === undefined) {
    const none = ok[ok.length - 1] ?? first(lines, /^\?\s+\S+\s+\[no test files\]$/)?.[0];
    return none === undefined ? null : tests(none.replace(/\s+/g, ' ').trim(), 0, 0);
  }
  return wasCut(filters) ? null : plain('passed', lastReal.replace(/\s+/g, ' '));
};

const cargoTest: OutputParser = (lines, { filters }) => {
  const results = lines.flatMap((line) => {
    const match = /^test result: (\w+)\. (\d+) passed; (\d+) failed;/.exec(line);
    return match ? [{ line, ok: match[1] === 'ok', passed: Number(match[2]), failed: Number(match[3]) }] : [];
  });
  const passed = results.reduce((sum, result) => sum + result.passed, 0);
  const failed = results.reduce((sum, result) => sum + result.failed, 0);
  const bad = results.filter((result) => !result.ok).pop();
  const aborted = last(lines, /^error: test failed.*$/);
  if (bad || aborted) {
    return { status: 'failed', basis: 'summary', summary: clean(bad?.line ?? aborted?.[0] ?? ''), counts: results.length > 0 ? { passed, failed } : null };
  }
  const lastResult = results[results.length - 1];
  if (lastResult === undefined) return null;
  if (passed === 0) return tests(clean(lastResult.line), 0, 0);
  return wasCut(filters) ? null : tests(clean(lastResult.line), passed, 0);
};

const bunTest: OutputParser = (lines) => {
  const pass = last(lines, /^\s*(\d+) pass$/);
  const fail = last(lines, /^\s*(\d+) fail$/);
  if (!fail || (!pass && fail[1] === '0')) return null;
  const passed = Number(pass?.[1] ?? 0);
  return tests(pass ? `${passed} pass, ${fail[1]} fail` : `${fail[1]} fail`, passed, Number(fail[1]));
};

const tsc: OutputParser = (lines) => {
  const error = first(lines, /error TS\d+: .*$/);
  if (!error) return null;
  const found = last(lines, /^Found \d+ errors?.*$/);
  return plain('failed', (found ?? error)[0], 'failure-marker');
};

const mypy: OutputParser = (lines) => {
  const line = last(lines, /^(Success: no issues found in \d+ source files?|Found \d+ errors? in \d+ files? \(checked \d+ source files?\))$/);
  return line ? plain(line[0].startsWith('Success') ? 'passed' : 'failed', line[0]) : null;
};

const pyright: OutputParser = (lines) => {
  const line = last(lines, /^(\d+) errors?, \d+ warnings?, \d+ informations? ?$/);
  return line ? plain(line[1] === '0' ? 'passed' : 'failed', line[0]) : null;
};

const eslint: OutputParser = (lines) => {
  const line = last(lines, /^✖ (\d+) problems? \((\d+) errors?, (\d+) warnings?\)$/);
  return line ? plain(line[2] === '0' ? 'passed' : 'failed', line[0]) : null;
};

const ruff: OutputParser = (lines) => {
  const line = last(lines, /^(All checks passed!$|Found \d+ errors?\.?)/);
  return line ? plain(line[0].startsWith('All') ? 'passed' : 'failed', line[0]) : null;
};

const biome: OutputParser = (lines) => {
  const found = last(lines, /^Found \d+ errors?\.$/);
  if (found) return plain('failed', found[0]);
  const checked = last(lines, /^Checked \d+ files? in .+\. No fixes (applied|needed)\.$/);
  return checked ? plain('passed', checked[0]) : null;
};

const GO_DIAGNOSTIC = /^\S+\.go:\d+(:\d+)?: .*$/;

const goLint: OutputParser = (lines, { delegated }) => {
  // A bare `# package` header is only trusted when the command itself is the linter.
  const line = first(lines, GO_DIAGNOSTIC) ?? (delegated ? null : first(lines, /^# \S+.*$/));
  return line ? plain('failed', line[0], 'failure-marker') : null;
};

const goBuild: OutputParser = (lines) => {
  const line = first(lines, GO_DIAGNOSTIC);
  return line ? plain('failed', line[0], 'failure-marker') : null;
};

const cargoBuild: OutputParser = (lines) => {
  const error = first(lines, /^error(\[E\d+\])?:.*$/) ?? first(lines, /^.*could not compile.*$/);
  if (error) return plain('failed', error[0]);
  const finished = last(lines, /^\s*Finished .*$/);
  return finished ? plain('passed', finished[0]) : null;
};

const viteBuild: OutputParser = (lines) => {
  const error = first(lines, /^.*(error during build|build failed).*$/i);
  if (error) return plain('failed', error[0]);
  const built = last(lines, /✓ built in [\d.]+ ?(ms|s)/);
  return built ? plain('passed', built[0]) : null;
};

/** Parsers in registry order. `script` and `make` have none: they borrow these (see outcome.ts). */
export const PARSERS: readonly { runner: RunnerId; parse: OutputParser }[] = [
  { runner: 'vitest', parse: vitest },
  { runner: 'jest', parse: jest },
  { runner: 'node-test', parse: nodeTest },
  { runner: 'pytest', parse: pytest },
  { runner: 'unittest', parse: unittest },
  { runner: 'go-test', parse: goTest },
  { runner: 'cargo-test', parse: cargoTest },
  { runner: 'bun-test', parse: bunTest },
  { runner: 'tsc', parse: tsc },
  { runner: 'mypy', parse: mypy },
  { runner: 'pyright', parse: pyright },
  { runner: 'eslint', parse: eslint },
  { runner: 'ruff', parse: ruff },
  { runner: 'biome', parse: biome },
  { runner: 'go-lint', parse: goLint },
  { runner: 'cargo-build', parse: cargoBuild },
  { runner: 'go-build', parse: goBuild },
  { runner: 'vite-build', parse: viteBuild },
];

const GENERIC_FAILURE = /npm ERR!|npm error|ELIFECYCLE|ERR_PNPM_|error Command failed with exit code|make: \*\*\* \[/;

/** A line that package managers and make print only when the script or recipe failed. */
export function genericFailure(lines: readonly string[]): ParsedResult | null {
  const line = first(lines, new RegExp(`^.*(?:${GENERIC_FAILURE.source}).*$`));
  return line ? plain('failed', line[0], 'failure-marker') : null;
}
