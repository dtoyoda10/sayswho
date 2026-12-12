import type { ClaimKind } from '../types.js';
export interface PatternHit {
    kind: ClaimKind;
    patternId: string;
    /** Position of the match in the sentence; orders the claims of one sentence. */
    index: number;
}
/** At most one hit per kind: the first pattern in table order wins. Hits come back in sentence order. */
export declare function matchPatterns(sentence: string): PatternHit[];
