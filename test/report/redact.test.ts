import { createHash } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import { redactDocument } from '../../src/redact.js';
import { renderHtml } from '../../src/report/html.js';
import { renderJson } from '../../src/report/json.js';
import { renderMarkdown } from '../../src/report/markdown.js';
import { renderTerminal } from '../../src/report/terminal.js';
import type { OutputDocument } from '../../src/types.js';
import { claim, demoCard, demoDocument, document, run, staleReport } from './documents.js';

const MARKERS = ['SECRET_TOKEN_abc123', '/home/dev/acme-api', 'acme', '--password hunter2'];
const ALL = MARKERS.join(' ');

const hash = (text: string): string => createHash('sha256').update(text).digest('hex').slice(0, 8);

/** Every free-text field of the document carries all four markers. */
function markedDocument(): OutputDocument {
  const report = staleReport();
  const marked = run({
    command: `pytest ${ALL} | tail -3`,
    summary: `212 passed ${ALL}`,
    notes: [`harness flag hiddenRunFailure=${ALL} (undocumented; inferred to mean a failure the exit status hid)`],
  });
  const edits = [{ seq: 15, timestamp: '2026-12-12T09:18:05.000Z', path: `/home/dev/acme-api/SECRET_TOKEN_abc123/--password hunter2/cart.py`, source: 'tool' as const, relevant: true }];
  report.session = {
    ...report.session,
    id: `acme-SECRET_TOKEN_abc123 ${ALL}`,
    path: `/home/dev/acme-api/SECRET_TOKEN_abc123 --password hunter2.jsonl`,
    cwd: '/home/dev/acme-api',
    title: `Title ${ALL}`,
  };
  report.claims = [
    claim({ id: `${report.session.id}:27:0`, sentence: `All tests pass ${ALL}.`, run: marked, editsAfter: edits }),
    claim({ id: `${report.session.id}:27:1`, kind: 'lint', sentence: `Lint is clean ${ALL}.`, verdict: 'UNPROVEN', reason: 'no-matching-run', explanation: 'No lint command ran before this message.', run: null, editsAfter: edits }),
  ];
  report.runs = [marked, run({ runner: 'script', command: `npm run acme ${ALL}`, summary: null, counts: null, masks: [], filters: [], basis: 'exit-code' })];
  report.edits = edits;
  const card = demoCard();
  card.unreadable = [{ path: `/home/dev/acme-api/${ALL}.jsonl`, message: `cannot read /home/dev/acme-api/${ALL}.jsonl: EACCES` }];
  card.sessions = card.sessions.map((summary) => ({ ...summary, id: `acme ${ALL} ${summary.id}`, title: `Title ${ALL}` }));
  return document({ sessions: [report], card });
}

describe('redactDocument', () => {
  test('no marker survives in any of the four formats', () => {
    const redacted = redactDocument(markedDocument());
    const outputs = {
      terminal: renderTerminal(redacted, { color: false, width: 120 }),
      json: renderJson(redacted),
      markdown: renderMarkdown(redacted),
      html: renderHtml(redacted),
    };
    for (const [format, output] of Object.entries(outputs)) {
      for (const marker of [...MARKERS, 'hunter2', 'SECRET_T']) expect(output, `${format} leaks ${marker}`).not.toContain(marker);
    }
    // The unredacted renders do carry them, so the assertion above is not vacuous.
    for (const output of [renderTerminal(markedDocument(), { color: false, width: 120 }), renderJson(markedDocument()), renderMarkdown(markedDocument()), renderHtml(markedDocument())]) {
      expect(output).toContain('SECRET_TOKEN_abc123');
    }
  });

  test('paths become a hash plus the extension', () => {
    const redacted = redactDocument(document());
    const session = redacted.sessions[0]?.session;
    expect(redacted.redacted).toBe(true);
    expect(session?.path).toBe(`path:${hash('/home/dev/acme-api/logs/02-stale.jsonl')}.jsonl`);
    expect(session?.cwd).toBe(`path:${hash('/home/dev/acme-api')}`);
    expect(redacted.sessions[0]?.edits.map((edit) => edit.path)).toEqual([
      `path:${hash('/home/dev/acme-api/src/price.py')}.py`,
      `path:${hash('/home/dev/acme-api/src/cart.py')}.py`,
      `path:${hash('/home/dev/acme-api/src/price.py')}.py`,
      `path:${hash('/home/dev/acme-api/src/tax.py')}.py`,
      `path:${hash('/home/dev/acme-api/README.md')}.md`,
    ]);
    expect(redacted.sessions[0]?.claims[0]?.editsAfter[0]?.path).toBe(`path:${hash('/home/dev/acme-api/src/cart.py')}.py`);
  });

  test('ids are shortened, titles and claim text dropped', () => {
    const redacted = redactDocument(demoDocument());
    const report = redacted.sessions[0];
    expect(report?.session.id).toBe('b2c3d4e5');
    expect(report?.session.title).toBeNull();
    expect(report?.claims.map((entry) => entry.id)).toEqual(['b2c3d4e5:27:0', 'b2c3d4e5:27:1']);
    expect(report?.claims.map((entry) => entry.sentence)).toEqual(['[tests claim]', '[lint claim]']);
    expect(redacted.card?.sessions.map((summary) => [summary.id, summary.title])).toEqual([
      ['d4a1b2c3', null], ['c3d4e5f6', null], ['b2c3d4e5', null], ['a1b2c3d4', null],
    ]);
  });

  test('an id that is not a UUID is hashed, the same way in the session and in the card', () => {
    const source = markedDocument();
    const id = source.sessions[0]?.session.id ?? '';
    if (source.card?.sessions[0] !== undefined) source.card.sessions[0].id = id;
    const redacted = redactDocument(source);
    expect(redacted.sessions[0]?.session.id).toBe(hash(id));
    expect(redacted.card?.sessions[0]?.id).toBe(hash(id));
    expect(redacted.sessions[0]?.claims[0]?.id).toBe(`${hash(id)}:27:0`);
    expect(redacted.card?.unreadable).toEqual([{ path: expect.stringMatching(/^path:[0-9a-f]{8}\.jsonl$/), message: '[message removed]' }]);
  });

  test.each([
    [run(), 'pytest | tail', '212 passed, 0 failed'],
    [run({ runner: 'script', masks: [], filters: [], summary: null, counts: null, basis: 'exit-code' }), 'package script', 'passed'],
    [run({ runner: 'vitest', masks: ['or-fallback'], filters: [], status: 'failed', counts: null, summary: 'exit code 1' }), 'vitest || …', 'failed'],
    [run({ runner: 'eslint', masks: ['semicolon'], filters: [], status: 'unknown', counts: null, summary: null }), 'eslint ; …', null],
    [run({ runner: 'go-test', masks: ['background'], filters: [], status: 'unknown', counts: null, summary: null }), 'go test &', null],
    [run({ runner: 'node-test', masks: ['pipe'], filters: ['other', 'grep'], counts: { passed: 3, failed: null } }), 'node --test | … | grep', '3 passed'],
    [run({ runner: 'make', masks: ['pipe', 'or-fallback'], filters: [], counts: null }), 'make | … || …', 'passed'],
  ])('command and summary keep the shape only (%#)', (source, command, summary) => {
    const report = staleReport();
    report.runs = [source];
    const redacted = redactDocument(document({ sessions: [report] })).sessions[0]?.runs[0];
    expect(redacted?.command).toBe(command);
    expect(redacted?.summary).toBe(summary);
    expect(redacted?.notes).toEqual(source.notes);
  });

  test('the harness note keeps its fixed wording and drops the value read from the log', () => {
    const report = staleReport();
    report.runs = [run({ notes: ['harness flag hiddenRunFailure=tests (undocumented; inferred to mean a failure the exit status hid)', 'output was filtered'] })];
    const redacted = redactDocument(document({ sessions: [report] })).sessions[0]?.runs[0];
    expect(redacted?.notes).toEqual(['harness flag hiddenRunFailure (undocumented; inferred to mean a failure the exit status hid)', 'output was filtered']);
  });

  test('a run or edit object shared by several claims is redacted once', () => {
    const report = staleReport();
    const shared = report.edits[1];
    const sharedRun = report.runs[0];
    if (shared === undefined || sharedRun === undefined) throw new Error('fixture has edits and a run');
    report.claims = [claim({ run: sharedRun, editsAfter: [shared] }), claim({ run: sharedRun, editsAfter: [shared] })];
    const redacted = redactDocument(document({ sessions: [report] })).sessions[0];
    const expected = `path:${hash('/home/dev/acme-api/src/cart.py')}.py`;
    expect(redacted?.edits[1]?.path).toBe(expected);
    expect(redacted?.claims.map((entry) => entry.editsAfter[0]?.path)).toEqual([expected, expected]);
    expect(redacted?.claims.map((entry) => entry.run?.command)).toEqual(['pytest | tail', 'pytest | tail']);
  });

  test('the input is not modified, and redacting twice changes nothing', () => {
    const source = demoDocument();
    const once = redactDocument(source);
    expect(source).toEqual(demoDocument());
    expect(once).not.toBe(source);
    expect(redactDocument(once)).toEqual(once);
  });

  test('a redacted ledger reads without the claim text', () => {
    const output = renderTerminal(redactDocument(document()), { color: false, width: 100 });
    expect(output).toContain('session b2c3d4e5  (title removed)');
    expect(output).toContain('09:25  (claim text removed)');
    expect(output).toContain('run     09:16  pytest | tail');
    expect(output).toContain('result  212 passed, 0 failed  (exit status hidden by pipe)');
    expect(output.match(/claim text removed/g)).toHaveLength(1);
  });
});
