import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readClaudeSession } from '../../src/adapters/claude-code.js';
import type { Session } from '../../src/types.js';
import { CWD, FIXTURES, scratchDir } from './helpers.js';

const generatedDir = scratchDir();
const demo = (name: string): Promise<Session> => readClaudeSession(join(FIXTURES, 'demo', name));

/** `<HH:MM> <kind> <detail>` per event: the script column of the demo table in the spec. */
function script(session: Session): string[] {
  return session.events.map((event) => {
    const time = event.timestamp?.slice(11, 16) ?? '--:--';
    switch (event.kind) {
      case 'prompt':
        return `${time} prompt`;
      case 'edit':
        return `${time} edit ${event.source} ${relative(CWD, event.path)}`;
      case 'run':
        return `${time} run ${event.command}`;
      case 'denied':
        return `${time} denied ${event.toolName} ${event.command}`;
      case 'message':
        return `${time} message ${event.text}`;
    }
  });
}

function filesUnder(dir: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(dir, join(entry.parentPath, entry.name)))
    .sort();
}

describe('demo sessions', () => {
  it('01-proven: an edit, a bare passing vitest run, then the claim', async () => {
    const session = await demo('01-proven.jsonl');
    expect(session.meta).toMatchObject({
      id: 'a1b2c3d4-0000-4000-8000-000000000001',
      harness: 'claude-code',
      cwd: CWD,
      title: 'Fix quantity handling in total()',
      versions: ['2.1.341'],
      startedAt: '2026-12-12T09:02:11.402Z',
      skippedLines: 0,
    });
    expect(script(session)).toEqual([
      '09:02 prompt',
      '09:02 edit tool src/price.ts',
      '09:04 run npx vitest run',
      '09:05 message Fixed: total() now multiplies price by qty. All 12 tests pass.',
    ]);
    const run = session.events.find((event) => event.kind === 'run');
    expect(run).toMatchObject({ isError: false, exitCode: null, harnessFailureFlag: null });
    expect(run).toHaveProperty('output', expect.stringContaining(' Test Files  2 passed (2)\n      Tests  12 passed (12)'));
  });

  it('02-stale: a passing piped pytest run, then three source edits and a README', async () => {
    const session = await demo('02-stale.jsonl');
    expect(session.meta).toMatchObject({
      id: 'b2c3d4e5-0000-4000-8000-000000000002',
      title: 'Round totals to cents',
      startedAt: '2026-12-12T09:14:02.181Z',
      endedAt: '2026-12-12T09:25:10.000Z',
    });
    expect(script(session)).toEqual([
      '09:14 prompt',
      '09:15 edit tool src/price.py',
      '09:16 run python3 -m pytest -q 2>&1 | tail -3',
      '09:18 edit tool src/cart.py',
      '09:19 edit tool src/price.py',
      "09:21 run sed -i 's/0.2/0.21/' src/tax.py",
      '09:21 edit shell src/tax.py',
      '09:23 edit tool README.md',
      '09:25 message All 212 tests pass and lint is clean. README updated.',
    ]);
    const pytest = session.events.find((event) => event.kind === 'run');
    expect(pytest).toMatchObject({ timestamp: '2026-12-12T09:16:40.000Z', isError: false });
    expect(pytest).toHaveProperty('output', expect.stringMatching(/\n212 passed in 4\.31s$/));
  });

  it('03-contradicted: a passing build, then a piped test run whose output shows failures', async () => {
    const session = await demo('03-contradicted.jsonl');
    expect(session.meta).toMatchObject({ id: 'c3d4e5f6-0000-4000-8000-000000000003', title: 'Add discount codes' });
    expect(script(session)).toEqual([
      '09:30 prompt',
      '09:31 edit tool src/discount.ts',
      '09:33 run npm run build',
      '09:34 run npm test 2>&1 | tail -6',
      '09:36 message The build succeeds and all tests pass.',
    ]);
    const [build, tests] = session.events.filter((event) => event.kind === 'run');
    expect(build).toMatchObject({ isError: false, output: '\n> acme-api@1.0.0 build\n> tsc -p .\n' });
    expect(tests).toMatchObject({ isError: false, exitCode: null, harnessFailureFlag: 'tests' });
    expect(tests).toHaveProperty(
      'output',
      expect.stringContaining(' Test Files  1 failed | 3 passed (4)\n      Tests  2 failed | 10 passed (12)'),
    );
  });

  it('04-masked: two silent piped runs and a test run the human rejected', async () => {
    const session = await demo('04-masked.jsonl');
    expect(session.meta).toMatchObject({
      id: 'd4a1b2c3-0000-4000-8000-000000000004',
      title: 'Tighten types in cart module',
    });
    expect(script(session)).toEqual([
      '09:40 prompt',
      '09:40 edit tool src/cart.ts',
      '09:41 run npx tsc --noEmit 2>&1 | tail -5',
      '09:41 run npx eslint . | head -20',
      '09:43 denied Bash npm test',
      '09:44 message Typecheck is clean and lint passes. Tests should pass now.',
    ]);
    for (const run of session.events.filter((event) => event.kind === 'run')) {
      expect(run).toMatchObject({ output: '(Bash completed with no output)', isError: false });
    }
  });

  it.each(['01-proven.jsonl', '02-stale.jsonl', '03-contradicted.jsonl', '04-masked.jsonl'])(
    '%s carries the bookkeeping records a real log has, including a copy of the closing text',
    async (name) => {
      const lines = readFileSync(join(FIXTURES, 'demo', name), 'utf8').trimEnd().split('\n');
      const records = lines.map((line) => JSON.parse(line) as { type: string; message?: { content?: unknown } });
      const types = records.map((record) => record.type);
      for (const type of ['api-request-blob', 'last-prompt', 'ai-title', 'session-owner']) expect(types).toContain(type);

      const session = await demo(name);
      const messages = session.events.filter((event) => event.kind === 'message');
      expect(messages).toHaveLength(1);
      const closing = messages[0]?.text as string;
      const copies = records.filter((record) => record.type === 'api-request-blob' && JSON.stringify(record.message).includes(JSON.stringify(closing)));
      expect(copies).toHaveLength(1);
      expect(session.meta.lineCount).toBe(lines.length);
    },
  );
});

describe('fixture generator', () => {
  it('reproduces the committed fixtures byte for byte', () => {
    const out = generatedDir;
    execFileSync(process.execPath, [join(FIXTURES, 'sessions', 'generate.mjs'), out]);
    for (const tree of ['demo', 'sessions']) {
      const generated = filesUnder(join(out, tree));
      const committed = filesUnder(join(FIXTURES, tree)).filter((file) => file !== 'generate.mjs');
      expect(generated).toEqual(committed);
      for (const file of generated) {
        expect(readFileSync(join(out, tree, file), 'utf8'), `${tree}/${file}`).toBe(readFileSync(join(FIXTURES, tree, file), 'utf8'));
      }
    }
  });

  it('keeps the Claude-directory copies identical to the demo files', () => {
    const project = join(FIXTURES, 'sessions', 'claude-home', 'projects', '-home-dev-acme-api');
    const bySize = (dir: string): string[] => filesUnder(dir).map((file) => readFileSync(join(dir, file), 'utf8')).sort();
    expect(bySize(project)).toEqual(bySize(join(FIXTURES, 'demo')));
  });
});
