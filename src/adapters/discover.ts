import { createReadStream, realpathSync } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { SayswhoError } from '../errors.js';
import { cannotRead } from './read-error.js';
import type { DiscoverQuery, Environment, SessionFile } from '../types.js';

/** How far into a session file the first `cwd` is looked for before the folder name is trusted. */
const CWD_PROBE_LINES = 200;

/** The folder Claude Code uses for a working directory: every character outside [A-Za-z0-9] becomes "-". */
export function encodeProjectFolder(cwd: string): string {
  return cwd.replace(/[^A-Za-z0-9]/g, '-');
}

/** `<override>/projects`, else `$CLAUDE_CONFIG_DIR/projects`, else `~/.claude/projects`. */
export function claudeProjectsDir(env: Environment, override?: string): string {
  const configured = env.CLAUDE_CONFIG_DIR;
  return join(override ?? (configured ? configured : join(homedir(), '.claude')), 'projects');
}

async function isDirectory(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory();
  } catch {
    return false;
  }
}

const PERMISSION_HINT = 'Check the directory permissions, or pass --claude-dir.';

function isMissing(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException).code;
  return code === 'ENOENT' || code === 'ENOTDIR';
}

/**
 * Session files directly inside one project folder. Subagent transcripts live one level down and are not listed.
 * A folder that exists but cannot be listed is an error when it is the one asked for (`strict`), and is passed
 * over in a scan of every project.
 */
async function sessionFilesIn(projectsDir: string, projectFolder: string, strict: boolean): Promise<SessionFile[]> {
  const folder = join(projectsDir, projectFolder);
  let names: string[];
  try {
    names = await readdir(folder);
  } catch (error) {
    if (strict && !isMissing(error)) throw cannotRead(folder, error, PERMISSION_HINT);
    return [];
  }
  const files: SessionFile[] = [];
  for (const name of names) {
    if (!name.endsWith('.jsonl')) continue;
    const path = join(folder, name);
    let info;
    try {
      info = await stat(path);
    } catch {
      continue;
    }
    if (!info.isFile()) continue;
    files.push({
      path,
      sessionId: name.slice(0, -'.jsonl'.length),
      projectFolder,
      mtimeMs: info.mtimeMs,
      sizeBytes: info.size,
    });
  }
  return files;
}

/** `cwd` of the first record that has one within the probe window; null when none does or the file is unreadable. */
function firstCwd(path: string): Promise<string | null> {
  return new Promise((resolvePromise) => {
    let seen = 0;
    let found: string | null = null;
    const stop = (): void => {
      lines.close();
      stream.destroy();
    };
    const stream = createReadStream(path, { encoding: 'utf8' });
    // Registered before readline attaches: readline re-emits input errors on itself, and an unhandled one throws.
    stream.on('error', stop);
    const lines = createInterface({ input: stream, crlfDelay: Infinity });
    lines.on('error', stop);
    lines.on('line', (line) => {
      if (found !== null || seen >= CWD_PROBE_LINES) return;
      seen++;
      if (line.includes('"cwd"')) {
        try {
          const rec: unknown = JSON.parse(line);
          if (typeof rec === 'object' && rec !== null && typeof (rec as { cwd?: unknown }).cwd === 'string') {
            found = (rec as { cwd: string }).cwd;
          }
        } catch {
          // An unparsable line cannot confirm anything; keep looking.
        }
      }
      if (found !== null || seen >= CWD_PROBE_LINES) stop();
    });
    lines.on('close', () => resolvePromise(found));
  });
}

function realPathOf(dir: string): string | null {
  try {
    return realpathSync(dir);
  } catch {
    return null;
  }
}

/** Main session files (never subagent transcripts), newest first by mtime. */
export async function discoverSessions(query: DiscoverQuery): Promise<SessionFile[]> {
  const { projectsDir, projectDir, sinceMs } = query;
  if (!(await isDirectory(projectsDir))) {
    throw new SayswhoError(
      'not-found',
      `no Claude Code logs at ${projectsDir}`,
      'Pass --claude-dir if your Claude directory is elsewhere, or try "sayswho demo".',
    );
  }
  const recentEnough = (file: SessionFile): boolean => sinceMs === null || file.mtimeMs >= sinceMs;

  const found: SessionFile[] = [];
  if (projectDir === null) {
    const entries = await readdir(projectsDir, { withFileTypes: true }).catch((error: unknown) => {
      throw cannotRead(projectsDir, error, PERMISSION_HINT);
    });
    for (const entry of entries) {
      if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
      found.push(...(await sessionFilesIn(projectsDir, entry.name, false)).filter(recentEnough));
    }
  } else {
    // The folder name is lossy (`/a/b-c` and `/a/b_c` collide), so each candidate must confirm its own cwd.
    const targets = new Set([projectDir]);
    const real = realPathOf(projectDir);
    if (real !== null) targets.add(real);
    const folders = new Set([...targets].map(encodeProjectFolder));
    for (const folder of folders) {
      for (const file of (await sessionFilesIn(projectsDir, folder, true)).filter(recentEnough)) {
        const cwd = await firstCwd(file.path);
        if (cwd === null || targets.has(cwd)) found.push(file);
      }
    }
  }

  return found.sort((a, b) => b.mtimeMs - a.mtimeMs || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}
