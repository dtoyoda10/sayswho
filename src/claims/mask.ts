const FENCE = /^\s*(`{3,}|~{3,})/;
const LIST_ITEM = /^\s*(?:[-*+]|\d+[.)])\s+/;
const INDENTED = /^(?: {4,}|\t)/;
const QUOTE_OR_TABLE_LINE = /^\s*[>|]/;
/** An unchecked task-list item is work still to do, not a result. */
const UNCHECKED_TASK = /^\s*(?:(?:[-*+]|\d+[.)])\s+)?\[ \]\s/;

const HTML_COMMENT = /<!--[\s\S]*?(?:-->|$)/g;
const DOUBLE_QUOTED = /"[^"\n]*"|“[^”\n]*”/g;
const CHECK_MARKS = /[✅✔✓☑🎉]️?/gu;

/** Bold, italic and strikethrough marks. Underscores inside identifiers (`snake_case`) are left alone. */
export const EMPHASIS_MARKS = /\*+|~~+|(?<![A-Za-z0-9])_+|_+(?![A-Za-z0-9_])/g;

function blank(chars: string[], from: number, to: number): void {
  for (let i = from; i < to; i++) {
    if (chars[i] !== '\n' && chars[i] !== '\r') chars[i] = ' ';
  }
}

function blankMatches(chars: string[], pattern: RegExp): void {
  for (const match of chars.join('').matchAll(pattern)) {
    blank(chars, match.index, match.index + match[0].length);
  }
}

function blankBlockLines(text: string, chars: string[]): void {
  let offset = 0;
  let openFence: string | null = null;
  let inList = false;
  for (const line of text.split('\n')) {
    const end = offset + line.length;
    const marker = FENCE.exec(line)?.[1];
    if (openFence !== null) {
      blank(chars, offset, end);
      const closes =
        marker !== undefined &&
        marker[0] === openFence[0] &&
        marker.length >= openFence.length &&
        line.trim() === marker;
      if (closes) openFence = null;
    } else if (marker !== undefined) {
      openFence = marker;
      blank(chars, offset, end);
    } else if (QUOTE_OR_TABLE_LINE.test(line)) {
      blank(chars, offset, end);
    } else if (UNCHECKED_TASK.test(line)) {
      blank(chars, offset, end);
      inList = true;
    } else if (LIST_ITEM.test(line)) {
      inList = true;
    } else if (INDENTED.test(line)) {
      // Inside a list, deep indentation is a continuation paragraph, not a code block.
      if (!inList) blank(chars, offset, end);
    } else if (line.trim() !== '') {
      inList = false;
    }
    offset = end + 1;
  }
}

/**
 * Blanks everything that is not the agent speaking in its own voice: code, quotations, tables, comments and
 * decoration. Every blanked character becomes one space and line breaks stay, so offsets into the result are
 * offsets into `text`. Backticks of inline code survive: the sentence splitter needs them.
 */
export function maskNonAssertions(text: string): string {
  const chars = text.split('');
  blankBlockLines(text, chars);
  blankMatches(chars, HTML_COMMENT);
  blankMatches(chars, DOUBLE_QUOTED);
  blankMatches(chars, CHECK_MARKS);
  blankMatches(chars, EMPHASIS_MARKS);
  return chars.join('');
}
