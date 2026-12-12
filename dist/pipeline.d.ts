import type { Harness, SessionReport } from './types.js';
/** Reads one transcript (dropping the output of commands that are neither a runner nor a local script) and judges it. */
export declare function analyzeFile(path: string, harness: Harness): Promise<SessionReport>;
