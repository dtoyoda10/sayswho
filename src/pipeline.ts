import type { Harness, SessionReport } from './types.js';

/** Reads one transcript (dropping the output of non-runner commands) and judges it. */
export function analyzeFile(path: string, harness: Harness): Promise<SessionReport> {
  void path;
  void harness;
  throw new Error('not implemented');
}
