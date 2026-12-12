import type { RunAssessment, RunEvent } from '../types.js';
/** One assessment per runner invocation in the command, in command order; empty when the command runs no runner. */
export declare function assessRun(run: RunEvent): RunAssessment[];
