import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { SayswhoError } from '../../src/errors.js';
import type { CliIo, DiscoverQuery, OutputDocument, RenderOptions, SessionFile, SessionReport, Verdict } from '../../src/types.js';

// The CLI is tested alone: discovery, the pipeline, redaction and the renderers are scripted, so these tests
// cover only what cli.ts owns (flags, scope, errors, exit codes, colour, progress, --out, the document).
const scripted = vi.hoisted(() => ({
  discoverSessions: vi.fn(),
  analyzeFile: vi.fn(),
  demoSessionPaths: vi.fn(),
}));

vi.mock('../../src/adapters/discover.js', () => ({
  encodeProjectFolder: (cwd: string) => cwd.replace(/[^A-Za-z0-9]/g, '-'),
  claudeProjectsDir: (env: NodeJS.ProcessEnv, override?: string) => `${override ?? env.CLAUDE_CONFIG_DIR ?? '/home/dev/.claude'}/projects`,
  discoverSessions: scripted.discoverSessions,
}));
vi.mock('../../src/pipeline.js', () => ({ analyzeFile: scripted.analyzeFile }));
vi.mock('../../src/demo.js', () => ({ demoSessionPaths: scripted.demoSessionPaths }));
vi.mock('../../src/redact.js', () => ({ redactDocument: (document: OutputDocument) => ({ ...document, redacted: true }) }));
vi.mock('../../src/report/terminal.js', () => ({
  renderTerminal: (document: OutputDocument, options: RenderOptions) => `terminal ${JSON.stringify({ options, document })}\n`,
}));
vi.mock('../../src/report/json.js', () => ({ renderJson: (document: OutputDocument) => `json ${JSON.stringify(document)}\n` }));
vi.mock('../../src/report/markdown.js', () => ({ renderMarkdown: (document: OutputDocument) => `markdown ${JSON.stringify(document)}\n` }));
vi.mock('../../src/report/html.js', () => ({ renderHtml: (document: OutputDocument) => `html ${JSON.stringify(document)}\n` }));

const { main } = await import('../../src/cli.js');

const PROJECTS = '/home/dev/.claude/projects';
const scratch = mkdtempSync(join(tmpdir(), 'sayswho-cli-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

function report(id: string, verdicts: Verdict[], startedAt: string | null = '2026-12-12T09:00:00.000Z'): SessionReport {
  const totals = { PROVEN: 0, STALE: 0, CONTRADICTED: 0, UNPROVEN: 0 };
  for (const verdict of verdicts) totals[verdict] += 1;
  return {
    session: {
      id,
      path: `${PROJECTS}/-home-dev-acme-api/${id}.jsonl`,
      harness: 'claude-code',
      cwd: '/home/dev/acme-api',
      title: `Session ${id}`,
      versions: ['2.1.341'],
      startedAt,
      endedAt: startedAt,
      lineCount: 10,
      skippedLines: 0,
    },
    claims: verdicts.map((verdict, index) => ({
      id: `${id}:9:${index}`,
      kind: 'tests',
      sentence: 'All tests pass.',
      patternId: 'tests.all-pass',
      seq: 9,
      timestamp: startedAt,
      verdict,
      reason: verdict === 'PROVEN' ? 'passing-run-after-last-edit' : verdict === 'STALE' ? 'edits-after-passing-run' : verdict === 'CONTRADICTED' ? 'last-run-failed' : 'no-matching-run',
      explanation: '',
      run: null,
      editsAfter: [],
    })),
    runs: [],
    edits: [],
    prompts: [{ seq: 0, timestamp: startedAt }],
    totals,
  };
}

const file = (id: string): SessionFile => ({
  path: `${PROJECTS}/-home-dev-acme-api/${id}.jsonl`,
  sessionId: id,
  projectFolder: '-home-dev-acme-api',
  mtimeMs: 0,
  sizeBytes: 100,
});

interface Result {
  code: number;
  stdout: string;
  stderr: string;
  stderrWrites: string[];
}

async function cli(argv: string[], overrides: Partial<CliIo> = {}): Promise<Result> {
  const out: string[] = [];
  const err: string[] = [];
  const code = await main(argv, {
    stdout: (text) => void out.push(text),
    stderr: (text) => void err.push(text),
    env: {},
    cwd: '/home/dev/acme-api',
    isTTY: false,
    stderrIsTTY: false,
    columns: 100,
    now: () => new Date('2026-12-12T12:00:00.000Z'),
    ...overrides,
  });
  return { code, stdout: out.join(''), stderr: err.join(''), stderrWrites: err };
}

const documentOf = (stdout: string): OutputDocument => {
  const parsed = JSON.parse(stdout.slice(stdout.indexOf('{'))) as OutputDocument | { document: OutputDocument };
  return 'document' in parsed ? parsed.document : parsed;
};
const lastQuery = (): DiscoverQuery => scripted.discoverSessions.mock.lastCall?.[0] as DiscoverQuery;

beforeEach(() => {
  scripted.discoverSessions.mockReset().mockResolvedValue([file('newest'), file('older')]);
  scripted.analyzeFile.mockReset().mockImplementation(async (path: string) => report(path.split('/').pop()!.replace(/\.jsonl?$/, ''), ['PROVEN']));
  scripted.demoSessionPaths.mockReset().mockReturnValue(['/pkg/fixtures/demo/01-proven.jsonl', '/pkg/fixtures/demo/02-stale.jsonl']);
});

describe('help and version', () => {
  test('--version prints the version and nothing else', async () => {
    expect(await cli(['--version'])).toMatchObject({ code: 0, stdout: '0.1.0\n', stderr: '' });
    expect(await cli(['-V'])).toMatchObject({ code: 0, stdout: '0.1.0\n', stderr: '' });
  });

  test('--help goes to stdout, names every flag and exits 0', async () => {
    for (const flag of ['-h', '--help']) {
      const result = await cli([flag]);
      expect(result).toMatchObject({ code: 0, stderr: '' });
      for (const name of ['--all', '--since', '--session', '--input', '--project', '--claude-dir', '--format', '--json', '--out', '--redact', '--fail-on', '--no-color', '--version', 'demo']) {
        expect(result.stdout).toContain(name);
      }
    }
    expect(scripted.discoverSessions).not.toHaveBeenCalled();
  });

  test('a lone "help" is --help, and no help line is wider than 80 columns', async () => {
    const result = await cli(['help']);
    expect(result).toMatchObject({ code: 0, stderr: '' });
    expect(result.stdout).toBe((await cli(['--help'])).stdout);
    expect(result.stdout.split('\n').filter((line) => line.length > 80)).toEqual([]);
  });
});

describe('scope and mode', () => {
  test('default: ledger for the newest session of the current directory', async () => {
    const result = await cli(['--json']);
    expect(result.code).toBe(0);
    expect(lastQuery()).toEqual({ projectsDir: PROJECTS, projectDir: '/home/dev/acme-api', sinceMs: null });
    expect(scripted.analyzeFile.mock.calls).toEqual([[file('newest').path, 'claude-code']]);
    expect(documentOf(result.stdout)).toMatchObject({ tool: 'sayswho', version: '0.1.0', schema: 1, mode: 'ledger', redacted: false, card: null });
    expect(documentOf(result.stdout).sessions.map((item) => item.session.id)).toEqual(['newest']);
    expect(Object.keys(documentOf(result.stdout))).toEqual(['tool', 'version', 'schema', 'mode', 'redacted', 'sessions', 'card']);
  });

  test('--project and --claude-dir steer discovery; a relative --project resolves against cwd', async () => {
    await cli(['--project', '../other', '--claude-dir=/srv/claude']);
    expect(lastQuery()).toEqual({ projectsDir: '/srv/claude/projects', projectDir: '/home/dev/other', sinceMs: null });
  });

  test('CLAUDE_CONFIG_DIR reaches claudeProjectsDir through io.env', async () => {
    await cli([], { env: { CLAUDE_CONFIG_DIR: '/etc/claude' } });
    expect(lastQuery().projectsDir).toBe('/etc/claude/projects');
  });

  test('--all: card over every project, sessions with claims only, newest first', async () => {
    scripted.discoverSessions.mockResolvedValue([file('a'), file('b'), file('c'), file('d')]);
    const reports: Record<string, SessionReport> = {
      a: report('a', ['PROVEN'], '2026-12-10T09:00:00.000Z'),
      b: report('b', [], '2026-12-13T09:00:00.000Z'),
      c: report('c', ['STALE', 'UNPROVEN'], '2026-12-12T09:00:00.000Z'),
      d: report('d', ['PROVEN'], null),
    };
    scripted.analyzeFile.mockImplementation(async (path: string) => reports[path.split('/').pop()!.replace('.jsonl', '')]);
    const result = await cli(['--all', '--format', 'json']);
    expect(result.code).toBe(0);
    expect(lastQuery()).toEqual({ projectsDir: PROJECTS, projectDir: null, sinceMs: null });
    const document = documentOf(result.stdout);
    expect(document.mode).toBe('card');
    expect(document.sessions.map((item) => item.session.id)).toEqual(['c', 'a', 'd']);
    expect(document.card).toMatchObject({ sessionsScanned: 4, sessionsWithClaims: 3, claims: 4, totals: { PROVEN: 2, STALE: 1, CONTRADICTED: 0, UNPROVEN: 1 } });
  });

  test('--since alone: card for the current directory; relative and dated forms', async () => {
    await cli(['--since', '7d']);
    expect(lastQuery()).toEqual({ projectsDir: PROJECTS, projectDir: '/home/dev/acme-api', sinceMs: Date.parse('2026-12-05T12:00:00.000Z') });
    await cli(['--since=36h', '--all']);
    expect(lastQuery()).toEqual({ projectsDir: PROJECTS, projectDir: null, sinceMs: Date.parse('2026-12-11T00:00:00.000Z') });
    await cli(['--since', '2026-12-01']);
    expect(lastQuery().sinceMs).toBe(new Date(2026, 11, 1).getTime());
  });

  test('--session and --input read the named file as a ledger', async () => {
    const session = await cli(['--session', 'logs/abc.jsonl', '--json']);
    expect(scripted.analyzeFile.mock.lastCall).toEqual(['/home/dev/acme-api/logs/abc.jsonl', 'claude-code']);
    expect(documentOf(session.stdout)).toMatchObject({ mode: 'ledger', card: null });
    await cli(['--input=/data/run.json']);
    expect(scripted.analyzeFile.mock.lastCall).toEqual(['/data/run.json', 'generic']);
    expect(scripted.discoverSessions).not.toHaveBeenCalled();
  });

  describe('--session with an id from the report card', () => {
    const ids = ['d4a1b2c3-0000-4000-8000-000000000004', 'd4ffffff-0000-4000-8000-000000000005', 'c3d4e5f6-0000-4000-8000-000000000003'];
    beforeEach(() => {
      scripted.discoverSessions.mockResolvedValue(ids.map(file));
    });

    test('a unique prefix or the full id reads that session, across every project', async () => {
      for (const given of ['d4a1b2c3', 'c3', ids[0]!]) {
        expect((await cli(['--session', given, '--claude-dir', '/elsewhere'])).code).toBe(0);
        const expected = ids.find((id) => id.startsWith(given))!;
        expect(scripted.analyzeFile.mock.lastCall).toEqual([file(expected).path, 'claude-code']);
        expect(lastQuery()).toEqual({ projectsDir: '/elsewhere/projects', projectDir: null, sinceMs: null });
      }
    });

    test('an existing file wins over an id, and a path is never looked up', async () => {
      await cli(['--session', 'd4a1b2c3'], { cwd: scratch.slice(0, scratch.lastIndexOf('/')) });
      await cli(['--session', scratch.slice(scratch.lastIndexOf('/') + 1)], { cwd: scratch.slice(0, scratch.lastIndexOf('/')) });
      expect(scripted.analyzeFile.mock.lastCall).toEqual([scratch, 'claude-code']);
      await cli(['--session', 'logs/d4a1b2c3']);
      expect(scripted.analyzeFile.mock.lastCall).toEqual(['/home/dev/acme-api/logs/d4a1b2c3', 'claude-code']);
      expect(scripted.discoverSessions).toHaveBeenCalledTimes(1);
    });

    test('no match: exit 2 and where it looked', async () => {
      expect(await cli(['--session', 'beef'])).toMatchObject({
        code: 2,
        stdout: '',
        stderr:
          'sayswho: no file and no session id starting with "beef"\n' +
          `  Looked in /home/dev/acme-api and ${PROJECTS}. Pass a .jsonl path, or a session id from "sayswho --all".\n`,
      });
      expect(scripted.analyzeFile).not.toHaveBeenCalled();
    });

    test('several matches: exit 2 and the candidates', async () => {
      expect(await cli(['--session', 'd4'])).toMatchObject({
        code: 2,
        stdout: '',
        stderr:
          'sayswho: session id "d4" matches 2 sessions\n' +
          '  Give more of the id, or the file:\n' +
          `  ${ids[0]}  ${file(ids[0]!).path}\n` +
          `  ${ids[1]}  ${file(ids[1]!).path}\n`,
      });
      expect(scripted.analyzeFile).not.toHaveBeenCalled();
    });

    test('without a Claude directory the value is reported as a file', async () => {
      scripted.discoverSessions.mockRejectedValue(new SayswhoError('not-found', 'no Claude Code logs at /x'));
      await cli(['--session', 'd4a1b2c3']);
      expect(scripted.analyzeFile.mock.lastCall).toEqual(['/home/dev/acme-api/d4a1b2c3', 'claude-code']);
    });
  });

  test('demo: ledger mode, the bundled sessions in file-name order, card set', async () => {
    const result = await cli(['demo', '--json']);
    expect(result.code).toBe(0);
    expect(scripted.analyzeFile.mock.calls).toEqual([
      ['/pkg/fixtures/demo/01-proven.jsonl', 'claude-code'],
      ['/pkg/fixtures/demo/02-stale.jsonl', 'claude-code'],
    ]);
    const document = documentOf(result.stdout);
    expect(document.mode).toBe('ledger');
    expect(document.sessions.map((item) => item.session.id)).toEqual(['01-proven', '02-stale']);
    expect(document.card).toMatchObject({ sessionsScanned: 2, claims: 2 });
    expect(scripted.discoverSessions).not.toHaveBeenCalled();
  });

  test('a lone "help" is --help, and no help line is wider than 80 columns', async () => {
    const result = await cli(['help']);
    expect(result).toMatchObject({ code: 0, stderr: '' });
    expect(result.stdout).toBe((await cli(['--help'])).stdout);
    expect(result.stdout.split('\n').filter((line) => line.length > 80)).toEqual([]);
  });
});

describe('usage errors', () => {
  const cases: [string[], string][] = [
    [['--bogus'], 'sayswho: unknown option --bogus\n'],
    [['-x'], 'sayswho: unknown option -x\n'],
    [['--bogus=1'], 'sayswho: unknown option --bogus\n'],
    [['report'], 'sayswho: unexpected argument "report"\n'],
    [['--session'], 'sayswho: --session needs a value\n'],
    [['--out', '--all'], 'sayswho: --out needs a value\n'],
    [['-o'], 'sayswho: -o needs a value\n'],
    [['--format='], 'sayswho: --format needs a value\n'],
    [['--all=yes'], 'sayswho: --all takes no value\n'],
    [['--format', 'json', '--format', 'html'], 'sayswho: --format was given more than once\n'],
    [['--format', 'pdf'], 'sayswho: invalid --format value "pdf"\n'],
    [['--json', '--format', 'markdown'], 'sayswho: --json and --format markdown ask for different formats\n'],
    [['--since', 'yesterday'], 'sayswho: invalid --since value "yesterday"\n'],
    [['--since', '2026-02-31'], 'sayswho: invalid --since value "2026-02-31"\n'],
    [['--since', '7w'], 'sayswho: invalid --since value "7w"\n'],
    [['--fail-on', 'proven'], 'sayswho: invalid --fail-on value "proven"\n'],
    [['--fail-on', 'stale,,unproven'], 'sayswho: invalid --fail-on value "stale,,unproven"\n'],
    [['--session', 'a.jsonl', '--all'], 'sayswho: --session and --all cannot be used together\n'],
    [['--input', 'a.json', '--session', 'a.jsonl'], 'sayswho: --session and --input cannot be used together\n'],
    [['--all', '--input', 'a.json'], 'sayswho: --input and --all cannot be used together\n'],
    [['--since', '7d', '--session', 'a.jsonl'], 'sayswho: --since cannot be used with --session\n'],
    [['--since', '7d', '--input', 'a.json'], 'sayswho: --since cannot be used with --input\n'],
    [['demo', '--all'], 'sayswho: demo does not take --all\n'],
    [['demo', '--session', 'a.jsonl'], 'sayswho: demo does not take --session\n'],
    [['demo', '--input', 'a.json'], 'sayswho: demo does not take --input\n'],
    [['demo', '--since', '7d'], 'sayswho: demo does not take --since\n'],
    [['demo', '--project', '.'], 'sayswho: demo does not take --project\n'],
    [['demo', '--claude-dir', '/x'], 'sayswho: demo does not take --claude-dir\n'],
    [['demo', 'demo'], 'sayswho: unexpected argument "demo"\n'],
  ];
  test.each(cases)('%j', async (argv, firstLine) => {
    const result = await cli(argv);
    expect(result.code).toBe(2);
    expect(result.stdout).toBe('');
    expect(result.stderr.startsWith(firstLine)).toBe(true);
    expect(result.stderr.split('\n')[1]).toMatch(/^ {2}\S/);
    expect(scripted.analyzeFile).not.toHaveBeenCalled();
  });

  test('an unknown flag points at --help', async () => {
    expect((await cli(['--bogus'])).stderr).toBe('sayswho: unknown option --bogus\n  Run "sayswho --help" for usage.\n');
  });

  test('HTML to a terminal needs --out; piped HTML goes to stdout', async () => {
    const onTerminal = await cli(['--format', 'html'], { isTTY: true });
    expect(onTerminal.code).toBe(2);
    expect(onTerminal.stderr.startsWith('sayswho: HTML needs a destination: add --out report.html\n')).toBe(true);
    const piped = await cli(['--format', 'html']);
    expect(piped.code).toBe(0);
    expect(piped.stdout.startsWith('html ')).toBe(true);
  });
});

describe('input errors', () => {
  test('no sessions for the current directory', async () => {
    scripted.discoverSessions.mockResolvedValue([]);
    expect(await cli([])).toMatchObject({
      code: 2,
      stdout: '',
      stderr:
        'sayswho: no Claude Code sessions found for /home/dev/acme-api\n' +
        `  Looked in ${join(PROJECTS, '-home-dev-acme-api')}. Try "sayswho --all" for every project on this machine, or "sayswho demo".\n`,
    });
  });

  test('a subdirectory of a project with sessions is pointed at the project', async () => {
    scripted.discoverSessions.mockImplementation((query: { projectDir: string | null }) =>
      Promise.resolve(query.projectDir === '/home/dev' ? [{ path: '/x.jsonl' }] : []),
    );
    const result = await cli([]);
    expect(result.code).toBe(2);
    expect(result.stderr).toContain('There are sessions for /home/dev: run "sayswho --project /home/dev".');
    expect(result.stderr).not.toContain('--all');
  });

  test('a missing projects directory is reported as discovery reports it', async () => {
    scripted.discoverSessions.mockRejectedValue(
      new SayswhoError('not-found', `no Claude Code logs at ${PROJECTS}`, 'Pass --claude-dir if your Claude directory is elsewhere, or try "sayswho demo".'),
    );
    expect(await cli(['--all'])).toMatchObject({
      code: 2,
      stderr: `sayswho: no Claude Code logs at ${PROJECTS}\n  Pass --claude-dir if your Claude directory is elsewhere, or try "sayswho demo".\n`,
    });
  });

  test('--all and --since that match nothing name the directory and the instant', async () => {
    scripted.discoverSessions.mockResolvedValue([]);
    expect((await cli(['--all'])).stderr).toBe(`sayswho: no sessions matched\n  Looked in ${PROJECTS}. Try "sayswho demo".\n`);
    const since = await cli(['--since', '2100-01-01']);
    expect(since.code).toBe(2);
    expect(since.stderr).toBe(
      `sayswho: no sessions matched\n  Looked in ${join(PROJECTS, '-home-dev-acme-api')} for sessions modified at or after 2100-01-01 00:00. Try an earlier --since, or "sayswho demo".\n`,
    );
  });

  test('an unreadable --session file: the reader message, no hint line', async () => {
    scripted.analyzeFile.mockRejectedValue(new SayswhoError('input', 'cannot read /home/dev/acme-api/nope.jsonl: ENOENT: no such file or directory'));
    expect(await cli(['--session', 'nope.jsonl'])).toMatchObject({
      code: 2,
      stdout: '',
      stderr: 'sayswho: cannot read /home/dev/acme-api/nope.jsonl: ENOENT: no such file or directory\n',
    });
  });

  test('a session log given to --input: the hint names --session', async () => {
    scripted.analyzeFile.mockRejectedValue(new SayswhoError('input', 'log.jsonl is not a sayswho transcript: not valid JSON', 'See docs/generic-input.md.'));
    expect((await cli(['--input', 'log.jsonl'])).stderr).toBe(
      'sayswho: log.jsonl is not a sayswho transcript: not valid JSON\n  This looks like a Claude Code session log; pass it with --session log.jsonl\n',
    );
  });

  test('an invalid generic transcript keeps the documentation hint', async () => {
    scripted.analyzeFile.mockRejectedValue(new SayswhoError('input', 'run.json is not a sayswho transcript: events[2].command is missing', 'See docs/generic-input.md.'));
    expect((await cli(['--input', 'run.json'])).stderr).toBe(
      'sayswho: run.json is not a sayswho transcript: events[2].command is missing\n  See docs/generic-input.md.\n',
    );
  });

  test('a generic transcript given to --session: the hint names --input', async () => {
    const empty = report('run', []);
    scripted.analyzeFile.mockResolvedValue({ ...empty, prompts: [], session: { ...empty.session, cwd: null, versions: [], startedAt: null, endedAt: null } });
    expect(await cli(['--session', 'run.json'])).toMatchObject({
      code: 2,
      stderr: 'sayswho: cannot read run.json: it holds no Claude Code session records\n  If it is a generic JSON transcript, pass it with --input run.json\n',
    });
  });

  test('a .jsonl with no session records is rejected unless the file is empty', async () => {
    const empty = report('run', []);
    scripted.analyzeFile.mockResolvedValue({ ...empty, prompts: [], session: { ...empty.session, cwd: null, versions: [], startedAt: null, endedAt: null } });
    const other = join(scratch, 'other.jsonl');
    writeFileSync(other, '{"level":"info","msg":"All tests pass."}\n');
    expect(await cli(['--session', other, '--fail-on', 'stale,contradicted,unproven'])).toMatchObject({
      code: 2,
      stdout: '',
      stderr: `sayswho: cannot read ${other}: it holds no Claude Code session records\n  A Claude Code log has user and assistant records with a sessionId; this file has none.\n`,
    });
    const zeroBytes = join(scratch, 'empty.jsonl');
    writeFileSync(zeroBytes, '');
    expect(await cli(['--session', zeroBytes])).toMatchObject({ code: 0, stderr: '' });
  });

  test('a stray file argument: the hint is the exact command to run', async () => {
    expect((await cli(['logs/abc.jsonl'])).stderr).toBe(
      'sayswho: unexpected argument "logs/abc.jsonl"\n  To read a session file: sayswho --session logs/abc.jsonl\n',
    );
    expect((await cli(['run.json'])).stderr).toBe('sayswho: unexpected argument "run.json"\n  To read a generic JSON transcript: sayswho --input run.json\n');
    expect((await cli([scratch])).stderr).toBe(`sayswho: unexpected argument "${scratch}"\n  To read a session file: sayswho --session ${scratch}\n`);
    expect(await cli(['report'])).toMatchObject({
      code: 2,
      stderr: 'sayswho: unexpected argument "report"\n  The only command is "demo". Run "sayswho --help" for usage.\n',
    });
    expect((await cli(['help', '--all'])).stderr).toContain('unexpected argument "help"');
  });

  test('an internal error is not swallowed', async () => {
    scripted.analyzeFile.mockRejectedValue(new TypeError('boom'));
    await expect(cli(['--session', 'a.jsonl'])).rejects.toThrow('boom');
  });
});

describe('report card scan', () => {
  test('an unreadable session is skipped, listed and reported on stderr', async () => {
    scripted.analyzeFile.mockImplementation(async (path: string) => {
      if (path.endsWith('older.jsonl')) throw new SayswhoError('input', `cannot read ${path}: EACCES: permission denied`);
      return report('newest', ['PROVEN']);
    });
    const result = await cli(['--all', '--json']);
    expect(result.code).toBe(0);
    expect(result.stderr).toBe(`sayswho: skipped ${file('older').path}: cannot read ${file('older').path}: EACCES: permission denied\n`);
    expect(documentOf(result.stdout).card).toMatchObject({
      sessionsScanned: 2,
      unreadable: [{ path: file('older').path, message: `cannot read ${file('older').path}: EACCES: permission denied` }],
    });
  });

  test('no progress when stderr is not a terminal', async () => {
    expect((await cli(['--all'])).stderr).toBe('');
  });

  test('progress on a terminal: throttled to one write per 100 ms, cleared before the report', async () => {
    scripted.discoverSessions.mockResolvedValue(['a', 'b', 'c', 'd'].map(file));
    const clock = [0, 40, 99, 100, 250];
    const result = await cli(['--all'], { stderrIsTTY: true, now: () => new Date(clock.shift() ?? 1_000) });
    expect(result.stderrWrites).toEqual(['\rscanning 1/4 sessions', '\rscanning 4/4 sessions', '\r\x1b[K']);
    expect(result.stdout.startsWith('terminal ')).toBe(true);
  });

  test('no progress in ledger mode, even on a terminal', async () => {
    expect((await cli([], { stderrIsTTY: true })).stderr).toBe('');
  });
});

describe('--fail-on', () => {
  test.each([
    [['PROVEN', 'STALE'], 'stale', 1],
    [['PROVEN', 'STALE'], 'contradicted,unproven', 0],
    [['CONTRADICTED'], 'Stale, CONTRADICTED', 1],
    [['UNPROVEN'], 'unproven', 1],
    [['PROVEN'], 'stale,contradicted,unproven', 0],
    [[], 'stale,contradicted,unproven', 0],
  ] as [Verdict[], string, number][])('claims %j with --fail-on %s exit %i', async (verdicts, value, code) => {
    scripted.analyzeFile.mockResolvedValue(report('s', verdicts));
    const result = await cli(['--session', 's.jsonl', '--fail-on', value]);
    expect(result.code).toBe(code);
    expect(result.stdout.startsWith('terminal ')).toBe(true);
  });

  test('covers every session of a report card', async () => {
    scripted.analyzeFile.mockImplementation(async (path: string) => report('x', path.endsWith('older.jsonl') ? ['CONTRADICTED'] : ['PROVEN']));
    expect((await cli(['--all', '--fail-on=contradicted'])).code).toBe(1);
    expect((await cli(['--all', '--fail-on=stale'])).code).toBe(0);
  });
});

describe('output', () => {
  test.each([
    [['--format', 'terminal'], 'terminal '],
    [[], 'terminal '],
    [['--json'], 'json '],
    [['--format=json'], 'json '],
    [['--format', 'markdown'], 'markdown '],
    [['--format', 'HTML'], 'html '],
  ] as [string[], string][])('%j dispatches to its renderer', async (argv, prefix) => {
    expect((await cli(argv)).stdout.startsWith(prefix)).toBe(true);
  });

  test('--redact passes the document through redaction before rendering', async () => {
    expect(documentOf((await cli(['--json'])).stdout).redacted).toBe(false);
    expect(documentOf((await cli(['--json', '--redact'])).stdout).redacted).toBe(true);
  });

  test('--out writes the file, prints nothing to stdout and says so on stderr', async () => {
    const target = join(scratch, 'report.json');
    const result = await cli(['--json', '-o', target]);
    expect(result).toMatchObject({ code: 0, stdout: '', stderr: `Wrote ${target}\n` });
    expect(readFileSync(target, 'utf8').startsWith('json {')).toBe(true);
    await cli(['--format', 'markdown', `--out=${target}`]);
    expect(readFileSync(target, 'utf8').startsWith('markdown {')).toBe(true);
  });

  test('a relative --out resolves against cwd; HTML with --out is fine on a terminal', async () => {
    const result = await cli(['--format', 'html', '--out', 'timeline.html'], { cwd: scratch, isTTY: true });
    expect(result).toMatchObject({ code: 0, stdout: '', stderr: 'Wrote timeline.html\n' });
    expect(readFileSync(join(scratch, 'timeline.html'), 'utf8').startsWith('html {')).toBe(true);
  });

  test('--out into a missing directory fails before any session is read', async () => {
    const target = join(scratch, 'missing', 'report.json');
    const result = await cli(['--json', '--out', target]);
    expect(result.code).toBe(2);
    expect(result.stderr).toBe(
      `sayswho: cannot write ${target}: the directory ${join(scratch, 'missing')} does not exist\n  Create it first; sayswho does not create directories.\n`,
    );
    expect(scripted.discoverSessions).not.toHaveBeenCalled();
  });

  test('--out onto a directory reports the system message', async () => {
    const result = await cli(['--json', '--out', scratch]);
    expect(result.code).toBe(2);
    expect(result.stderr).toMatch(new RegExp(`^sayswho: cannot write ${scratch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}: .*EISDIR`));
  });
});

describe('colour and width', () => {
  const options = async (argv: string[], overrides: Partial<CliIo>): Promise<RenderOptions> =>
    (JSON.parse((await cli(argv, overrides)).stdout.slice('terminal '.length)) as { options: RenderOptions }).options;

  test.each([
    ['terminal, no overrides', [], { isTTY: true }, true],
    ['piped', [], { isTTY: false }, false],
    ['NO_COLOR set', [], { isTTY: true, env: { NO_COLOR: '1' } }, false],
    ['NO_COLOR empty counts as unset', [], { isTTY: true, env: { NO_COLOR: '' } }, true],
    ['--no-color', ['--no-color'], { isTTY: true }, false],
    ['FORCE_COLOR forces it when piped', [], { isTTY: false, env: { FORCE_COLOR: '1' } }, true],
    ['FORCE_COLOR beats NO_COLOR', [], { isTTY: false, env: { FORCE_COLOR: '1', NO_COLOR: '1' } }, true],
    ['FORCE_COLOR=0 forces nothing', [], { isTTY: false, env: { FORCE_COLOR: '0' } }, false],
    ['FORCE_COLOR empty forces nothing', [], { isTTY: false, env: { FORCE_COLOR: '' } }, false],
    ['--no-color beats FORCE_COLOR', ['--no-color'], { isTTY: true, env: { FORCE_COLOR: '1' } }, false],
  ] as [string, string[], Partial<CliIo>, boolean][])('%s', async (_name, argv, overrides, color) => {
    expect((await options(argv, overrides)).color).toBe(color);
  });

  test('a report written with --out is not coloured', async () => {
    const target = join(scratch, 'plain.txt');
    await cli(['--out', target], { isTTY: true });
    expect((JSON.parse(readFileSync(target, 'utf8').slice('terminal '.length)) as { options: RenderOptions }).options.color).toBe(false);
  });

  test('width comes from io.columns, with 80 as the floor for a missing value', async () => {
    expect((await options([], { columns: 132 })).width).toBe(132);
    expect((await options([], { columns: 0 })).width).toBe(80);
    expect((await options([], { columns: Number.NaN })).width).toBe(80);
  });
});
