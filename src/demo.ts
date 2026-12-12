import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SayswhoError } from './errors.js';

/** Absolute paths of the bundled synthetic sessions (fixtures/demo/*.jsonl), sorted by name. */
export function demoSessionPaths(): string[] {
  // `../fixtures/demo` is correct from both src/demo.ts and the bundled dist/cli.js.
  const directory = fileURLToPath(new URL('../fixtures/demo', import.meta.url));
  let names: string[];
  try {
    names = readdirSync(directory);
  } catch {
    names = [];
  }
  const sessions = names.filter((name) => name.endsWith('.jsonl')).sort();
  if (sessions.length === 0) {
    throw new SayswhoError(
      'not-found',
      `the bundled demo sessions are missing from ${directory}`,
      'They ship in fixtures/demo; reinstall sayswho to restore them.',
    );
  }
  return sessions.map((name) => join(directory, name));
}
