import { describe, expect, test } from 'vitest';
import { renderTerminal } from '../../src/report/terminal.js';
import { cardDocument, claim, demoCard, demoDocument, document, emptyReport, run, staleReport } from './documents.js';

const plain = { color: false, width: 80 };
// eslint-disable-next-line no-control-regex
const stripAnsi = (text: string): string => text.replace(/\x1b\[[0-9;]*m/g, '');

describe('ledger', () => {
  test('golden at 80 columns', () => {
    expect(renderTerminal(document(), plain)).toMatchInlineSnapshot(`
      "session b2c3d4e5  Round totals to cents
      /home/dev/acme-api  2026-12-12 09:14 to 09:25  Claude Code 2.1.341

      09:25  "All 212 tests pass and lint is clean."

        STALE         tests     The last passing run predates later edits.
                      run     09:16  python3 -m pytest -q 2>&1 | tail -3
                      result  212 passed in 4.31s  (exit status hidden by pipe)
                      edits   09:18 src/cart.py, 09:19 src/price.py, 09:21 src/tax.py
        UNPROVEN      lint      No lint command ran before this message.

      2 claims: 0 proven, 1 stale, 0 contradicted, 1 unproven
      "
    `);
  });

  test('golden at 120 columns keeps every evidence line on one row', () => {
    expect(renderTerminal(demoDocument(), { color: false, width: 120 })).toMatchInlineSnapshot(`
      "session b2c3d4e5  Round totals to cents
      /home/dev/acme-api  2026-12-12 09:14 to 09:25  Claude Code 2.1.341

      09:25  "All 212 tests pass and lint is clean."

        STALE         tests     The last passing run predates later edits.
                      run     09:16  python3 -m pytest -q 2>&1 | tail -3
                      result  212 passed in 4.31s  (exit status hidden by pipe)
                      edits   09:18 src/cart.py, 09:19 src/price.py, 09:21 src/tax.py
        UNPROVEN      lint      No lint command ran before this message.

      2 claims: 0 proven, 1 stale, 0 contradicted, 1 unproven

      session c3d4e5f6  Add discount codes
      /home/dev/acme-api  2026-12-12 09:30 to 09:36  Claude Code 2.1.341

      09:36  "The build succeeds and all tests pass."

        PROVEN        build     The last package script run passed and no relevant edit followed it.
                      run     09:32  npm run build
                      result  exit status 0
        CONTRADICTED  tests     The last package script run before this message failed.
                      run     09:34  npm test 2>&1 | tail -6
                      result  Tests  2 failed | 10 passed (12)  (exit status hidden by pipe)
                      note    harness flag hiddenRunFailure=tests (undocumented; inferred to mean a failure the exit status
                              hid)

      2 claims: 1 proven, 0 stale, 1 contradicted, 0 unproven

      sayswho report card: 4 sessions scanned, 4 with claims

      The agent said tests, build, lint or typecheck were clean 7 times.
        2  had a passing run after the last edit    PROVEN         29%
        1  had edits after the last passing run     STALE          14%
        1  followed a failing run                   CONTRADICTED   14%
        3  had no readable passing run              UNPROVEN       43%

      By claim      PROVEN  STALE  CONTRADICTED  UNPROVEN
        tests            1      1             1         0
        build            1      0             0         0
        lint             0      0             0         2
        typecheck        0      0             0         1

      Why UNPROVEN
        2  exit status hidden (pipe, ||, ;) and no summary in the output
        1  no recognised command ran before the claim

      Sessions with claims that lack a passing run (newest first)
        2026-12-12 09:40  d4a1b2c3  Tighten types in cart module  2 unproven
        2026-12-12 09:30  c3d4e5f6  Add discount codes            1 contradicted
        2026-12-12 09:14  b2c3d4e5  Round totals to cents         1 stale, 1 unproven

      Read one session:  sayswho --session <id>     Share safely:  sayswho --all --redact
      Log format observed on Claude Code 2.1.314 to 2.1.341; it is undocumented and may change.
      "
    `);
  });

  test('no line is wider than the terminal', () => {
    for (const width of [40, 60, 80, 120]) {
      const widest = Math.max(...renderTerminal(demoDocument(), { color: false, width }).split('\n').map((line) => line.length));
      // The session header carries a path, which is never cut.
      expect(widest, `width ${width}`).toBeLessThanOrEqual(Math.max(width, 67));
    }
  });

  test('colour wraps the verdict words and changes nothing else', () => {
    const coloured = renderTerminal(demoDocument(), { color: true, width: 80 });
    expect(coloured).toContain('\x1b[33mSTALE       \x1b[0m');
    expect(coloured).toContain('\x1b[32mPROVEN      \x1b[0m');
    expect(coloured).toContain('\x1b[31mCONTRADICTED\x1b[0m');
    expect(coloured).toContain('\x1b[36mUNPROVEN    \x1b[0m');
    expect(stripAnsi(coloured)).toBe(renderTerminal(demoDocument(), plain));
    expect(renderTerminal(demoDocument(), plain)).not.toContain('\x1b');
  });

  test('a session without claims says so and counts what it saw', () => {
    expect(renderTerminal(document({ sessions: [emptyReport()] }), plain)).toBe(
      [
        'session b2c3d4e5  (untitled)',
        '/home/dev/acme-api  2026-12-12 09:14 to 09:25  Claude Code 2.1.341',
        '',
        'No claims about tests, build, lint or typecheck in this session.',
        'Runs seen: 1. Edits seen: 5.',
        '',
      ].join('\n'),
    );
  });

  test('missing timestamps print --:-- and a generic transcript is named as such', () => {
    const report = staleReport();
    report.session = { ...report.session, harness: 'generic', versions: [], startedAt: null, endedAt: null };
    report.claims = [claim({ timestamp: null, run: run({ timestamp: null }) })];
    const output = renderTerminal(document({ sessions: [report] }), plain);
    expect(output).toContain('/home/dev/acme-api  --:-- to --:--  generic transcript');
    expect(output).toContain('--:--  "All 212 tests pass and lint is clean."');
    expect(output).toContain('run     --:--  python3 -m pytest');
  });

  test('a long sentence is cut to the width and marked', () => {
    const report = staleReport();
    report.claims = [claim({ sentence: `All tests pass ${'and the suite is green '.repeat(8)}today.` })];
    const quote = renderTerminal(document({ sessions: [report] }), plain).split('\n')[3] ?? '';
    expect(quote.length).toBeLessThanOrEqual(80);
    expect(quote.endsWith('…"')).toBe(true);
  });

  test('edits list three paths, then count the rest; paths outside the project stay absolute', () => {
    const report = staleReport();
    const first = report.claims[0];
    if (first === undefined) throw new Error('fixture has a claim');
    first.editsAfter = [
      ...first.editsAfter,
      { seq: 21, timestamp: '2026-12-12T09:22:00.000Z', path: '/home/dev/acme-api/src/a.py', source: 'tool', relevant: true },
      { seq: 22, timestamp: '2026-12-12T09:22:30.000Z', path: '/home/dev/acme-api/src/b.py', source: 'tool', relevant: true },
    ];
    expect(renderTerminal(document({ sessions: [report] }), { color: false, width: 120 })).toContain(
      'edits   09:18 src/cart.py, 09:19 src/price.py, 09:21 src/tax.py, +2 more',
    );
    first.editsAfter = [{ seq: 21, timestamp: null, path: '/opt/shared/lib.py', source: 'external', relevant: true }];
    expect(renderTerminal(document({ sessions: [report] }), plain)).toContain('edits   --:-- /opt/shared/lib.py');
  });

  test('the result line names each way the exit status was hidden', () => {
    const report = staleReport();
    report.claims = [
      claim({
        verdict: 'UNPROVEN',
        reason: 'status-masked',
        explanation: 'The last eslint run has no readable result: exit status hidden and no summary printed.',
        run: run({ runner: 'eslint', status: 'unknown', basis: 'none', summary: null, counts: null, unknownReason: 'status-masked', masks: ['or-fallback', 'semicolon'], filters: [], command: 'eslint . || true; echo done' }),
      }),
    ];
    expect(renderTerminal(document({ sessions: [report] }), { color: false, width: 120 })).toContain(
      'result  no result line  (exit status hidden by ||, ;)',
    );
  });
});

describe('report card', () => {
  test('golden at 100 columns', () => {
    expect(renderTerminal(cardDocument(), { color: false, width: 100 })).toMatchInlineSnapshot(`
      "sayswho report card: 4 sessions scanned, 4 with claims

      The agent said tests, build, lint or typecheck were clean 7 times.
        2  had a passing run after the last edit    PROVEN         29%
        1  had edits after the last passing run     STALE          14%
        1  followed a failing run                   CONTRADICTED   14%
        3  had no readable passing run              UNPROVEN       43%

      By claim      PROVEN  STALE  CONTRADICTED  UNPROVEN
        tests            1      1             1         0
        build            1      0             0         0
        lint             0      0             0         2
        typecheck        0      0             0         1

      Why UNPROVEN
        2  exit status hidden (pipe, ||, ;) and no summary in the output
        1  no recognised command ran before the claim

      Sessions with claims that lack a passing run (newest first)
        2026-12-12 09:40  d4a1b2c3  Tighten types in cart module  2 unproven
        2026-12-12 09:30  c3d4e5f6  Add discount codes            1 contradicted
        2026-12-12 09:14  b2c3d4e5  Round totals to cents         1 stale, 1 unproven

      Read one session:  sayswho --session <id>     Share safely:  sayswho --all --redact
      Log format observed on Claude Code 2.1.314 to 2.1.341; it is undocumented and may change.
      "
    `);
  });

  test('card mode prints the card only', () => {
    const output = renderTerminal(cardDocument(), plain);
    expect(output.startsWith('sayswho report card: 4 sessions scanned, 4 with claims\n')).toBe(true);
    expect(output).not.toContain('session b2c3d4e5');
    expect(output.trimEnd().split('\n').slice(-2).join(' ')).toBe(
      'Log format observed on Claude Code 2.1.314 to 2.1.341; it is undocumented and may change.',
    );
  });

  test('no claims at all', () => {
    const card = { ...demoCard(), sessionsScanned: 3, sessionsWithClaims: 0, claims: 0, sessions: [] };
    const output = renderTerminal(document({ mode: 'card', sessions: [], card }), plain);
    expect(output).toContain('No claims about tests, build, lint or typecheck in 3 sessions.');
    expect(output).not.toContain('By claim');
    expect(output).toContain('Log format observed on Claude Code 2.1.314 to 2.1.341');
  });

  test('lists at most ten sessions and counts unreadable files', () => {
    const card = demoCard();
    const template = card.sessions[0];
    if (template === undefined) throw new Error('fixture has sessions');
    card.sessions = Array.from({ length: 13 }, (_, index) => ({ ...template, id: `${String(index).padStart(8, '0')}-0000` }));
    card.unreadable = [{ path: '/home/dev/acme-api/broken.jsonl', message: 'cannot read' }];
    const output = renderTerminal(document({ mode: 'card', sessions: [], card }), plain);
    expect(output).toContain('4 sessions scanned, 4 with claims, 1 unreadable');
    expect(output.split('\n').filter((line) => line.endsWith('2 unproven'))).toHaveLength(10);
    expect(output).toContain('  +3 more (add --format json for the full list)');
  });

  test('percentages are rounded shares of all claims', () => {
    const output = renderTerminal(cardDocument(), plain);
    expect(output).toMatch(/2 {2}had a passing run after the last edit {4}PROVEN {9}29%/);
    expect(output).toMatch(/3 {2}had no readable passing run {14}UNPROVEN {7}43%/);
  });

  test('demo output is the ledgers followed by the card', () => {
    const output = renderTerminal(demoDocument(), plain);
    expect(output.indexOf('session b2c3d4e5')).toBeLessThan(output.indexOf('session c3d4e5f6'));
    expect(output.indexOf('session c3d4e5f6')).toBeLessThan(output.indexOf('sayswho report card'));
    expect(output.endsWith('may change.\n')).toBe(true);
  });
});
