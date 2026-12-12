import type { ClaimMatch } from '../types.js';

/** Finds present-tense assertions that tests, build, lint or typecheck are clean. Order: position in the text. */
export function extractClaims(text: string): ClaimMatch[] {
  void text;
  throw new Error('not implemented');
}
