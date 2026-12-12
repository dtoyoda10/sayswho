import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readGenericSession } from '../../src/adapters/generic.js';
import { SayswhoError } from '../../src/errors.js';
import { CWD, FIXTURES, scratchDir } from './helpers.js';

const dir = scratchDir();
let fileCount = 0;

function write(document: unknown): string {
  const path = join(dir, `input-${fileCount++}.json`);
  writeFileSync(path, typeof document === 'string' ? document : JSON.stringify(document));
  return path;
}

async function failure(document: unknown): Promise<SayswhoError> {
  const path = write(document);
  const error = await readGenericSession(path).catch((caught: unknown) => caught);
  expect(error).toBeInstanceOf(SayswhoError);
  const typed = error as SayswhoError;
  expect(typed.code).toBe('input');
  expect(typed.message.startsWith(`${path} is not a sayswho transcript: `)).toBe(true);
  return typed;
}

const base = (events: unknown[]) => ({ sayswho: 1, session: { id: 'run-42', cwd: CWD }, events });

describe('readGenericSession', () => {
  it('reads the documented example', async () => {
    const path = join(FIXTURES, 'sessions', 'generic.json');
    const session = await readGenericSession(path);
    expect(session.meta).toEqual({
      id: 'run-42',
      path,
      harness: 'generic',
      cwd: CWD,
      title: 'Round totals',
      versions: [],
      startedAt: '2026-12-12T09:14:02.000Z',
      endedAt: '2026-12-12T09:17:00.000Z',
      lineCount: 4,
      skippedLines: 0,
    });
    expect(session.events.map((event) => `${event.seq}:${event.kind}`)).toEqual(['0:prompt', '1:edit', '2:run', '3:message']);
    expect(session.events[1]).toMatchObject({ path: `${CWD}/src/price.ts`, source: 'tool' });
    expect(session.events[2]).toMatchObject({
      command: 'npm test',
      cwd: CWD,
      isError: false,
      exitCode: null,
      exitStatusRecorded: true,
      background: false,
    });
    expect(session.events[2]).toHaveProperty('output', expect.stringContaining('Tests  12 passed (12)'));
    expect(session.events[3]).toMatchObject({ text: 'All tests pass.', timestamp: '2026-12-12T09:17:00.000Z' });
  });

  it('maps exit codes, defaults and optional fields', async () => {
    const session = await readGenericSession(
      write({
        sayswho: 1,
        session: { id: 'bare' },
        events: [
          { type: 'run', command: 'npm test', exitCode: 2, output: 'boom' },
          { type: 'run', command: 'npm run lint' },
          { type: 'run', command: 'npm run build', exitCode: null, background: true },
          { type: 'edit', path: 'src/a.ts' },
          { type: 'message', text: 'Working on it.' },
          { type: 'message', text: 'Lint is clean.', final: true },
          { type: 'note', anything: 1 },
        ],
      }),
    );
    expect(session.meta).toMatchObject({ cwd: null, title: null, startedAt: null, endedAt: null, lineCount: 7 });
    expect(session.events.map((event) => `${event.seq}:${event.kind}`)).toEqual(['0:run', '1:run', '2:run', '3:edit', '5:message']);
    expect(session.events[0]).toMatchObject({ isError: true, exitCode: 2, exitStatusRecorded: true, output: 'boom', timestamp: null });
    expect(session.events[1]).toMatchObject({ isError: false, exitCode: null, exitStatusRecorded: false, output: '' });
    expect(session.events[2]).toMatchObject({ exitStatusRecorded: false, background: true });
    expect(session.events[3]).toMatchObject({ path: 'src/a.ts' });
  });

  it.each<[string, unknown, string]>([
    ['invalid JSON', '{"sayswho": 1,', 'it is not a single JSON document'],
    ['a non-object document', [1, 2], 'the document must be a JSON object, found an array'],
    ['a missing version marker', { session: { id: 'x' }, events: [] }, '"sayswho" must be 1, found missing'],
    ['an unknown version', { sayswho: 2, session: { id: 'x' }, events: [] }, '"sayswho" must be 1, found 2'],
    ['a missing session', { sayswho: 1, events: [] }, '"session" must be an object, found missing'],
    ['a missing session id', { sayswho: 1, session: {}, events: [] }, 'session.id must be a non-empty string, found missing'],
    ['a non-string cwd', { sayswho: 1, session: { id: 'x', cwd: 5 }, events: [] }, 'session.cwd must be a string, found 5'],
    ['a non-string title', { sayswho: 1, session: { id: 'x', title: [] }, events: [] }, 'session.title must be a string, found an array'],
    ['missing events', { sayswho: 1, session: { id: 'x' } }, '"events" must be an array, found missing'],
    ['a non-object event', base(['run']), 'events[0] must be an object, found "run"'],
    ['an event without a type', base([{ type: 'prompt' }, { command: 'npm test' }]), 'events[1].type must be a string, found missing'],
    ['a bad timestamp', base([{ type: 'prompt', timestamp: 'yesterday' }]), 'events[0].timestamp must be an ISO 8601 date string, found "yesterday"'],
    ['an edit without a path', base([{ type: 'edit' }]), 'events[0].path must be a string, found missing'],
    ['an edit with an empty path', base([{ type: 'edit', path: '' }]), 'events[0].path must not be empty'],
    ['a run without a command', base([{ type: 'prompt' }, { type: 'run' }]), 'events[1].command must be a string, found missing'],
    ['a run with non-string output', base([{ type: 'run', command: 'x', output: 3 }]), 'events[0].output must be a string, found 3'],
    ['a fractional exit code', base([{ type: 'run', command: 'x', exitCode: 1.5 }]), 'events[0].exitCode must be an integer or null, found 1.5'],
    ['a string exit code', base([{ type: 'run', command: 'x', exitCode: '0' }]), 'events[0].exitCode must be an integer or null, found "0"'],
    ['a non-boolean background', base([{ type: 'run', command: 'x', background: 'yes' }]), 'events[0].background must be a boolean, found "yes"'],
    ['a message without text', base([{ type: 'message', final: true }]), 'events[0].text must be a string, found missing'],
    ['a non-boolean final', base([{ type: 'message', text: 'x', final: 1 }]), 'events[0].final must be a boolean, found 1'],
  ])('rejects %s', async (_label, document, reason) => {
    const error = await failure(document);
    expect(error.message.endsWith(`: ${reason}`)).toBe(true);
    expect(error.hint).toBe('See docs/generic-input.md.');
  });

  it('points a Claude Code session log at --session', async () => {
    const jsonl = await failure('{"type":"session-owner","sessionId":"s"}\n{"type":"ai-title","aiTitle":"t"}\n');
    expect(jsonl.hint).toContain('--session');
    const single = await failure('{"type":"session-owner","sessionId":"s"}\n');
    expect(single.hint).toContain('--session');
    const demo = await readGenericSession(join(FIXTURES, 'demo', '01-proven.jsonl')).catch((caught: unknown) => caught);
    expect((demo as SayswhoError).hint).toContain('--session');
  });

  it('rejects a missing file with a readable message', async () => {
    const error = await readGenericSession(join(dir, 'nope.json')).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(SayswhoError);
    expect((error as SayswhoError).message).toBe(`cannot read ${join(dir, 'nope.json')}: no such file or directory`);
  });
});
