import { readClaudeSession } from './adapters/claude-code.js';
import { readGenericSession } from './adapters/generic.js';
import { isRunnerCommand } from './evidence/command.js';
import type { Harness, SessionReport } from './types.js';
import { judgeSession } from './verdict.js';

/** `scripts/verify.sh`, `./check`, `bash tools/ci.sh`, `just check`: a project-local wrapper whose output may hold a runner's result. */
const LOCAL_SCRIPT = /^(?:\w+=\S*\s+)*(?:(?:bash|sh|zsh)\s+)?(?:\.\/[\w.@+-]+|[\w.@+-]+(?:\/[\w.@+-]+)+)(?:\s|$)|^just\s/;

function keepOutput(command: string): boolean {
  // `cd /repo && scripts/verify.sh`: the wrapper may be any segment of the line, not only the first.
  return isRunnerCommand(command) || command.split(/&&|\|\||[;\n]/).some((segment) => LOCAL_SCRIPT.test(segment.trim()));
}

/** Reads one transcript (dropping the output of commands that are neither a runner nor a local script) and judges it. */
export async function analyzeFile(path: string, harness: Harness): Promise<SessionReport> {
  const session =
    harness === 'generic' ? await readGenericSession(path) : await readClaudeSession(path, { keepOutput });
  return judgeSession(session);
}
