import { closeSync, openSync, statSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { readClaudeSession } from '../../src/adapters/claude-code.js';
import { assistant, human, scratchDir, text, toolResult, toolUse } from './helpers.js';

const MB = 1024 * 1024;
const TURNS = 220;
const dir = scratchDir();

/**
 * A 60 MB session with the byte mix of a real one: most bytes sit in replay-log blobs and in the output of
 * commands that are not test runs, and a small share in runner output worth keeping.
 */
function writeLargeSession(path: string): void {
  const blobBody = 'x'.repeat(100_000);
  const catOutput = 'log line that is not runner output\n'.repeat(1_200);
  const fd = openSync(path, 'w');
  const put = (record: unknown): void => {
    writeSync(fd, `${typeof record === 'string' ? record : JSON.stringify(record)}\n`);
  };
  put(human('work through the backlog'));
  for (let turn = 0; turn < TURNS; turn++) {
    const blob = `{"type":"api-request-blob","hash":"${turn}","message":{"role":"assistant","content":[{"type":"text","text":"All tests pass. ${blobBody}"}]},"sessionId":"s"}`;
    put(assistant(`msg_cat_${turn}`, 'tool_use', toolUse(`toolu_cat_${turn}`, 'Bash', { command: 'cat build.log' })));
    put(toolResult(`toolu_cat_${turn}`, catOutput, { isError: false, toolUseResult: { stdout: catOutput, stderr: '' } }));
    put(blob);
    put(assistant(`msg_test_${turn}`, 'tool_use', toolUse(`toolu_test_${turn}`, 'Bash', { command: 'npm test' })));
    put(toolResult(`toolu_test_${turn}`, ' Tests  12 passed (12)', { isError: false }));
    put(assistant(`msg_done_${turn}`, 'end_turn', text('All 12 tests pass.')));
    put(blob);
  }
  closeSync(fd);
}

it('reads a 60 MB session in under 10 s with under 150 MB of RSS growth', async () => {
  const path = join(dir, 'large.jsonl');
  writeLargeSession(path);
  expect(statSync(path).size).toBeGreaterThan(60 * MB);

  const rssBefore = process.memoryUsage().rss;
  const startedAt = performance.now();
  const session = await readClaudeSession(path, { keepOutput: (command) => command === 'npm test' });
  const elapsedMs = performance.now() - startedAt;
  const rssGrowth = process.memoryUsage().rss - rssBefore;

  expect(session.meta.lineCount).toBe(1 + TURNS * 7);
  expect(session.meta.skippedLines).toBe(0);
  const count = (kind: string): number => session.events.filter((event) => event.kind === kind).length;
  expect([count('prompt'), count('run'), count('message')]).toEqual([1, TURNS * 2, TURNS]);
  const retained = session.events.reduce((bytes, event) => bytes + (event.kind === 'run' ? event.output.length : 0), 0);
  expect(retained).toBe(TURNS * ' Tests  12 passed (12)'.length);
  expect(elapsedMs).toBeLessThan(10_000);
  expect(rssGrowth).toBeLessThan(150 * MB);
});
