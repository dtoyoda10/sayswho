import type { DiscoverQuery, Environment, SessionFile } from '../types.js';
/** The folder Claude Code uses for a working directory: every character outside [A-Za-z0-9] becomes "-". */
export declare function encodeProjectFolder(cwd: string): string;
/** `<override>/projects`, else `$CLAUDE_CONFIG_DIR/projects`, else `~/.claude/projects`. */
export declare function claudeProjectsDir(env: Environment, override?: string): string;
/** Main session files (never subagent transcripts), newest first by mtime. */
export declare function discoverSessions(query: DiscoverQuery): Promise<SessionFile[]>;
