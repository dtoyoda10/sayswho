import { expect, test } from 'vitest';
import { renderHtml } from '../../src/report/html.js';
import { cardDocument, claim, demoDocument, document, emptyReport, run, staleReport } from './documents.js';

const PROJECT_URL = 'https://github.com/dtoyoda10/sayswho';

function hostileDocument() {
  const report = staleReport();
  report.session = { ...report.session, title: '<script>alert("t")</script>', cwd: '/home/dev/<i>acme</i>' };
  report.claims = [
    claim({
      sentence: `All tests pass <img src=x onerror=alert(1)> & "done" 'now'`,
      run: run({ command: `pytest "</code><script>alert('c')</script>" & echo`, summary: '<b>1 passed</b>', notes: ['<u>note</u>'] }),
      editsAfter: [{ seq: 15, timestamp: null, path: '/home/dev/<i>acme</i>/src/<b>.py', source: 'tool', relevant: true }],
    }),
  ];
  report.edits = [{ seq: 15, timestamp: null, path: '/srv/"quoted"/<svg onload=alert(2)>.py', source: 'tool', relevant: true }];
  return document({ sessions: [report] });
}

test('one self-contained page: doctype, inline style and SVG, no script', () => {
  const html = renderHtml(demoDocument());
  expect(html.toLowerCase().startsWith('<!doctype html>')).toBe(true);
  expect(html.endsWith('</html>\n')).toBe(true);
  expect(html).toContain('<style>');
  expect(html).toContain('prefers-color-scheme:dark');
  expect(html.match(/<svg /g)).toHaveLength(2);
  expect(html.match(/<section class="session">/g)).toHaveLength(2);
  expect(html).not.toMatch(/<script|<link|<img|<iframe|@import|url\(|javascript:|\son[a-z]+=/i);
});

test('nothing is loaded from anywhere: the project link is the only URL', () => {
  for (const html of [renderHtml(demoDocument()), renderHtml(cardDocument()), renderHtml(document({ sessions: [emptyReport()] }))]) {
    const urls = html.match(/[a-z][a-z0-9+.-]*:\/\/[^\s"'<>]*|(?<![:\w])\/\/[\w.-]+/gi) ?? [];
    expect(urls).toEqual([PROJECT_URL]);
    expect(html.match(/\b(?:href|src|xmlns(?::\w+)?|action|data)=/g)).toEqual(['href=']);
    expect(html).toContain(`<a href="${PROJECT_URL}">sayswho 0.1.0</a>`);
  }
});

test('log text is escaped everywhere it lands', () => {
  const html = renderHtml(hostileDocument());
  expect(html).not.toMatch(/<script|<img|<i>|<b>1 passed|<u>|<svg onload/);
  expect(html).toContain('&lt;script&gt;alert(&quot;t&quot;)&lt;/script&gt;');
  expect(html).toContain('All tests pass &lt;img src=x onerror=alert(1)&gt; &amp; &quot;done&quot; &#39;now&#39;');
  expect(html).toContain('<code>pytest &quot;&lt;/code&gt;&lt;script&gt;alert(&#39;c&#39;)&lt;/script&gt;&quot; &amp; echo</code>');
  expect(html).toContain('&lt;b&gt;1 passed&lt;/b&gt;');
  expect(html).toContain('&lt;u&gt;note&lt;/u&gt;');
  expect(html).toContain('edit /srv/&quot;quoted&quot;/&lt;svg onload=alert(2)&gt;.py (tool)');
  expect(html.match(/<svg /g)).toHaveLength(1);
});

test('the timeline plots every claim, run, edit and prompt once, in log order', () => {
  const html = renderHtml(document());
  const svg = html.slice(html.indexOf('<svg '), html.indexOf('</svg>'));
  for (const track of ['claims', 'runs', 'edits']) expect(svg).toContain(`>${track}</text>`);
  expect(svg.match(/class="claim /g)).toHaveLength(2);
  expect(svg.match(/class="run /g)).toHaveLength(1);
  expect(svg.match(/class="edit /g)).toHaveLength(5);
  expect(svg.match(/class="turn"/g)).toHaveLength(1);
  expect(svg.match(/<title>/g)).toHaveLength(9);

  // x is the rank of the event: nine marks, one step apart, no two at the same position.
  const positions = [...svg.matchAll(/<g><title>.*?<\/title><(?:line class="turn" x1|circle class="run \w+" cx|rect class="[\w -]+" x)="(\d+)"/g)].map((match) => Number(match[1]));
  expect(positions).toHaveLength(9);
  expect(new Set(positions).size).toBe(9);
  expect(svg.indexOf('prompt: a new turn starts')).toBeLessThan(svg.indexOf('run passed: python3 -m pytest'));
  expect(svg.indexOf('run passed: python3 -m pytest')).toBeLessThan(svg.indexOf('edit src/cart.py (tool)'));
  expect(svg.indexOf('edit README.md (tool, docs or scratch path')).toBeLessThan(svg.indexOf('STALE tests:'));
});

test('status is carried by shape and text, not by colour alone', () => {
  const report = staleReport();
  report.runs = [run(), run({ seq: 13, status: 'failed', summary: '1 failed' }), run({ seq: 14, status: 'unknown', summary: null, unknownReason: 'status-masked' })];
  const html = renderHtml(document({ sessions: [report] }));
  expect(html).toContain('<circle class="run passed"');
  expect(html).toContain('<path class="run failed"');
  expect(html).toContain('<circle class="run unknown"');
  expect(html).toContain('class="letter"');
  expect(html).toMatch(/<text class="letter" x="\d+" y="\d+">S<\/text>/);
  expect(html).toContain('<span class="verdict v-STALE">STALE</span>');
  expect(html).toContain('<rect class="edit other"');
  expect(html).toContain('filled circle passed, cross failed, hollow circle no readable result');
});

test('the ledger table shows the evidence lines, and the card its tables', () => {
  const html = renderHtml(cardDocument());
  expect(html).toContain('<b>run</b> 09:16 <code>python3 -m pytest -q 2&gt;&amp;1 | tail -3</code>');
  expect(html).toContain('<b>result</b> 212 passed in 4.31s  (exit status hidden by pipe)');
  expect(html).toContain('<b>edits</b> 09:18 src/cart.py, 09:19 src/price.py, 09:21 src/tax.py');
  expect(html).toContain('<h3>By claim</h3>');
  expect(html).toContain('<tr><td>tests</td><td class="n">1</td><td class="n">1</td><td class="n">1</td><td class="n">0</td></tr>');
  expect(html).toContain('<h3>Why UNPROVEN</h3>');
  expect(html).toContain('7 claims: 2 proven, 1 stale, 1 contradicted, 3 unproven');
  expect(html.indexOf('Report card')).toBeLessThan(html.indexOf('<section class="session">'));
});

test('a session without claims still gets its timeline', () => {
  const html = renderHtml(document({ sessions: [emptyReport()] }));
  expect(html).toContain('No claims about tests, build, lint or typecheck in this session. Runs seen: 1. Edits seen: 5.');
  expect(html).toContain('<svg ');
  expect(html).toContain('session b2c3d4e5 (untitled)');
});
