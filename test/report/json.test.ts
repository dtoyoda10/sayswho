import { expect, test } from 'vitest';
import { renderJson } from '../../src/report/json.js';
import type { OutputDocument } from '../../src/types.js';
import { demoDocument, document } from './documents.js';

/** The same data with every object's keys in reverse insertion order. */
function reversed<T>(value: T): T {
  if (Array.isArray(value)) return value.map(reversed) as T;
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).reverse().map(([key, inner]) => [key, reversed(inner)])) as T;
}

test('round trip: the output parses back to the document', () => {
  const output = renderJson(demoDocument());
  expect(JSON.parse(output)).toEqual(demoDocument());
  expect(output.endsWith('}\n')).toBe(true);
  expect(output).toContain('\n  "tool": "sayswho",\n  "version": "0.1.0",\n  "schema": 1,\n  "mode": "ledger",\n  "redacted": false,');
});

test('key order is fixed, whatever order the caller built its objects in', () => {
  const output = renderJson(reversed(demoDocument()));
  expect(output).toBe(renderJson(demoDocument()));

  const parsed = JSON.parse(output) as OutputDocument;
  expect(Object.keys(parsed)).toEqual(['tool', 'version', 'schema', 'mode', 'redacted', 'sessions', 'card']);
  const report = parsed.sessions[0];
  const claim = report?.claims[0];
  expect(Object.keys(report ?? {})).toEqual(['session', 'claims', 'runs', 'edits', 'prompts', 'totals']);
  expect(Object.keys(report?.session ?? {})).toEqual([
    'id', 'path', 'harness', 'cwd', 'title', 'versions', 'startedAt', 'endedAt', 'lineCount', 'skippedLines',
  ]);
  expect(Object.keys(claim ?? {})).toEqual([
    'id', 'kind', 'sentence', 'patternId', 'seq', 'timestamp', 'verdict', 'reason', 'explanation', 'run', 'editsAfter',
  ]);
  expect(Object.keys(claim?.run ?? {})).toEqual([
    'seq', 'timestamp', 'command', 'runner', 'kinds', 'status', 'basis', 'summary', 'counts', 'unknownReason', 'masks', 'filters', 'notes',
  ]);
  expect(Object.keys(claim?.editsAfter[0] ?? {})).toEqual(['seq', 'timestamp', 'path', 'source', 'relevant']);
  expect(Object.keys(report?.totals ?? {})).toEqual(['PROVEN', 'STALE', 'CONTRADICTED', 'UNPROVEN']);
  expect(Object.keys(parsed.card ?? {})).toEqual([
    'sessionsScanned', 'sessionsWithClaims', 'unreadable', 'claims', 'totals', 'byKind', 'unprovenReasons', 'sessions',
  ]);
  expect(Object.keys(parsed.card?.byKind ?? {})).toEqual(['tests', 'build', 'lint', 'typecheck']);
  expect(Object.keys(parsed.card?.unprovenReasons ?? {})[0]).toBe('no-matching-run');
  expect(Object.keys(parsed.card?.sessions[0] ?? {})).toEqual(['id', 'title', 'startedAt', 'totals']);
});

test('the output carries no generation time: two renders are byte-identical', () => {
  expect(renderJson(demoDocument())).toBe(renderJson(demoDocument()));
  expect(renderJson(document())).toContain('\n  "card": null\n}\n');
});

test('an empty document renders', () => {
  expect(JSON.parse(renderJson(document({ sessions: [] })))).toEqual(document({ sessions: [] }));
});
