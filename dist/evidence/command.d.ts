import type { CommandAnalysis, MaskReason, OutputFilter, RunnerInvocation } from '../types.js';
interface Shape {
    masks: MaskReason[];
    filters: OutputFilter[];
    outputRedirected: boolean;
    /** Lines the filters let through at most (`tail -5`: 5); null when a filter may drop lines anywhere. */
    lineLimit: number | null;
}
export type ShapedInvocation = RunnerInvocation & Pick<Shape, 'lineLimit'> & {
    /**
     * How many times the command can run this same invocation (`npm test || npm test`: 2; inside a retry loop:
     * Infinity); 1 when it runs once. Different directories or loop items are different suites, not attempts.
     */
    attempts: number;
    /** The invocation names a file, a path or a name filter: it runs part of the suite. */
    narrowed: boolean;
    /** What the command prints about this invocation's own exit status (`; echo $?`, `&& echo OK || echo FAIL`). */
    exitMarker: ExitMarker | null;
};
export type ExitMarker = ({
    type: 'status'; /** Regex source for the printed line; group 1 is the status. */
    line: string;
    bare: boolean;
} | {
    type: 'words';
    pass: string;
    fail: string;
}) & {
    /** False when the status also covers commands chained before the runner (`cd app && npm test; echo $?`). */
    sole: boolean;
};
export interface ShapedAnalysis extends CommandAnalysis {
    invocations: ShapedInvocation[];
}
/** Splits a shell command line into segments and finds runner invocations, exit-status masks and file writes. */
export declare function analyzeCommand(command: string): ShapedAnalysis;
/** True when the command contains at least one runner invocation. Cheap: used to decide whether to keep output. */
export declare function isRunnerCommand(command: string): boolean;
export {};
