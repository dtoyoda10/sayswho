import type { ReadOptions, Session } from '../types.js';

/** Streams a Claude Code session transcript (JSONL) and returns its normalised events in file order. */
export function readClaudeSession(path: string, options: ReadOptions = {}): Promise<Session> {
  void path;
  void options;
  throw new Error('not implemented');
}
