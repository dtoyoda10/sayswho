import type { OutputFilter, RunCounts, RunnerId, StatusBasis } from '../types.js';
/** `empty`: the tool reported that it ran no tests, which is neither a pass nor a failure. */
export interface ParsedResult {
    status: 'passed' | 'failed' | 'empty';
    basis: StatusBasis;
    summary: string;
    counts: RunCounts | null;
    /** When the output holds several result blocks: how many, and what the last one alone says. */
    sequence?: {
        blocks: number;
        last: ParsedResult;
    };
}
export interface ParseContext {
    filters: readonly OutputFilter[];
    /** The output belongs to a package script or make target, not to the tool itself: only unambiguous lines count. */
    delegated: boolean;
}
export type OutputParser = (lines: readonly string[], context: ParseContext) => ParsedResult | null;
/** Output as the parsers see it: no ANSI escapes, no leading `Exit code N` line, one entry per line. */
export declare function outputLines(output: string): string[];
/** Parsers in registry order. `script` and `make` have none: they borrow these (see outcome.ts). */
export declare const PARSERS: readonly {
    runner: RunnerId;
    parse: OutputParser;
}[];
/** A line that package managers and make print only when the script or recipe failed. */
export declare function genericFailure(lines: readonly string[]): ParsedResult | null;
