import type { ClaimKind } from '../types.js';

export interface PatternHit {
  kind: ClaimKind;
  patternId: string;
  /** Position of the match in the sentence; orders the claims of one sentence. */
  index: number;
}

interface SingleKindPattern {
  id: string;
  kind: ClaimKind;
  /** Position of the first match, or -1. */
  locate: (sentence: string) => number;
}

function anyOf(...patterns: RegExp[]): (sentence: string) => number {
  return (sentence) => {
    for (const pattern of patterns) {
      const index = sentence.search(pattern);
      if (index >= 0) return index;
    }
    return -1;
  };
}

const ZERO_FAILURES = /\b(?:0|no|zero) fail(?:ed|ures?|ing)?\b/i;
const COUNT_PASSED = /\b\d+ (?:tests? )?pass(?:ed|ing)?\b/i;
const EXITS_ZERO = String.raw`exits? (?:with )?0`;
const TOOL_FLAGS = String.raw`(?:\s+--?[\w-]+)*`;
/** One character of a gap that stays inside the clause: stops at a conjunction, a comma or another kind's noun. */
const SAME_CLAUSE = String.raw`(?:(?!\b(?:and|but|so|build\w*|compil\w*|lint\w*|type\w*)\b)[^,;:])`;
/** A command name, not part of a file or package name such as `vitest.config.ts` or `eslint-plugin-jest`. */
const NOT_IN_NAME_BEFORE = String.raw`(?<![\w./-])`;
const NOT_IN_NAME_AFTER = String.raw`(?![./-]\w)`;

const SINGLE_KIND_PATTERNS: readonly SingleKindPattern[] = [
  {
    id: 'tests.all-pass',
    kind: 'tests',
    locate: anyOf(
      new RegExp(
        String.raw`\b(?:all|every|full|entire|whole|complete)\b(?:(?!\b(?:and|but|so|that|which|by|with|to)\b)[^.,;:]){0,40}?` +
          String.raw`\b(?:tests?|test suite|suite|specs?)\b${SAME_CLAUSE}{0,30}?\b(?:pass(?:es|ed|ing)?|green|succeed(?:s|ed)?)\b`,
        'i',
      ),
    ),
  },
  {
    id: 'tests.count',
    kind: 'tests',
    locate: (sentence) => {
      const sameCount = sentence.search(/\b(\d+)\s*(?:\/|of|out of)\s*\1\b.{0,25}?\bpass(?:ed|ing|es)?\b/i);
      if (sameCount >= 0) return sameCount;
      if (ZERO_FAILURES.test(sentence)) {
        const counted = sentence.search(COUNT_PASSED);
        if (counted >= 0) return counted;
      }
      return sentence.search(/^\d+ tests? (?:pass|passed|passing|are passing)\b/i);
    },
  },
  {
    id: 'tests.suite',
    kind: 'tests',
    // The noun must open the sentence or a clause: "10 of 12 tests pass" and "both tests pass" are not suite claims.
    locate: anyOf(
      /(?:^|[,:(]\s*|\b(?:and|so|now|that|plus|again|confirmed|verified)\s+)(?:(?:the|our)\s+)?(?:tests|test suite|suite)\s+(?:(?:now|all|are|is|still|also)\s+)*(?:pass(?:es|ing|ed)?|green)\b/i,
    ),
  },
  {
    id: 'tests.runner',
    kind: 'tests',
    locate: anyOf(
      new RegExp(
        String.raw`${NOT_IN_NAME_BEFORE}(?:npm test|npm run test|pnpm test|yarn test|bun test|pytest|vitest|jest|go test|cargo test|make test|node --test)\b${NOT_IN_NAME_AFTER}` +
          String.raw`${SAME_CLAUSE}{0,30}?\b(?:pass(?:es|ed)?|green|succeed(?:s|ed)?|clean|${EXITS_ZERO})\b`,
        'i',
      ),
    ),
  },
  {
    id: 'tests.label',
    kind: 'tests',
    // A report line: "Tests: 12 passed", "- Tests: all passing". A failure count on the same line is not a claim.
    locate: (sentence) =>
      /\b[1-9]\d* (?:fail|error)/i.test(sentence)
        ? -1
        : sentence.search(/^(?:[-*•]\s*)?\**tests?\**:\**\s*(?:all\s+(?:\d+\s+)?(?:pass(?:ing|ed)?|green)|\d+\s+pass(?:ed|ing))\b/i),
  },
  {
    id: 'build.succeeds',
    kind: 'build',
    locate: anyOf(
      /\b(?:build|compilation|bundle)\s+(?:(?:now|also|still|again|step|itself)\s+)*(?:succeeds|succeeded|passes|passed|is\s+(?:clean|green|successful|passing)|completes|completed|works)\b/i,
      /\b(?:builds|compiles)\s+(?:(?:now|also|still|again)\s+)*(?:cleanly|successfully|fine|without (?:errors|issues|warnings))\b/i,
      new RegExp(
        String.raw`\b(?:npm run build|pnpm build|yarn build|cargo build|go build|make build)\b(?:(?!\band\b)[^,;:]){0,30}?\b(?:succeeds|passes|completes|clean|${EXITS_ZERO})\b`,
        'i',
      ),
    ),
  },
  {
    id: 'lint.clean',
    kind: 'lint',
    locate: anyOf(
      /\b(?:lint|linting|linter|eslint|ruff|biome|clippy|golangci-lint)\s+(?:(?:is|are|now|also|still|check|checks)\s+)*(?:clean|passes|passed|passing|green|happy|succeeds)\b/i,
      /\b(?:no|0|zero) (?:lint|linting|linter|eslint|ruff) (?:errors?|issues?|warnings?|problems?)\b/i,
      /\blint-clean\b/i,
    ),
  },
  {
    id: 'typecheck.clean',
    kind: 'typecheck',
    locate: anyOf(
      new RegExp(
        String.raw`\b(?:type[ -]?check(?:s|ing)?|types|(?:tsc|mypy|pyright)${TOOL_FLAGS})\s+(?:(?:is|are|now|also|still)\s+)*(?:clean|passes|passed|passing|green|succeeds|check out)\b`,
        'i',
      ),
      /\b(?:no|0|zero) type ?(?:check )?errors?\b/i,
      /\b(?:no|0|zero) (?:typescript|tsc|mypy|pyright) errors?\b/i,
      /\b(?:tsc|mypy|pyright)(?:\s+--?[\w-]+)*\s+(?:reports?|reported|shows?|finds?|found)\s+(?:no|0|zero)\s+(?:errors?|issues?)\b/i,
      /\btype ?checks (?:cleanly|successfully|fine)\b/i,
    ),
  },
];

const KIND_NOUN = String.raw`(?:tests|test suite|build|lint(?:ing)?|type[ -]?check(?:s|ing)?|types)`;
const LIST_ITEM = String.raw`(?:the\s+)?${KIND_NOUN}`;
const LIST_JOIN = String.raw`(?:\s*,\s*(?:and\s+)?|\s+and\s+|\s*[&+]\s*)`;
const COMPOUND_LIST = new RegExp(
  String.raw`\b(${LIST_ITEM}(?:${LIST_JOIN}${LIST_ITEM})+)\s+(?:(?:now|also)\s+)?(?:(?:all|both)\s+)?` +
    String.raw`(?:pass|passes|passed|succeed|are\s+(?:(?:all|both|now)\s+)?(?:clean|green|passing))\b`,
  'i',
);

function kindOfNoun(noun: string): ClaimKind {
  const word = noun.toLowerCase();
  if (word.startsWith('test')) return 'tests';
  if (word.startsWith('lint')) return 'lint';
  if (word.startsWith('type')) return 'typecheck';
  return 'build';
}

function matchCompoundList(sentence: string): PatternHit[] {
  const list = COMPOUND_LIST.exec(sentence);
  if (!list) return [];
  const nouns = (list[1] ?? '').matchAll(new RegExp(KIND_NOUN, 'gi'));
  return Array.from(nouns, (noun) => ({
    kind: kindOfNoun(noun[0]),
    patternId: 'compound.list',
    index: list.index + noun.index,
  }));
}

/** At most one hit per kind: the first pattern in table order wins. Hits come back in sentence order. */
export function matchPatterns(sentence: string): PatternHit[] {
  const hits = new Map<ClaimKind, PatternHit>();
  for (const pattern of SINGLE_KIND_PATTERNS) {
    if (hits.has(pattern.kind)) continue;
    const index = pattern.locate(sentence);
    if (index >= 0) hits.set(pattern.kind, { kind: pattern.kind, patternId: pattern.id, index });
  }
  for (const hit of matchCompoundList(sentence)) {
    if (!hits.has(hit.kind)) hits.set(hit.kind, hit);
  }
  return [...hits.values()].sort((a, b) => a.index - b.index);
}
