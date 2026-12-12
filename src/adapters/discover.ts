import type { DiscoverQuery, SessionFile } from '../types.js';

/** The folder Claude Code uses for a working directory: every character outside [A-Za-z0-9] becomes "-". */
export function encodeProjectFolder(cwd: string): string {
  return cwd.replace(/[^A-Za-z0-9]/g, '-');
}

/** `<override>/projects`, else `$CLAUDE_CONFIG_DIR/projects`, else `~/.claude/projects`. */
export function claudeProjectsDir(env: NodeJS.ProcessEnv, override?: string): string {
  void env;
  void override;
  throw new Error('not implemented');
}

/** Main session files (never subagent transcripts), newest first by mtime. */
export function discoverSessions(query: DiscoverQuery): Promise<SessionFile[]> {
  void query;
  throw new Error('not implemented');
}
