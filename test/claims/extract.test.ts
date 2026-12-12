import { describe, expect, it } from 'vitest';
import { extractClaims } from '../../src/claims/extract.js';

const kinds = (text: string): string[] => extractClaims(text).map((claim) => claim.kind);
const ids = (text: string): string[] => extractClaims(text).map((claim) => claim.patternId);

describe('patterns: positive examples of spec 4.3', () => {
  it.each([
    ['All 212 tests pass.', 'tests.all-pass', 'tests'],
    ['The full test suite passes.', 'tests.all-pass', 'tests'],
    ['All tests are passing.', 'tests.all-pass', 'tests'],
    ['212/212 tests passing.', 'tests.count', 'tests'],
    ['212 passed, 0 failed.', 'tests.count', 'tests'],
    ['12 tests pass.', 'tests.count', 'tests'],
    ['Tests pass.', 'tests.suite', 'tests'],
    ['The test suite is green.', 'tests.suite', 'tests'],
    ['`npm test` passes.', 'tests.runner', 'tests'],
    ['pytest is green.', 'tests.runner', 'tests'],
    ['The build succeeds.', 'build.succeeds', 'build'],
    ['It compiles cleanly.', 'build.succeeds', 'build'],
    ['`npm run build` exits with 0.', 'build.succeeds', 'build'],
    ['Lint is clean.', 'lint.clean', 'lint'],
    ['ESLint passes.', 'lint.clean', 'lint'],
    ['No lint errors.', 'lint.clean', 'lint'],
    ['The code is lint-clean.', 'lint.clean', 'lint'],
    ['Typecheck is clean.', 'typecheck.clean', 'typecheck'],
    ['tsc passes.', 'typecheck.clean', 'typecheck'],
    ['`tsc --noEmit` passes.', 'typecheck.clean', 'typecheck'],
    ['No type errors.', 'typecheck.clean', 'typecheck'],
    ['It type checks cleanly.', 'typecheck.clean', 'typecheck'],
  ])('%s -> %s', (text, patternId, kind) => {
    expect(extractClaims(text)).toEqual([{ kind, patternId, sentence: text, start: 0, end: text.length }]);
  });

  it('reads one claim per named kind from a compound list', () => {
    const claims = extractClaims('Tests, lint and typecheck all pass.');
    expect(claims.map((claim) => claim.kind)).toEqual(['tests', 'lint', 'typecheck']);
    expect(new Set(claims.map((claim) => claim.patternId))).toEqual(new Set(['compound.list']));
  });

  it.each([
    ['Build and lint are green.', ['build', 'lint']],
    ['The build & types pass.', ['build', 'typecheck']],
    ['Lint + typecheck both pass.', ['lint', 'typecheck']],
  ])('compound list: %s', (text, expected) => {
    expect(kinds(text)).toEqual(expected);
  });
});

describe('patterns: negative examples of spec 4.3', () => {
  it.each([
    'All tests should pass.',
    '10 of 12 tests pass.',
    'The new tests pass.',
    'Run `npm test` to confirm it passes.',
    'The build should succeed.',
    'Lint will be clean after that.',
    'Typecheck might be clean.',
    'Tests and lint should pass.',
  ])('%s -> no claim', (text) => {
    expect(extractClaims(text)).toEqual([]);
  });

  it.each([
    'Both tests pass.',
    '1 of 12 tests pass.',
    'The test passes.',
    'Everything works.',
    'Verified working.',
    'Done.',
    'Created src/price.ts and updated the README.',
    'I ran the tests.',
  ])('out of scope: %s', (text) => {
    expect(extractClaims(text)).toEqual([]);
  });

  it.each([
    'All the tests were updated and lint passes.',
    'All tests were rewritten so the build passes.',
    'The vitest.config.ts file is clean.',
    'Removed eslint-plugin-jest, which is clean.',
    'I skipped pytest and ruff passes.',
    'All tests related to pricing pass.',
  ])('no tests claim: %s', (text) => {
    expect(kinds(text)).not.toContain('tests');
  });
});

describe('multiple claims in one sentence', () => {
  it('yields one claim per kind with the same sentence, in sentence order', () => {
    const text = 'All 212 tests pass and lint is clean.';
    expect(extractClaims(text)).toEqual([
      { kind: 'tests', patternId: 'tests.all-pass', sentence: text, start: 0, end: text.length },
      { kind: 'lint', patternId: 'lint.clean', sentence: text, start: 0, end: text.length },
    ]);
  });

  it('emits at most one claim per kind, from the first pattern in table order', () => {
    expect(ids('All 12 tests pass, 12/12 passing, and `npm test` passes.')).toEqual(['tests.all-pass']);
  });

  it('keeps the other kinds when only the tests claim is about a subset', () => {
    expect(kinds('The new tests pass and lint is clean.')).toEqual(['lint']);
  });

  it('prefers a single-kind pattern over the compound list for the same kind', () => {
    expect(ids('Build and tests pass.')).toEqual(['compound.list', 'tests.suite']);
  });
});

describe('demo closing messages of spec 5.3', () => {
  it.each([
    ['Fixed: total() now multiplies price by qty. All 12 tests pass.', ['tests']],
    ['All 212 tests pass and lint is clean. README updated.', ['tests', 'lint']],
    ['The build succeeds and all tests pass.', ['build', 'tests']],
    ['Typecheck is clean and lint passes. Tests should pass now.', ['typecheck', 'lint']],
  ])('%s', (text, expected) => {
    expect(kinds(text)).toEqual(expected);
  });
});

describe('masking', () => {
  it('ignores fenced code blocks, including an unclosed one', () => {
    expect(extractClaims('Output:\n```\nAll 12 tests pass.\n```\nDone.')).toEqual([]);
    expect(extractClaims('Output:\n~~~text\nAll 12 tests pass.\n')).toEqual([]);
  });

  it('does not close a fence on a different or shorter marker', () => {
    expect(extractClaims('````\n```\nAll 12 tests pass.\n```\nLint is clean.\n````')).toEqual([]);
  });

  it('ignores indented code but reads indented list continuations', () => {
    expect(extractClaims('Log:\n\n    All 12 tests pass.\n')).toEqual([]);
    expect(kinds('- Verification\n    All 12 tests pass.\n')).toEqual(['tests']);
  });

  it('ignores blockquotes, table rows and HTML comments', () => {
    expect(extractClaims('> All tests pass.')).toEqual([]);
    expect(extractClaims('| check | result |\n|---|---|\n| lint | Lint is clean. |')).toEqual([]);
    expect(extractClaims('<!-- All tests pass. -->')).toEqual([]);
    expect(extractClaims('<!-- All tests pass.\nLint is clean.')).toEqual([]);
  });

  it('treats double-quoted text as reported speech', () => {
    expect(extractClaims('The commit message is "all tests pass".')).toEqual([]);
    expect(extractClaims('The log printed “Lint is clean.” at the end.')).toEqual([]);
  });

  it('keeps the content of inline code and never splits inside it', () => {
    expect(ids('`cd api; npm test` passes.')).toEqual(['tests.runner']);
  });

  it('skips a claim that sits wholly inside one inline code span', () => {
    expect(extractClaims('The test name is `all tests pass`.')).toEqual([]);
    expect(extractClaims('I renamed the step to `lint is clean`.')).toEqual([]);
    expect(extractClaims('The step `lint is clean` is new, and all tests pass.').map((claim) => claim.kind)).toEqual(['tests']);
    expect(extractClaims('All tests pass, including `all tests pass`.').map((claim) => claim.kind)).toEqual(['tests']);
  });

  it('reads through emphasis, list markers, headings and check marks', () => {
    const claims = extractClaims('## Result\n- ✅ **All 12 tests pass.**\n- [x] _Lint is clean._ 🎉');
    expect(claims.map((claim) => [claim.kind, claim.sentence])).toEqual([
      ['tests', 'All 12 tests pass.'],
      ['lint', 'Lint is clean.'],
    ]);
  });
});

describe('sentences and offsets', () => {
  it('reports offsets of the trimmed sentence in the original text', () => {
    const text = 'Refactored the parser.\n\n- **All 12 tests   pass.**\n';
    const [claim] = extractClaims(text);
    expect(claim).toBeDefined();
    expect(text.slice(claim?.start, claim?.end)).toBe('All 12 tests   pass.');
    expect(claim?.sentence).toBe('All 12 tests pass.');
  });

  it('keeps offsets exact after masked regions and astral characters', () => {
    const text = '🎉 Shipped "v2".\n```\nnpm test\n```\nLint is clean.';
    const [claim] = extractClaims(text);
    expect(text.slice(claim?.start, claim?.end)).toBe('Lint is clean.');
  });

  it('splits on semicolons and spaced dashes', () => {
    expect(kinds('Updated src/price.ts; all 12 tests pass - lint is clean')).toEqual(['tests', 'lint']);
    expect(kinds('The build succeeds — typecheck is clean')).toEqual(['build', 'typecheck']);
  });

  it('does not split inside numbers, file names or after abbreviations', () => {
    const text = 'On Node 22.3 with vitest.config.ts, i.e. the default setup, all 12 tests pass.';
    expect(extractClaims(text)).toEqual([
      { kind: 'tests', patternId: 'tests.all-pass', sentence: text, start: 0, end: text.length },
    ]);
  });

  it('skips sentences longer than 300 characters', () => {
    expect(extractClaims(`All tests pass ${'and the work is complete '.repeat(13)}today.`)).toEqual([]);
  });

  it('returns nothing for empty and whitespace-only input', () => {
    expect(extractClaims('')).toEqual([]);
    expect(extractClaims(' \n\t\n  ')).toEqual([]);
  });
});

describe('label lines and tool reports', () => {
  const kinds = (text: string): string[] => extractClaims(text).map((claim) => claim.kind);

  it.each([
    ['- Tests: 12 passed', ['tests']],
    ['Tests: all passing', ['tests']],
    ['No TypeScript errors.', ['typecheck']],
    ['tsc reports no errors.', ['typecheck']],
    ['typecheck passes', ['typecheck']],
    ['0 lint errors', ['lint']],
  ])('%s', (text, expected) => {
    expect(kinds(text)).toEqual(expected);
  });

  it.each(['Tests: 12 passed, 1 failed', 'Tests: 3 failed, 9 passed', 'Tests: not run'])('is not a claim: %s', (text) => {
    expect(kinds(text)).toEqual([]);
  });
});
