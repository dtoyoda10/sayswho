import type { CommandAnalysis } from '../types.js';

/** Splits a shell command line into segments and finds runner invocations, exit-status masks and file writes. */
export function analyzeCommand(command: string): CommandAnalysis {
  void command;
  throw new Error('not implemented');
}

/** True when the command contains at least one runner invocation. Cheap: used to decide whether to keep output. */
export function isRunnerCommand(command: string): boolean {
  void command;
  throw new Error('not implemented');
}
