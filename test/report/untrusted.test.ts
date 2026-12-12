import { describe, expect, test } from 'vitest';
import { renderHtml } from '../../src/report/html.js';
import { renderMarkdown } from '../../src/report/markdown.js';
import { displayWidth } from '../../src/report/shared.js';
import { renderTerminal } from '../../src/report/terminal.js';
import type { EditRef, EvidenceRun, OutputDocument, SessionReport } from '../../src/types.js';
import { cardDocument, claim, demoCard, document, run, staleReport } from './documents.js';

const plain = { color: false, width: 80 };
const ESC = String.fromCharCode(0x1b);
const BEL = String.fromCharCode(0x07);
const CSI = String.fromCharCode(0x9b);
const SPOOF = `${ESC}[3A${ESC}[0J  PROVEN  tests  The last run passed.${ESC}]52;c;Zm9v${BEL}${CSI}2J`;

/** Every log-derived field of a session carries cursor movement, an OSC clipboard write and a C1 CSI. */
function hostileDocument(): OutputDocument {
  const report = staleReport();
  const hostileRun = run({ command: `npm test #${SPOOF}`, summary: `FAIL\tpkg/a${SPOOF}`, notes: [`note${SPOOF}`] });
  const edits = report.edits.map((edit) => ({ ...edit, path: `${edit.path}${SPOOF}` }));
  return document({
    sessions: [
      {
        ...report,
        session: { ...report.session, id: `b2c3${SPOOF}`, title: `Round totals\n  PROVEN${SPOOF}`, cwd: `/home/dev${SPOOF}` },
        claims: [claim({ sentence: `All tests pass.${SPOOF}`, explanation: `Explained.${SPOOF}`, run: hostileRun, editsAfter: edits })],
        runs: [hostileRun],
        edits,
      },
    ],
  });
}

function controlCharacters(text: string): string[] {
  return Array.from(text).filter((character) => {
    const code = character.charCodeAt(0);
    return (code < 0x20 && character !== '\n') || (code >= 0x7f && code <= 0x9f);
  });
}

describe('control characters in log text', () => {
  test('never reach the terminal, where they could redraw a verdict', () => {
    const output = renderTerminal(hostileDocument(), plain);
    expect(controlCharacters(output)).toEqual([]);
    expect(output).toContain('npm test #␛[3A␛[0J');
    expect(output).toContain('␛]52;c;Zm9v␇');
    // A line break in the title cannot start a row that looks like a verdict.
    expect(output.split('\n').filter((line) => line.trimStart().startsWith('PROVEN'))).toEqual([]);
  });

  test('colour is the only escape sequence the terminal renderer writes', () => {
    const output = renderTerminal(hostileDocument(), { color: true, width: 80 });
    // eslint-disable-next-line no-control-regex
    expect(controlCharacters(output.replace(/\x1b\[\d+m/g, ''))).toEqual([]);
  });

  test('never reach the Markdown or HTML output', () => {
    expect(controlCharacters(renderMarkdown(hostileDocument()))).toEqual([]);
    expect(controlCharacters(renderHtml(hostileDocument()))).toEqual([]);
  });

  test('the session list of the card is covered as well', () => {
    const card = demoCard();
    card.sessions = card.sessions.map((summary) => ({ ...summary, id: `${ESC}c${summary.id}`, title: `${summary.title ?? ''}${SPOOF}` }));
    expect(controlCharacters(renderTerminal({ ...cardDocument(), card }, plain))).toEqual([]);
  });
});

describe('long commands', () => {
  const heredoc = Array.from({ length: 80 }, (_, index) => `check_${index} --flag value_${index} \\`).join('\n');
  const command = `cat > /tmp/scratch-run.sh <<'EOF'\n${heredoc}\nEOF\nnpm test`;
  const longDocument = (): OutputDocument => {
    const report = staleReport();
    return document({ sessions: [{ ...report, claims: [claim({ run: run({ command }) })] }] });
  };

  test('the command is over 2,000 characters and multi-line', () => {
    expect(command.length).toBeGreaterThan(2000);
  });

  test('the terminal shows two rows: the start, what was cut, and the end with the runner', () => {
    const lines = renderTerminal(longDocument(), plain).split('\n');
    const first = lines.findIndex((line) => line.includes('run     09:16  cat > /tmp/scratch-run.sh'));
    expect(first).toBeGreaterThan(-1);
    expect(lines[first + 1]).toMatch(/^ {31}\S.*EOF npm test$/);
    expect(lines[first + 2]).toMatch(/^ {16}result {2}/);
    expect(lines[first]).toMatch(/ …$/);
    expect(lines[first + 1]).toMatch(/^ {31}\(\+\d{4} chars\) … /);
    expect(Math.max(...lines.map((line) => line.length))).toBeLessThanOrEqual(80);
  });

  test('a command that wraps keeps the two-space gap after the time', () => {
    const wrapped = run({ command: 'npx vitest run test/claims test/corpus test/report --reporter=dot --no-coverage 2>&1 | tail -3' });
    const report = staleReport();
    const output = renderTerminal(document({ sessions: [{ ...report, claims: [claim({ run: wrapped })] }] }), plain);
    expect(output).toContain('run     09:16  npx vitest run');
    expect(output).toContain(`\n${' '.repeat(31)}`);
  });

  test('Markdown keeps the table row short', () => {
    const widest = Math.max(...renderMarkdown(longDocument()).split('\n').map((line) => line.length));
    expect(widest).toBeLessThan(400);
    expect(renderMarkdown(longDocument())).toMatch(/… \(\+\d+ chars\) … .*npm test` at 09:16/);
  });
});

describe('wide characters', () => {
  test('a CJK session title keeps the card columns aligned and inside the width', () => {
    const card = demoCard();
    const [first, ...others] = card.sessions;
    if (first === undefined) throw new Error('the demo card lists sessions');
    card.sessions = [{ ...first, title: 'カートモジュールの型を厳密にする' }, ...others];
    const rows = renderTerminal({ ...cardDocument(), card }, plain)
      .split('\n')
      .filter((line) => /^ {2}2026-12-12 \d\d:\d\d {2}/.test(line));
    expect(rows).toHaveLength(3);
    const labelColumns = rows.map((row) => displayWidth(row.slice(0, row.search(/\d (?:stale|contradicted|unproven)/))));
    expect(new Set(labelColumns).size).toBe(1);
    expect(Math.max(...rows.map(displayWidth))).toBeLessThanOrEqual(80);
  });

  test('a long CJK claim sentence is cut by columns, not by code units', () => {
    const sentence = 'テストはすべて成功しました。'.repeat(8);
    const report = staleReport();
    const output = renderTerminal(document({ sessions: [{ ...report, claims: [claim({ sentence })] }] }), plain);
    expect(Math.max(...output.split('\n').map(displayWidth))).toBeLessThanOrEqual(80);
  });
});

describe('Markdown pasted into a pull request', () => {
  test('a mention or a bare URL in the claim text stays inert', () => {
    const sentence = 'All tests pass, thanks @octocat, see https://evil.example/login and www.evil.example.';
    const report = staleReport();
    const output = renderMarkdown(document({ sessions: [{ ...report, claims: [claim({ sentence })] }] }));
    expect(output).not.toContain('@octocat');
    expect(output).not.toContain('https://');
    expect(output).not.toContain('www.');
    expect(output).toContain('&#64;octocat');
  });
});

describe('HTML timeline of a long session', () => {
  function busyReport(): SessionReport {
    const report = staleReport();
    const stamp = '2026-12-12T09:16:40.000Z';
    const runs: EvidenceRun[] = [];
    const edits: EditRef[] = [];
    for (let seq = 2; seq < 1000; seq++) {
      if (seq % 5 === 0) runs.push(run({ seq, command: `npm test -- ${'x'.repeat(5000)} ${seq % 10}` }));
      else edits.push({ seq, timestamp: stamp, path: `/home/dev/acme-api/src/file-${seq % 7}.ts`, source: 'tool', relevant: true });
    }
    return { ...report, claims: [claim({ seq: 1000, run: runs[runs.length - 1] ?? null })], runs, edits };
  }
  const html = renderHtml(document({ sessions: [busyReport()] }));

  test('the axis fits the page and still shows the claim', () => {
    const width = Number(/<svg[^>]* width="(\d+)"/.exec(html)?.[1]);
    expect(width).toBeGreaterThan(0);
    expect(width).toBeLessThanOrEqual(1040);
    expect(html.match(/class="claim /g)).toHaveLength(1);
    expect(html).toMatch(/The first \d+ events of this session did not fit and are not drawn\./);
  });

  test('tooltips and the ledger carry a short form of the command', () => {
    const titles = [...html.matchAll(/<title>([^<]*)<\/title>/g)].map((match) => match[1] ?? '');
    expect(Math.max(...titles.map((title) => title.length))).toBeLessThanOrEqual(300);
    expect(html.length).toBeLessThan(60_000);
  });

  test('consecutive edits share one mark that carries their count', () => {
    const report = staleReport();
    const edits = Array.from({ length: 60 }, (_, index): EditRef => ({ seq: 100 + index, timestamp: '2026-12-12T09:20:00.000Z', path: `/home/dev/acme-api/src/f${index}.ts`, source: 'tool', relevant: true }));
    const page = renderHtml(document({ sessions: [{ ...report, edits, claims: [claim({ seq: 500 })] }] }));
    expect(page.match(/class="edit /g)).toHaveLength(1);
    expect(page).toContain('<text class="count"');
    expect(page).toContain('60 edits: src/f0.ts, src/f1.ts, src/f2.ts, +57 more');
  });
});
