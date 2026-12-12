import type { CommandAnalysis, MaskReason, OutputFilter, RunnerInvocation } from '../types.js';
interface Shape {
    masks: MaskReason[];
    filters: OutputFilter[];
    outputRedirected: boolean;
    /** Lines the filters let through at most (`tail -5`: 5); null when a filter may drop lines anywhere. */
    lineLimit: number | null;
}
export type ShapedInvocation = RunnerInvocation & Pick<Shape, 'lineLimit'>;
export interface ShapedAnalysis extends CommandAnalysis {
    invocations: ShapedInvocation[];
}
/** Splits a shell command line into segments and finds runner invocations, exit-status masks and file writes. */
export declare function analyzeCommand(command: string): ShapedAnalysis;
/** True when the command contains at least one runner invocation. Cheap: used to decide whether to keep output. */
export declare function isRunnerCommand(command: string): boolean;
export {};
