export interface SentenceSpan {
  start: number;
  end: number;
}

const CLOSING_MARK = /[)\]'’]/;
const WHITESPACE = /\s/;
const ABBREVIATION = /\b(?:e\.g|i\.e|vs|etc)$/i;
const SPACED_DASHES = new Set(['—', '–', '-']);
const LEADING_MARKER = /\s+|[-+]\s+|\d+[.)]\s+|\[[ xX]\]|#+/y;

function trimSpan(masked: string, from: number, to: number): SentenceSpan | null {
  let start = from;
  for (;;) {
    LEADING_MARKER.lastIndex = start;
    if (!LEADING_MARKER.test(masked) || LEADING_MARKER.lastIndex > to) break;
    start = LEADING_MARKER.lastIndex;
  }
  let end = to;
  while (end > start && WHITESPACE.test(masked.charAt(end - 1))) end--;
  return end > start ? { start, end } : null;
}

/**
 * Splits masked text into sentence spans with list markers, heading marks and surrounding whitespace trimmed
 * off. Terminal punctuation stays in the span; `;` and spaced dashes do not. Inline code never splits.
 */
export function splitSentences(masked: string): SentenceSpan[] {
  const spans: SentenceSpan[] = [];
  let start = 0;
  let inCode = false;
  const cut = (end: number, next: number): void => {
    const span = trimSpan(masked, start, end);
    if (span) spans.push(span);
    start = next;
  };

  for (let i = 0; i < masked.length; i++) {
    const ch = masked.charAt(i);
    if (ch === '\n') {
      cut(i, i + 1);
      inCode = false;
    } else if (ch === '`') {
      inCode = !inCode;
    } else if (inCode) {
      continue;
    } else if (ch === ';') {
      cut(i, i + 1);
    } else if (ch === '.' || ch === '!' || ch === '?') {
      let after = i + 1;
      while (after < masked.length && CLOSING_MARK.test(masked.charAt(after))) after++;
      const atBoundary = after === masked.length || WHITESPACE.test(masked.charAt(after));
      if (!atBoundary) continue;
      if (ch === '.' && ABBREVIATION.test(masked.slice(start, i))) continue;
      cut(after, after);
      i = after - 1;
    } else if (ch === ' ' && masked.charAt(i + 2) === ' ' && SPACED_DASHES.has(masked.charAt(i + 1))) {
      cut(i, i + 3);
      i += 2;
    }
  }
  cut(masked.length, masked.length);
  return spans;
}
