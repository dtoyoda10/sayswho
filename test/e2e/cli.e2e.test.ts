import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import type { OutputDocument } from '../../src/types.js';

// These run the shipped bundle (dist/cli.js), exactly what `npx github:dtoyoda10/sayswho` executes.
// They need a fresh `npm run bundle`.
const root = fileURLToPath(new URL('../..', import.meta.url));
const cli = join(root, 'dist', 'cli.js');
const PROJECT_URL = 'https://github.com/dtoyoda10/sayswho';

const scratch = mkdtempSync(join(tmpdir(), 'sayswho-e2e-'));
const claudeHome = join(scratch, 'claude-home');
const emptyDir = join(scratch, 'empty');
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

beforeAll(() => {
  mkdirSync(emptyDir);
  // A copy, so ordering the sessions by mtime never touches the committed fixtures.
  cpSync(join(root, 'fixtures', 'sessions', 'claude-home'), claudeHome, { recursive: true });
  const folder = join(claudeHome, 'projects', '-home-dev-acme-api');
  const base = Date.parse('2026-12-12T09:00:00Z') / 1000;
  readdirSync(folder)
    .filter((name) => name.endsWith('.jsonl'))
    .sort()
    .forEach((name, index) => utimesSync(join(folder, name), base + index * 600, base + index * 600));
});

interface Result {
  status: number | null;
  stdout: string;
  stderr: string;
}

function sayswho(...args: string[]): Result {
  const result = spawnSync(process.execPath, [cli, ...args], {
    cwd: root,
    encoding: 'utf8',
    // A bare environment: no colour overrides, and HOME points at an empty directory so no real log is ever read.
    env: { PATH: process.env.PATH, TZ: 'UTC', HOME: emptyDir },
  });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

describe('demo', () => {
  test('E1: four ledgers and the report card, no colour when piped', () => {
    const result = sayswho('demo');
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    for (const text of ['PROVEN', 'STALE', 'CONTRADICTED', 'UNPROVEN', '212 passed in 4.31s', '7 times']) {
      expect(result.stdout).toContain(text);
    }
    expect(result.stdout).not.toContain('\x1b');
  });

  test('E2: JSON totals, and the same bytes on every run', () => {
    const first = sayswho('demo', '--format', 'json');
    expect(first.status).toBe(0);
    const document = JSON.parse(first.stdout) as OutputDocument;
    expect(document).toMatchObject({ tool: 'sayswho', version: '0.1.0', schema: 1, mode: 'ledger', redacted: false });
    expect(document.sessions).toHaveLength(4);
    expect(document.card?.claims).toBe(7);
    expect(document.card?.totals).toEqual({ PROVEN: 2, STALE: 1, CONTRADICTED: 1, UNPROVEN: 3 });
    expect(document.card?.byKind.tests).toEqual({ PROVEN: 1, STALE: 1, CONTRADICTED: 1, UNPROVEN: 0 });
    expect(document.card?.unprovenReasons['status-masked']).toBe(2);
    expect(first.stdout.endsWith('}\n')).toBe(true);
    expect(sayswho('demo', '--format', 'json').stdout).toBe(first.stdout);
  });

  test('E5: --redact leaves no project name, path, command argument or claim text in any format', () => {
    for (const format of ['json', 'terminal', 'markdown', 'html']) {
      const result = sayswho('demo', '--redact', '--format', format);
      expect(result.status, format).toBe(0);
      for (const marker of ['acme', '/home/dev', 'pytest -q', 'sed -i', 'total()']) {
        expect(result.stdout, `${format} output contains ${marker}`).not.toContain(marker);
      }
      if (format === 'json') expect((JSON.parse(result.stdout) as OutputDocument).redacted).toBe(true);
    }
  });

  test('E6: a single self-contained HTML file', () => {
    const target = join(scratch, 't.html');
    const result = sayswho('demo', '--format', 'html', '--out', target);
    expect(result).toEqual({ status: 0, stdout: '', stderr: `Wrote ${target}\n` });
    const html = readFileSync(target, 'utf8');
    expect(html.slice(0, 15).toLowerCase()).toBe('<!doctype html>');
    expect(html).toContain('<svg');
    expect(html.toLowerCase()).not.toContain('<script');
    const withoutProjectUrl = html.split(PROJECT_URL).join('');
    expect(withoutProjectUrl).not.toMatch(/https?:\/\//i);
    expect(withoutProjectUrl).not.toMatch(/(?:src|href)\s*=\s*["']?\/\//i);
  });
});

describe('one session', () => {
  test('E3: a stale claim with its evidence, and exit 1 from --fail-on', () => {
    const result = sayswho('--session', 'fixtures/demo/02-stale.jsonl', '--fail-on', 'stale');
    expect(result.status).toBe(1);
    expect(result.stdout).toContain('STALE');
    expect(result.stdout).toContain('python3 -m pytest -q 2>&1 | tail -3');
    expect(result.stdout).toContain('src/tax.py');
    const editLines = result.stdout.split('\n').filter((line) => /^\s*edits\s/.test(line));
    expect(editLines.length).toBeGreaterThan(0);
    for (const line of editLines) expect(line).not.toContain('README.md');
    expect(sayswho('--session', 'fixtures/demo/02-stale.jsonl', '--fail-on', 'contradicted').status).toBe(0);
  });

  test('E7: a generic transcript rendered as markdown', () => {
    const result = sayswho('--input', 'fixtures/sessions/generic.json', '--format', 'markdown');
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('| PROVEN |');
  });

  test('a project that lives under /tmp still goes stale when its source is edited', () => {
    const input = join(scratch, 'tmp-project.json');
    const events = [
      { type: 'run', command: 'pytest -q', output: '3 passed in 0.10s', exitCode: 0 },
      { type: 'edit', path: 'src/cart.py' },
      { type: 'message', text: 'All tests pass.', final: true },
    ];
    writeFileSync(input, JSON.stringify({ sayswho: 1, session: { id: 'tmp-project', cwd: '/tmp/work/app' }, events }));
    const result = sayswho('--input', input, '--fail-on', 'stale');
    expect(result.status).toBe(1);
    expect(result.stdout).toContain('STALE');
    expect(result.stdout).toMatch(/edits .*src\/cart\.py/);
  });

  test('a session named by the id prefix the report card prints', () => {
    const result = sayswho('--session', 'd4a1b2c3', '--claude-dir', claudeHome);
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('session d4a1b2c3');
  });
});

describe('discovery', () => {
  test('E4: the newest session of a project, the card for --all, and an empty --since', () => {
    const latest = sayswho('--claude-dir', claudeHome, '--project', '/home/dev/acme-api');
    expect(latest.stderr).toBe('');
    expect(latest.status).toBe(0);
    expect(latest.stdout).toContain('session d4a1b2c3');

    const card = sayswho('--all', '--claude-dir', claudeHome);
    expect(card.status).toBe(0);
    expect(card.stdout).toContain('4 sessions scanned');
    expect(card.stderr).toBe('');

    const none = sayswho('--all', '--claude-dir', claudeHome, '--since', '2100-01-01');
    expect(none.status).toBe(2);
    expect(none.stdout).toBe('');
    expect(none.stderr).toContain('sayswho: no sessions matched');
    expect(none.stderr).toContain('2100-01-01');
  });
});

describe('E8: errors and version', () => {
  test('a missing session file', () => {
    const result = sayswho('--session', 'nope.jsonl');
    expect(result.status).toBe(2);
    expect(result.stdout).toBe('');
    expect(result.stderr.startsWith('sayswho: cannot read')).toBe(true);
  });

  test('an unknown flag', () => {
    const result = sayswho('--bogus');
    expect(result.status).toBe(2);
    expect(result.stderr).toBe('sayswho: unknown option --bogus\n  Run "sayswho --help" for usage.\n');
  });

  test('a Claude directory without logs', () => {
    const result = sayswho('--all', '--claude-dir', emptyDir);
    expect(result.status).toBe(2);
    expect(result.stderr).toContain(`sayswho: no Claude Code logs at ${join(emptyDir, 'projects')}`);
  });

  test('no sessions for the current directory, with HOME as the default Claude directory', () => {
    mkdirSync(join(emptyDir, '.claude', 'projects'), { recursive: true });
    const result = sayswho();
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('sayswho: no Claude Code sessions found for ');
    expect(result.stderr).toContain('Try "sayswho --all" for every project on this machine, or "sayswho demo".');
    rmSync(join(emptyDir, '.claude'), { recursive: true });
  });

  test('--version and --help', () => {
    expect(sayswho('--version')).toEqual({ status: 0, stdout: '0.1.0\n', stderr: '' });
    const help = sayswho('--help');
    expect(help.status).toBe(0);
    expect(help.stdout).toContain('sayswho demo');
    expect(help.stderr).toBe('');
  });
});
