export declare const FILTER_IDS: readonly ["question", "hedge", "plan", "conditional", "imperative", "negative", "subset", "reported"];
export type FilterId = (typeof FILTER_IDS)[number];
/** The first filter, in table order, that rejects the sentence; null when it may carry a claim. */
export declare function rejectionReason(sentence: string): FilterId | null;
/** True when no claim of any kind may be read from the sentence. */
export declare function rejectsSentence(sentence: string): boolean;
/** True when the sentence speaks about some of the tests, so it carries no claim about the suite. */
export declare function rejectsTestsClaim(sentence: string): boolean;
