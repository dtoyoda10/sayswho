export interface SentenceSpan {
    start: number;
    end: number;
}
/**
 * Splits masked text into sentence spans with list markers, heading marks and surrounding whitespace trimmed
 * off. Terminal punctuation stays in the span; `;` and spaced dashes do not. Inline code never splits.
 */
export declare function splitSentences(masked: string): SentenceSpan[];
