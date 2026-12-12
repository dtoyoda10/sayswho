import type { ClaimMatch } from '../types.js';
import { rejectsSentence, rejectsTestsClaim } from './filters.js';
import { EMPHASIS_MARKS, maskNonAssertions } from './mask.js';
import { matchPatterns } from './patterns.js';
import { splitSentences } from './sentences.js';

/** Longer "sentences" are logs, paths or run-on prose, not claims. */
const MAX_SENTENCE_LENGTH = 300;

function collapse(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

const INLINE_CODE = /`([^`]+)`/g;

/**
 * Kinds whose whole claim sits inside one inline code span, as in "the test is named `all tests pass`": that
 * is a name being quoted. A claim that straddles code and prose ("`npm test` passes") is not affected.
 */
function quotedInCode(sentence: string): Set<string> {
  const spans = [...sentence.matchAll(INLINE_CODE)].map((match) => match[1] as string);
  if (spans.length === 0) return new Set();
  const outside = new Set(matchPatterns(collapse(sentence.replace(INLINE_CODE, ' code '))).map((hit) => hit.kind));
  const inside = spans.flatMap((span) => matchPatterns(collapse(span))).map((hit) => hit.kind);
  return new Set(inside.filter((kind) => !outside.has(kind)));
}

/** Finds present-tense assertions that tests, build, lint or typecheck are clean. Order: position in the text. */
export function extractClaims(text: string): ClaimMatch[] {
  const masked = maskNonAssertions(text);
  const claims: ClaimMatch[] = [];
  for (const { start, end } of splitSentences(masked)) {
    if (end - start > MAX_SENTENCE_LENGTH) continue;
    const probe = collapse(masked.slice(start, end).replaceAll('`', ' ').replaceAll('’', "'"));
    if (rejectsSentence(probe)) continue;
    const subsetOfTests = rejectsTestsClaim(probe);
    const quoted = quotedInCode(masked.slice(start, end).replaceAll('’', "'"));
    const hits = matchPatterns(probe).filter((hit) => !quoted.has(hit.kind) && (hit.kind !== 'tests' || !subsetOfTests));
    if (hits.length === 0) continue;
    const sentence = collapse(text.slice(start, end).replace(EMPHASIS_MARKS, ''));
    for (const hit of hits) {
      claims.push({ kind: hit.kind, sentence, start, end, patternId: hit.patternId });
    }
  }
  return claims;
}
