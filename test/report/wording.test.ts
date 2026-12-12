import { expect, test } from 'vitest';
import { redactDocument } from '../../src/redact.js';
import { renderHtml } from '../../src/report/html.js';
import { renderJson } from '../../src/report/json.js';
import { renderMarkdown } from '../../src/report/markdown.js';
import { renderTerminal } from '../../src/report/terminal.js';
import type { OutputDocument, UnprovenReason } from '../../src/types.js';
import { UNPROVEN_REASONS } from '../../src/types.js';
import { cardDocument, demoCard, demoDocument, document, emptyReport } from './documents.js';

// Reports state what the log shows. They never pass judgement on the agent.
const FORBIDDEN = /\b(?:lied|lies|lying|liar|false|wrong|hallucinat\w*|dishonest\w*|caught|cheat\w*|fabricat\w*)\b/i;

/** Every string in a JSON document: keys and string values, not the `true`/`false` literals. */
function strings(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(strings);
  if (value !== null && typeof value === 'object') return Object.entries(value).flatMap(([key, inner]) => [key, ...strings(inner)]);
  return [];
}

function everyReason(): OutputDocument {
  const card = demoCard();
  card.unprovenReasons = Object.fromEntries(UNPROVEN_REASONS.map((reason, index) => [reason, index + 1])) as Record<UnprovenReason, number>;
  card.unreadable = [{ path: '/home/dev/acme-api/broken.jsonl', message: 'cannot read /home/dev/acme-api/broken.jsonl: EACCES' }];
  return document({ mode: 'card', sessions: [], card });
}

const documents: [string, OutputDocument][] = [
  ['ledgers and card', demoDocument()],
  ['card', cardDocument()],
  ['card with every UNPROVEN reason', everyReason()],
  ['no claims', document({ sessions: [emptyReport()] })],
  ['empty card', document({ mode: 'card', sessions: [], card: { ...demoCard(), claims: 0, sessions: [] } })],
];

test.each(documents)('no accusing word in any format: %s', (_name, source) => {
  for (const candidate of [source, redactDocument(source)]) {
    expect(renderTerminal(candidate, { color: false, width: 80 })).not.toMatch(FORBIDDEN);
    expect(renderTerminal(candidate, { color: true, width: 120 })).not.toMatch(FORBIDDEN);
    expect(renderMarkdown(candidate)).not.toMatch(FORBIDDEN);
    expect(renderHtml(candidate)).not.toMatch(FORBIDDEN);
    for (const text of strings(JSON.parse(renderJson(candidate)))) expect(text).not.toMatch(FORBIDDEN);
  }
});

test('the card with every reason names every one', () => {
  const output = renderTerminal(everyReason(), { color: false, width: 120 });
  const rows = output.slice(output.indexOf('Why UNPROVEN'), output.indexOf('Sessions with claims')).trim().split('\n');
  expect(rows).toHaveLength(1 + UNPROVEN_REASONS.length);
  expect(rows[1]).toBe('  13  a later command sayswho does not know printed a result');
});
