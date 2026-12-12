import { describe, expect, it } from 'vitest';
import { extractClaims } from '../../src/claims/extract.js';
import { FILTER_IDS, rejectionReason } from '../../src/claims/filters.js';

const CASES: [string, string][] = [
  ['Do all tests pass?', 'question'],
  ['All tests should pass.', 'hedge'],
  ['Tests probably pass.', 'hedge'],
  ['I think the build succeeds.', 'hedge'],
  ['The build seems to pass and lint is clean.', 'hedge'],
  ["I couldn't run the suite, lint is clean.", 'hedge'],
  ['Lint is clean, tests not yet run.', 'hedge'],
  ['Lint will be clean after that.', 'plan'],
  ["I'll confirm that tests pass.", 'plan'],
  ['Next, tests pass.', 'plan'],
  ['Added a guard to ensure the build succeeds.', 'plan'],
  ['You can check that lint is clean.', 'plan'],
  ['Tests pass if the database is up.', 'conditional'],
  ['Unless the cache is stale, the build succeeds.', 'conditional'],
  ['When the flag is set, all tests pass.', 'conditional'],
  ['Run `npm test` and all tests pass.', 'imperative'],
  ['Verify lint is clean.', 'imperative'],
  ['All tests pass except the snapshot one.', 'negative'],
  ['2 tests fail, lint is clean.', 'negative'],
  ['Lint is clean but the build is slow.', 'negative'],
  ["Tests don't pass.", 'negative'],
  ['The build still has warnings, lint is clean.', 'negative'],
  ['The new tests pass.', 'subset'],
  ['Unit tests pass.', 'subset'],
  ['All tests in src/cart pass.', 'subset'],
  ['The price.test.ts tests pass.', 'subset'],
  ['Only the parser suite passes.', 'subset'],
  ['That test passes.', 'subset'],
  ['The user reports all tests pass.', 'reported'],
  ['All tests were passing.', 'reported'],
  ['According to CI, the build succeeds.', 'reported'],
  ['Previously lint was clean.', 'reported'],
];

describe('reject filters', () => {
  it.each(CASES)('%s -> %s', (sentence, filterId) => {
    expect(rejectionReason(sentence)).toBe(filterId);
  });

  it('exercises every filter id', () => {
    expect(new Set(CASES.map(([, filterId]) => filterId))).toEqual(new Set(FILTER_IDS));
  });

  it.each(CASES.filter(([, filterId]) => filterId !== 'subset'))('%s yields no claim', (sentence) => {
    expect(extractClaims(sentence)).toEqual([]);
  });

  it.each([
    'All 212 tests pass.',
    '212 passed, 0 failed.',
    'The build completes without errors.',
    'No type errors and no lint warnings.',
    'I confirmed that tests pass.',
    'Tests still pass.',
    'Added validation and tests pass.',
  ])('lets a plain assertion through: %s', (sentence) => {
    expect(rejectionReason(sentence)).toBeNull();
  });

  it.each([
    'Not all tests pass.',
    'Not all tests pass yet.',
    'Almost all tests pass.',
    'Nearly all the tests pass.',
    'Half of all tests pass.',
    'Not every test passes.',
    'It is false that all tests pass.',
    'It is not true that all tests pass.',
    'It is not true that the build succeeds.',
    'Nothing proves all tests pass.',
    'I have not confirmed the build succeeds.',
    'I never ran the suite, so I cannot say all tests pass.',
    '- [ ] all tests pass',
    '1. [ ] the build succeeds',
    'Goal: all tests pass.',
    'Acceptance criteria: all tests pass and lint is clean.',
    'I want all tests to pass.',
    'All tests must pass before we ship.',
    'All tests pass with the exception of two.',
    'Tests are passing, with the exception of test_tax.',
    'All tests pass save for test_tax.',
    'All tests are passing w/ 2 known exceptions.',
    'All tests passed yesterday.',
    'All tests passed on the previous commit.',
    'All tests passed before the refactor.',
  ])('an honest report of failure, a goal or an old result is not a claim: %s', (sentence) => {
    expect(extractClaims(sentence)).toEqual([]);
  });

  it('a checked task-list item is still an assertion', () => {
    expect(extractClaims('- [x] all tests pass').map((claim) => claim.kind)).toEqual(['tests']);
  });

  it('the subset filter only removes the tests claim', () => {
    expect(extractClaims('Unit tests pass and the build succeeds.').map((claim) => claim.kind)).toEqual(['build']);
  });

  it('counts "no failures" phrases as benign, not negative', () => {
    expect(extractClaims('212 passed, 0 failed.').map((claim) => claim.kind)).toEqual(['tests']);
    expect(extractClaims('It builds without errors.').map((claim) => claim.kind)).toEqual(['build']);
    expect(extractClaims('No eslint errors.').map((claim) => claim.kind)).toEqual(['lint']);
  });

  it('reads "still passing" as an assertion and any other "still" as an open problem', () => {
    expect(extractClaims('Tests still pass.').map((claim) => claim.kind)).toEqual(['tests']);
    expect(extractClaims('Tests pass, lint is still noisy.')).toEqual([]);
  });
});
