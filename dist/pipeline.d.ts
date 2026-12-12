import type { Harness, SessionReport } from './types.js';
/** Reads one transcript (dropping the output of non-runner commands) and judges it. */
export declare function analyzeFile(path: string, harness: Harness): Promise<SessionReport>;
