import type { CommandAnalysis } from '../types.js';
/** Splits a shell command line into segments and finds runner invocations, exit-status masks and file writes. */
export declare function analyzeCommand(command: string): CommandAnalysis;
/** True when the command contains at least one runner invocation. Cheap: used to decide whether to keep output. */
export declare function isRunnerCommand(command: string): boolean;
