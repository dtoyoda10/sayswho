import { expect, test } from 'vitest';
import { renderMarkdown } from '../../src/report/markdown.js';
import { cardDocument, claim, demoDocument, document, emptyReport, run, staleReport } from './documents.js';

test('ledger golden: the evidence block of the spec', () => {
  expect(renderMarkdown(document())).toBe(
    [
      "### Evidence for the agent's claims (sayswho 0.1.0)",
      '',
      'Session `b2c3d4e5` · 2 claims: 0 proven, 1 stale, 0 contradicted, 1 unproven',
      '',
      '| Verdict | Claim | Evidence |',
      '|---|---|---|',
      '| STALE | tests: "All 212 tests pass and lint is clean." | Last passing run `python3 -m pytest -q 2>&1 \\| tail -3` at 09:16 (212 passed in 4.31s); 3 files edited after it (09:18 to 09:21). |',
      '| UNPROVEN | lint: "All 212 tests pass and lint is clean." | No lint command ran before this message. |',
      '',
      '<sub>Evidence status from the session log, not a judgement of the agent. Times are local.</sub>',
      '',
    ].join('\n'),
  );
});

test('card golden', () => {
  expect(renderMarkdown(cardDocument())).toMatchInlineSnapshot(`
    "### Agent claim report card (sayswho 0.1.0)

    4 sessions scanned, 4 with claims.

    The agent said tests, build, lint or typecheck were clean 7 times: 2 proven (29%), 1 stale (14%), 1 contradicted (14%), 3 unproven (43%).

    | By claim | PROVEN | STALE | CONTRADICTED | UNPROVEN |
    |---|---:|---:|---:|---:|
    | tests | 1 | 1 | 1 | 0 |
    | build | 1 | 0 | 0 | 0 |
    | lint | 0 | 0 | 0 | 2 |
    | typecheck | 0 | 0 | 0 | 1 |

    **Why UNPROVEN**

    - 2: exit status hidden (pipe, \\|\\|, ;) and no summary in the output
    - 1: no recognised command ran before the claim

    <sub>Evidence status from the session log, not a judgement of the agent. Times are local.</sub>
    "
  `);
});

test('demo output has one heading, a table per session, then the card', () => {
  const output = renderMarkdown(demoDocument());
  expect(output.match(/^### Evidence for the agent's claims/gm)).toHaveLength(1);
  expect(output.match(/^\| Verdict \| Claim \| Evidence \|$/gm)).toHaveLength(2);
  expect(output).toContain('| PROVEN | build: "The build succeeds and all tests pass." | Last passing run `npm run build` at 09:32 (exit status 0); no relevant edit after it. |');
  expect(output).toContain('reported a failure (Tests 2 failed \\| 10 passed (12)). Note: harness flag hiddenRunFailure=tests');
  expect(output.indexOf('### Agent claim report card')).toBeGreaterThan(output.indexOf('Session `c3d4e5f6`'));
});

test('every table row keeps exactly three cells, whatever the log text holds', () => {
  const report = staleReport();
  report.claims = [
    claim({
      sentence: 'All tests pass | see `out.log` <b>now</b>\nand *lint* is clean [x]_',
      run: run({ command: 'npm test | tee `date`.log\n| tail -1', summary: '1 passed | 0 failed' }),
      editsAfter: [],
      verdict: 'PROVEN',
      reason: 'passing-run-after-last-edit',
    }),
  ];
  const output = renderMarkdown(document({ sessions: [report] }));
  const row = output.split('\n').find((line) => line.startsWith('| PROVEN')) ?? '';
  expect(row.split(/(?<!\\)\|/)).toHaveLength(5);
  expect(row).toContain("`npm test \\| tee 'date'.log \\| tail -1`");
  expect(row).toContain('All tests pass \\| see \\`out.log\\` &lt;b&gt;now&lt;/b&gt; and \\*lint\\* is clean \\[x\\]\\_');
  expect(row).toContain('(1 passed \\| 0 failed)');
  expect(output).not.toContain('<b>');
});

test('an UNPROVEN claim with a run names it; one file edited is singular', () => {
  const report = staleReport();
  const masked = run({ runner: 'eslint', status: 'unknown', basis: 'none', summary: null, counts: null, unknownReason: 'status-masked', command: 'npx eslint . | head -20' });
  const [stale] = report.claims;
  if (stale === undefined) throw new Error('fixture has a claim');
  stale.editsAfter = stale.editsAfter.slice(0, 1);
  report.claims = [
    stale,
    claim({ kind: 'lint', verdict: 'UNPROVEN', reason: 'status-masked', explanation: 'The last eslint run has no readable result: exit status hidden and no summary printed.', run: masked }),
  ];
  const output = renderMarkdown(document({ sessions: [report] }));
  expect(output).toContain('1 file edited after it (09:18).');
  expect(output).toContain('exit status hidden and no summary printed. Last run `npx eslint . \\| head -20` at 09:16. |');
});

test('a session without claims gets a sentence instead of an empty table', () => {
  const output = renderMarkdown(document({ sessions: [emptyReport()] }));
  expect(output).toContain('No claims about tests, build, lint or typecheck in this session. Runs seen: 1. Edits seen: 5.');
  expect(output).not.toContain('| Verdict |');
});
