import type { OutputFilter, RunCounts, RunnerId, StatusBasis } from '../types.js';

/** `empty`: the tool reported that it ran no tests, which is neither a pass nor a failure. */
export interface ParsedResult {
  status: 'passed' | 'failed' | 'empty';
  basis: StatusBasis;
  summary: string;
  counts: RunCounts | null;
  /** When the output holds several result blocks: how many, and what the last one alone says. */
  sequence?: { blocks: number; last: ParsedResult };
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

function all(lines: readonly string[], pattern: RegExp): RegExpExecArray[] {
  const found: RegExpExecArray[] = [];
  for (const line of lines) {
    const match = pattern.exec(line);
    if (match) found.push(match);
  }
  return found;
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

interface Block {
  line: string;
  passed: number;
  failed: number;
}

/**
 * One command can print several summaries (`npm test --workspaces`, `cd a && pytest; cd ../b && pytest`).
 * A failure in any of them is a failure of the run, whatever the last one says; the counts add up.
 */
function combine(blocks: readonly Block[]): ParsedResult | null {
  const shown =
    blocks.findLast((block) => block.failed > 0) ?? blocks.findLast((block) => block.passed > 0) ?? blocks.at(-1);
  if (shown === undefined) return null;
  const passed = blocks.reduce((sum, block) => sum + block.passed, 0);
  const failed = blocks.reduce((sum, block) => sum + block.failed, 0);
  const result = tests(clean(shown.line), passed, failed);
  const final = blocks.at(-1);
  if (blocks.length > 1 && final !== undefined) {
    result.sequence = { blocks: blocks.length, last: tests(clean(final.line), final.passed, final.failed) };
  }
  return result;
}

function counted(match: RegExpExecArray): Block {
  return { line: match[0], passed: count(match[0], 'passed'), failed: count(match[0], 'failed') };
}

/** For tools that print one verdict line per run: failed when any run's line says so, else the last line. */
function verdictLine(
  lines: readonly string[],
  pattern: RegExp,
  isFailure: (match: RegExpExecArray) => boolean,
): ParsedResult | null {
  const found = all(lines, pattern);
  const failure = found.findLast(isFailure);
  const shown = failure ?? found.at(-1);
  if (shown === undefined) return null;
  const result = plain(failure ? 'failed' : 'passed', shown[0]);
  const final = found.at(-1);
  if (found.length > 1 && final !== undefined) {
    result.sequence = { blocks: found.length, last: plain(isFailure(final) ? 'failed' : 'passed', final[0]) };
  }
  return result;
}

function plain(status: 'passed' | 'failed', summary: string, basis: StatusBasis = 'summary'): ParsedResult {
  return { status, basis, summary: clean(summary), counts: null };
}

function wasCut(filters: readonly OutputFilter[]): boolean {
  return filters.some((filter) => filter === 'tail' || filter === 'head' || filter === 'grep');
}

// The gap and the body never overlap (`\s{2,}` then `\S`), so a long run of padding is read in one pass.
const VITEST_TESTS = /^\s*Tests\s{2,}(?:\S.*)?\(\d+\)$/;
const VITEST_FILES = /^\s*Test Files\s{2,}(?:\S.*)?\(\d+\)$/;

const vitest: OutputParser = (lines) => {
  const blocks = all(lines, VITEST_TESTS).map(counted);
  const result = combine(blocks);
  if (result?.status === 'failed') return result;
  const broken =
    all(lines, VITEST_FILES).findLast((line) => count(line[0], 'failed') > 0) ??
    last(lines, /^\s*Errors\s{2,}\d+ errors?/);
  if (broken) {
    return { status: 'failed', basis: 'summary', summary: clean(blocks.at(-1)?.line ?? broken[0]), counts: result?.counts ?? null };
  }
  if (result) return result;
  const none = last(lines, /^\s*No test files found\b.*/);
  return none ? tests(clean(none[0]), 0, 0) : null;
};

const JEST_TESTS = /^Tests:\s+(?:\S.*)?\b\d+ total$/;
const JEST_SUITES = /^Test Suites:\s+(?:\S.*)?\b\d+ total$/;

const jest: OutputParser = (lines) => {
  const result = combine(all(lines, JEST_TESTS).map(counted));
  if (result?.status === 'failed') return result;
  // A file that cannot be loaded fails its suite, and its tests are missing from the `Tests:` line.
  const broken = all(lines, JEST_SUITES).findLast((line) => count(line[0], 'failed') > 0);
  if (broken) return { status: 'failed', basis: 'summary', summary: clean(broken[0]), counts: result?.counts ?? null };
  if (result) return result;
  const none = last(lines, /^No tests found\b.*/);
  return none ? tests(clean(none[0]), 0, 0) : null;
};

const nodeTest: OutputParser = (lines) => {
  const total = (word: string): { seen: boolean; sum: number } => {
    const found = all(lines, new RegExp(`^(?:ℹ|#) ${word} (\\d+)$`));
    return { seen: found.length > 0, sum: found.reduce((sum, match) => sum + Number(match[1]), 0) };
  };
  const pass = total('pass');
  const fail = total('fail');
  const cancelled = total('cancelled');
  const failed = fail.sum + cancelled.sum;
  const parts = [
    pass.seen && `pass ${pass.sum}`,
    fail.seen && `fail ${fail.sum}`,
    cancelled.sum > 0 && `cancelled ${cancelled.sum}`,
  ];
  const summary = parts.filter((part) => typeof part === 'string').join(', ');
  if (failed > 0) return { status: 'failed', basis: 'summary', summary, counts: { passed: pass.seen ? pass.sum : null, failed } };
  return pass.seen && fail.seen ? tests(summary, pass.sum, 0) : null;
};

/** A line without its `=====` rules and padding, by index: a regex here would rescan a long run of padding. */
function unruled(line: string): string {
  const isPadding = (ch: string | undefined): boolean => ch === '=' || ch === ' ' || ch === '\t';
  let start = 0;
  let end = line.length;
  while (start < end && isPadding(line[start])) start++;
  while (end > start && isPadding(line[end - 1])) end--;
  return line.slice(start, end);
}

const pytest: OutputParser = (lines) => {
  const blocks = lines.flatMap((line): Block[] => {
    const body = /^(\S.*?) in [\d.]+s(?: \([\d:]+\))?$/.exec(unruled(line))?.[1];
    if (body === undefined) return [];
    const isCounted = body.split(', ').every((part) => /^\d+ [a-z]+$/.test(part));
    if (!isCounted && body !== 'no tests ran') return [];
    return [{ line, passed: count(body, 'passed'), failed: count(body, 'failed') + count(body, 'errors?') }];
  });
  return combine(blocks);
};

const unittest: OutputParser = (lines) => {
  const blocks: Block[] = [];
  let lastIsReadable = false;
  lines.forEach((text, i) => {
    const ran = /^Ran (\d+) tests? in [\d.]+s$/.exec(text);
    if (!ran) return;
    const verdict = lines.slice(i + 1).find((line) => line.trim() !== '') ?? '';
    const total = Number(ran[1]);
    const line = `${ran[0]}, ${verdict.trim()}`;
    lastIsReadable = true;
    if (/^FAILED \(/.test(verdict)) {
      const named = [...verdict.matchAll(/(?:failures|errors)=(\d+)/g)].reduce((sum, m) => sum + Number(m[1]), 0);
      const failed = Math.max(named, 1);
      blocks.push({ line, passed: Math.max(0, total - failed), failed });
    } else if (/^OK\b/.test(verdict)) {
      blocks.push({ line, passed: total, failed: 0 });
    } else if (/^NO TESTS RAN\b/.test(verdict)) {
      blocks.push({ line, passed: 0, failed: 0 });
    } else {
      lastIsReadable = false;
    }
  });
  const result = combine(blocks);
  // A last run whose verdict line is missing (cut off) says nothing, unless an earlier run already failed.
  return result?.status === 'failed' || lastIsReadable ? result : null;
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
  const passes = all(lines, /^\s*(\d+) pass$/);
  const fails = all(lines, /^\s*(\d+) fail$/);
  const passed = passes.reduce((sum, match) => sum + Number(match[1]), 0);
  const failed = fails.reduce((sum, match) => sum + Number(match[1]), 0);
  if (fails.length === 0 || (passes.length === 0 && failed === 0)) return null;
  return tests(passes.length > 0 ? `${passed} pass, ${failed} fail` : `${failed} fail`, passed, failed);
};

const tsc: OutputParser = (lines) => {
  const error = first(lines, /error TS\d+: .*$/);
  if (!error) return null;
  const found = last(lines, /^Found \d+ errors?.*$/);
  return plain('failed', (found ?? error)[0], 'failure-marker');
};

const mypy: OutputParser = (lines) =>
  verdictLine(
    lines,
    /^(Success: no issues found in \d+ source files?|Found \d+ errors? in \d+ files? \(checked \d+ source files?\))$/,
    (line) => !line[0].startsWith('Success'),
  );

const pyright: OutputParser = (lines) =>
  verdictLine(lines, /^(\d+) errors?, \d+ warnings?, \d+ informations? ?$/, (line) => line[1] !== '0');

const eslint: OutputParser = (lines) =>
  verdictLine(lines, /^✖ \d+ problems? \((\d+) errors?, \d+ warnings?\)$/, (line) => line[1] !== '0');

// `ruff check --fix` reports what it found and what is left: `Found 2 errors (2 fixed, 0 remaining).` is a clean run.
const ruff: OutputParser = (lines) =>
  verdictLine(
    lines,
    /^(?:All checks passed!|Found \d+ errors?(?: \(\d+ fixed, (\d+) remaining\))?\.?)$/,
    (line) => line[0].startsWith('Found') && line[1] !== '0',
  );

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
