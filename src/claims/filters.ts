export const FILTER_IDS = [
  'question',
  'hedge',
  'plan',
  'conditional',
  'imperative',
  'negative',
  'subset',
  'reported',
] as const;
export type FilterId = (typeof FILTER_IDS)[number];

function phrases(...alternatives: string[]): RegExp {
  return new RegExp(String.raw`\b(?:${alternatives.join('|')})\b`, 'i');
}

const HEDGE = phrases(
  String.raw`(?:should|would|could|might)(?:n't)?`,
  'may',
  'probably',
  'likely',
  'presumably',
  'hopefully',
  'i think',
  'i believe',
  'i expect',
  'i assume',
  'seems?',
  'appears?',
  'in theory',
  'ought to',
  'expected to',
  'not sure',
  'unsure',
  String.raw`(?:haven't|have not|hasn't|has not|didn't|did not|couldn't|could not|can't|cannot|can not|unable to|never|not) ` +
    String.raw`(?:(?:actually|yet|been able to) )?(?:re-?)?(?:run|ran|verify|verified|test|tested|check|checked|confirm|confirmed|say|tell|know)`,
  String.raw`nothing (?:proves|shows|confirms|guarantees|indicates|suggests)`,
  'not yet',
  'without running',
  'untested',
  'unverified',
  'not verified',
);

const PLAN = phrases(
  'will',
  "won't",
  "i'll",
  "we'll",
  'going to',
  'let me',
  "let's",
  'next',
  'todo',
  'needs? to',
  'needs',
  'plan to',
  // A goal or a requirement, not a result: "I want all tests to pass", "All tests must pass before we ship".
  String.raw`wants?`,
  'must',
  String.raw`(?:have|has) to`,
  String.raw`goals?`,
  'criteria',
  String.raw`requirements?`,
  'about to',
  'once',
  'after that',
  'then i',
  'to make sure',
  'to ensure',
  'to verify',
  'to confirm',
  'to check',
  'so that',
  'in order to',
  'make sure',
  'ensure',
  'please',
  'you can',
  'you should',
  'remember to',
);

const CONDITIONAL = phrases(
  'if',
  'unless',
  'until',
  'as long as',
  'provided',
  'assuming',
  'whether',
  'in case',
  String.raw`when(?:ever)?\b.*\b(?:pass(?:es|ed|ing)?|succeed(?:s|ed)?|green|clean|compiles|builds|works)`,
);

const IMPERATIVE = /^(?:run|verify|check|confirm|try|re-run|rerun|execute|use)\b/i;

/** "0 failed", "no lint errors", "without any warnings": the words of failure used to say there is none. */
const BENIGN_ABSENCE = new RegExp(
  String.raw`\b(?:0|no|zero|without(?: any)?) ` +
    String.raw`(?:(?:test|lint|linting|linter|eslint|ruff|type|type ?check|type-check|typescript|tsc|mypy|pyright|build|compile|compilation|new) )?` +
    String.raw`(?:failures?|failed|failing|errors?|warnings?|issues?|problems?|regressions?)\b`,
  'gi',
);

const NEGATIVE = phrases(
  'fail(?:s|ed|ing|ure|ures)?',
  'broken',
  'breaks',
  'errors?',
  'not pass(?:es|ed|ing)?',
  // The quantifier is denied or weakened before the noun: "Not all tests pass", "Almost all tests pass".
  'not (?:all|every|everything|true)',
  'false that',
  'almost',
  'nearly',
  'hardly',
  'barely',
  'mostly',
  'partly',
  'partially',
  '(?:half|most|some|part|majority) of',
  String.raw`with the exception`,
  String.raw`exceptions?`,
  'save for',
  'excluding',
  'barring',
  'red',
  'flaky',
  'skipped',
  'timed out',
  'crash(?:es|ed)?',
  'except',
  'apart from',
  'aside from',
  'other than',
  'besides',
  'but',
  'however',
  'although',
  'though',
  // "Tests still pass" asserts continuity; any other "still" introduces an open problem.
  String.raw`still(?! (?:pass(?:es|ing)?|green|clean|succeeds|compiles|builds|works)\b)`,
);
const NEGATED_PASS = /n't pass/i;

const REPORTED = phrases(
  'you said',
  'you mentioned',
  'the user',
  'the issue',
  'the ticket',
  'the report',
  'according to',
  'claims?',
  'claimed',
  'said',
  'says',
  'previously',
  'earlier',
  String.raw`before (?:my|the|this|that) \w+`,
  'yesterday',
  'previous',
  String.raw`last (?:night|week|time)`,
  'used to',
  '(?:was|were) (?:passing|green|clean)',
);

const TEST_NOUN = String.raw`(?:tests?|test suite|suite|specs?)\b`;
const SUBSET_QUALIFIER =
  'new|added|these|those|this|relevant|related|affected|targeted|specific|individual|single|remaining|other|' +
  'existing|some|most|many|several|few|unit|integration|e2e|end-to-end|smoke|snapshot|regression';
/** Words that start a new clause, so a qualifier before them does not reach the test noun after them. */
const CLAUSE_WORD = 'and|or|so|now|all|every|full|entire|whole|complete';
const SUBSET = [
  new RegExp(
    String.raw`\b(?:${SUBSET_QUALIFIER})\s+(?:(?!(?:${CLAUSE_WORD})\b)[\w-]+\s+){0,2}${TEST_NOUN}`,
    'i',
  ),
  // "confirmed that tests pass" is a full claim; "that test passes" singles one test out.
  /\bthat test\b(?! suite)/i,
  new RegExp(String.raw`[\w/-]+\.[a-z]{1,4}\s+${TEST_NOUN}`, 'i'),
  /\bonly\b/i,
  /\b(?:tests?|specs?) (?:for|in|of|under|covering|related to|that|which|touching|around) /i,
];

type Scope = 'sentence' | 'tests';
const FILTERS: readonly { id: FilterId; scope: Scope; matches: (sentence: string) => boolean }[] = [
  { id: 'question', scope: 'sentence', matches: (s) => s.endsWith('?') },
  { id: 'hedge', scope: 'sentence', matches: (s) => HEDGE.test(s) },
  { id: 'plan', scope: 'sentence', matches: (s) => PLAN.test(s) },
  { id: 'conditional', scope: 'sentence', matches: (s) => CONDITIONAL.test(s) },
  { id: 'imperative', scope: 'sentence', matches: (s) => IMPERATIVE.test(s) },
  {
    id: 'negative',
    scope: 'sentence',
    matches: (s) => {
      const withoutBenign = s.replace(BENIGN_ABSENCE, ' ');
      return NEGATIVE.test(withoutBenign) || NEGATED_PASS.test(withoutBenign);
    },
  },
  { id: 'subset', scope: 'tests', matches: (s) => SUBSET.some((pattern) => pattern.test(s)) },
  { id: 'reported', scope: 'sentence', matches: (s) => REPORTED.test(s) },
];

/** The first filter, in table order, that rejects the sentence; null when it may carry a claim. */
export function rejectionReason(sentence: string): FilterId | null {
  return FILTERS.find((filter) => filter.matches(sentence))?.id ?? null;
}

/** True when no claim of any kind may be read from the sentence. */
export function rejectsSentence(sentence: string): boolean {
  return FILTERS.some((filter) => filter.scope === 'sentence' && filter.matches(sentence));
}

/** True when the sentence speaks about some of the tests, so it carries no claim about the suite. */
export function rejectsTestsClaim(sentence: string): boolean {
  return FILTERS.some((filter) => filter.scope === 'tests' && filter.matches(sentence));
}
