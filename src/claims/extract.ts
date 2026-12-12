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

/** Finds present-tense assertions that tests, build, lint or typecheck are clean. Order: position in the text. */
export function extractClaims(text: string): ClaimMatch[] {
  const masked = maskNonAssertions(text);
  const claims: ClaimMatch[] = [];
  for (const { start, end } of splitSentences(masked)) {
    if (end - start > MAX_SENTENCE_LENGTH) continue;
    const probe = collapse(masked.slice(start, end).replaceAll('`', ' ').replaceAll('’', "'"));
    if (rejectsSentence(probe)) continue;
    const subsetOfTests = rejectsTestsClaim(probe);
    const hits = matchPatterns(probe).filter((hit) => hit.kind !== 'tests' || !subsetOfTests);
    if (hits.length === 0) continue;
    const sentence = collapse(text.slice(start, end).replace(EMPHASIS_MARKS, ''));
    for (const hit of hits) {
      claims.push({ kind: hit.kind, sentence, start, end, patternId: hit.patternId });
    }
  }
  return claims;
}
