import { readClaudeSession } from './adapters/claude-code.js';
import { readGenericSession } from './adapters/generic.js';
import { isRunnerCommand } from './evidence/command.js';
import type { Harness, SessionReport } from './types.js';
import { judgeSession } from './verdict.js';

/** Reads one transcript (dropping the output of non-runner commands) and judges it. */
export async function analyzeFile(path: string, harness: Harness): Promise<SessionReport> {
  const session =
    harness === 'generic' ? await readGenericSession(path) : await readClaudeSession(path, { keepOutput: isRunnerCommand });
  return judgeSession(session);
}
