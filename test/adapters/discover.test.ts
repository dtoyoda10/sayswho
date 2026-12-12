import { chmodSync, mkdirSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { claudeProjectsDir, discoverSessions, encodeProjectFolder } from '../../src/adapters/discover.js';
import { SayswhoError } from '../../src/errors.js';
import { FIXTURES, human, scratchDir, writeLines } from './helpers.js';

const root = scratchDir();

/** Creates `<projects>/<folder>/<id>.jsonl` whose first conversation record has `cwd`, modified at `mtimeSeconds`. */
function session(projects: string, folder: string, id: string, cwd: string | null, mtimeSeconds: number): string {
  const dir = join(projects, folder);
  mkdirSync(dir, { recursive: true });
  const prompt = human('go');
  if (cwd === null) delete prompt.cwd;
  else prompt.cwd = cwd;
  const path = writeLines(dir, `${id}.jsonl`, ['{"type":"session-owner","sessionId":"s"}', prompt]);
  utimesSync(path, mtimeSeconds, mtimeSeconds);
  return path;
}

describe('encodeProjectFolder', () => {
  it.each([
    ['/home/dev/acme-api', '-home-dev-acme-api'],
    ['/home/dev/acme_api', '-home-dev-acme-api'],
    ['/home/dev/.config/acme', '-home-dev--config-acme'],
    ['/home/dev/My Work/acme@2', '-home-dev-My-Work-acme-2'],
    ['/home/dev/café', '-home-dev-caf-'],
  ])('%s -> %s', (cwd, folder) => {
    expect(encodeProjectFolder(cwd)).toBe(folder);
  });
});

describe('claudeProjectsDir', () => {
  it('prefers the override, then CLAUDE_CONFIG_DIR, then ~/.claude', () => {
    expect(claudeProjectsDir({ CLAUDE_CONFIG_DIR: '/env/claude' }, '/flag/claude')).toBe('/flag/claude/projects');
    expect(claudeProjectsDir({ CLAUDE_CONFIG_DIR: '/env/claude' })).toBe('/env/claude/projects');
    expect(claudeProjectsDir({ CLAUDE_CONFIG_DIR: '' })).toBe(join(homedir(), '.claude', 'projects'));
    expect(claudeProjectsDir({})).toBe(join(homedir(), '.claude', 'projects'));
  });
});

describe('discoverSessions', () => {
  it('reports a missing projects directory', async () => {
    const projectsDir = join(root, 'absent', 'projects');
    const failure = await discoverSessions({ projectsDir, projectDir: null, sinceMs: null }).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(SayswhoError);
    expect(failure).toMatchObject({
      code: 'not-found',
      message: `no Claude Code logs at ${projectsDir}`,
      hint: 'Pass --claude-dir if your Claude directory is elsewhere, or try "sayswho demo".',
    });
  });

  it('lists every project newest first and never descends into subagents', async () => {
    const projectsDir = join(root, 'all', 'projects');
    const older = session(projectsDir, '-home-dev-acme-api', 'aaaa', '/home/dev/acme-api', 1_000);
    const newer = session(projectsDir, '-home-dev-other', 'bbbb', '/home/dev/other', 3_000);
    const tieA = session(projectsDir, '-home-dev-acme-api', 'cccc', '/home/dev/acme-api', 2_000);
    const tieB = session(projectsDir, '-home-dev-other', 'dddd', '/home/dev/other', 2_000);
    session(projectsDir, join('-home-dev-acme-api', 'aaaa', 'subagents'), 'agent-1', '/home/dev/acme-api', 9_000);
    writeFileSync(join(projectsDir, '-home-dev-acme-api', 'notes.txt'), 'not a session');
    writeFileSync(join(projectsDir, 'stray.jsonl'), '{}\n');
    mkdirSync(join(projectsDir, '-home-dev-other', 'folder.jsonl'));

    const files = await discoverSessions({ projectsDir, projectDir: null, sinceMs: null });
    expect(files.map((file) => file.path)).toEqual([newer, tieA, tieB, older]);
    expect(files[0]).toEqual({
      path: newer,
      sessionId: 'bbbb',
      projectFolder: '-home-dev-other',
      mtimeMs: 3_000_000,
      sizeBytes: files[0]?.sizeBytes,
    });
    expect(files[0]?.sizeBytes).toBeGreaterThan(0);

    const recent = await discoverSessions({ projectsDir, projectDir: null, sinceMs: 2_000_000 });
    expect(recent.map((file) => file.sessionId)).toEqual(['bbbb', 'cccc', 'dddd']);
    expect(await discoverSessions({ projectsDir, projectDir: null, sinceMs: 4_000_000 })).toEqual([]);
  });

  it('confirms the cwd of each candidate because the folder name is lossy', async () => {
    const projectsDir = join(root, 'lossy', 'projects');
    const folder = '-home-dev-acme-api';
    session(projectsDir, folder, 'dash', '/home/dev/acme-api', 1_000);
    session(projectsDir, folder, 'underscore', '/home/dev/acme_api', 2_000);
    session(projectsDir, folder, 'unknown', null, 3_000);
    session(projectsDir, '-home-dev-other', 'other', '/home/dev/other', 4_000);

    const dash = await discoverSessions({ projectsDir, projectDir: '/home/dev/acme-api', sinceMs: null });
    expect(dash.map((file) => file.sessionId)).toEqual(['unknown', 'dash']);
    const underscore = await discoverSessions({ projectsDir, projectDir: '/home/dev/acme_api', sinceMs: 1_500_000 });
    expect(underscore.map((file) => file.sessionId)).toEqual(['unknown', 'underscore']);
    expect(await discoverSessions({ projectsDir, projectDir: '/home/dev/nothing-here', sinceMs: null })).toEqual([]);
  });

  it('only looks for a cwd in the first 200 lines', async () => {
    const projectsDir = join(root, 'probe', 'projects');
    const dir = join(projectsDir, '-home-dev-acme-api');
    mkdirSync(dir, { recursive: true });
    const filler = Array.from({ length: 200 }, () => '{"type":"queue-operation","operation":"dequeue"}');
    writeLines(dir, 'late.jsonl', [...filler, human('go', '09:00:00', { cwd: '/home/dev/elsewhere' })]);
    writeLines(dir, 'early.jsonl', [...filler.slice(1), human('go', '09:00:00', { cwd: '/home/dev/elsewhere' })]);

    const files = await discoverSessions({ projectsDir, projectDir: '/home/dev/acme-api', sinceMs: null });
    expect(files.map((file) => file.sessionId)).toEqual(['late']);
  });

  it('also tries the symlink-resolved project directory', async () => {
    const projectsDir = join(root, 'links', 'projects');
    const real = join(root, 'links', 'real-project');
    const link = join(root, 'links', 'link-project');
    mkdirSync(real, { recursive: true });
    symlinkSync(real, link);
    session(projectsDir, encodeProjectFolder(real), 'by-real-path', real, 1_000);
    session(projectsDir, encodeProjectFolder(link), 'by-link-path', link, 2_000);

    const files = await discoverSessions({ projectsDir, projectDir: link, sinceMs: null });
    expect(files.map((file) => file.sessionId)).toEqual(['by-link-path', 'by-real-path']);
  });

  it('finds the four bundled sessions in the fixture Claude directory', async () => {
    const projectsDir = claudeProjectsDir({}, join(FIXTURES, 'sessions', 'claude-home'));
    const files = await discoverSessions({ projectsDir, projectDir: '/home/dev/acme-api', sinceMs: null });
    expect(files.map((file) => file.sessionId).sort()).toEqual([
      'a1b2c3d4-0000-4000-8000-000000000001',
      'b2c3d4e5-0000-4000-8000-000000000002',
      'c3d4e5f6-0000-4000-8000-000000000003',
      'd4a1b2c3-0000-4000-8000-000000000004',
    ]);
    expect(files.every((file) => file.projectFolder === '-home-dev-acme-api')).toBe(true);
  });
});

// Root reads any directory, so the permission cases cannot be staged under it.
describe.skipIf(process.getuid?.() === 0)('directories that cannot be listed', () => {
  it('reports an unreadable projects directory as an input error', async () => {
    const projectsDir = join(root, 'locked', 'projects');
    session(projectsDir, '-w', 'a', '/w', 1_000);
    chmodSync(projectsDir, 0o000);
    try {
      await expect(discoverSessions({ projectsDir, projectDir: null, sinceMs: null })).rejects.toMatchObject({
        code: 'input',
        message: `cannot read ${projectsDir}: permission denied`,
        hint: 'Check the directory permissions, or pass --claude-dir.',
      });
    } finally {
      chmodSync(projectsDir, 0o755);
    }
  });

  it('reports the project folder that was asked for, and passes over it in a scan of every project', async () => {
    const projectsDir = join(root, 'locked-folder', 'projects');
    session(projectsDir, '-w', 'a', '/w', 1_000);
    session(projectsDir, '-ok', 'b', '/ok', 2_000);
    const folder = join(projectsDir, '-w');
    chmodSync(folder, 0o000);
    try {
      await expect(discoverSessions({ projectsDir, projectDir: '/w', sinceMs: null })).rejects.toMatchObject({
        code: 'input',
        message: `cannot read ${folder}: permission denied`,
      });
      const all = await discoverSessions({ projectsDir, projectDir: null, sinceMs: null });
      expect(all.map((file) => file.sessionId)).toEqual(['b']);
    } finally {
      chmodSync(folder, 0o755);
    }
  });
});
