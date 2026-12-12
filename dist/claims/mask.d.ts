/** Bold, italic and strikethrough marks. Underscores inside identifiers (`snake_case`) are left alone. */
export declare const EMPHASIS_MARKS: RegExp;
/**
 * Blanks everything that is not the agent speaking in its own voice: code, quotations, tables, comments and
 * decoration. Every blanked character becomes one space and line breaks stay, so offsets into the result are
 * offsets into `text`. Backticks of inline code survive: the sentence splitter needs them.
 */
export declare function maskNonAssertions(text: string): string;
