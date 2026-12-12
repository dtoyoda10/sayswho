/** Kept equal to package.json "version"; test/version.test.ts enforces it. */
export const VERSION = '0.1.0';

/** Claude Code builds whose session-log format the reader was written against. The format is undocumented. */
export const OBSERVED_CLAUDE_CODE_VERSIONS = { from: '2.1.314', to: '2.1.341' } as const;
