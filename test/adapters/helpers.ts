import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll } from 'vitest';

export const CWD = '/home/dev/acme-api';
export const FIXTURES = join(import.meta.dirname, '..', '..', 'fixtures');

type Json = Record<string, unknown>;

/** A temp directory removed when the test file finishes. Resolved, because the temp root is a symlink on macOS. */
export function scratchDir(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'sayswho-adapters-')));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** Writes records (objects are serialised, strings are written verbatim) as one JSONL file. */
export function writeLines(dir: string, name: string, lines: (Json | string)[]): string {
  const path = join(dir, name);
  writeFileSync(path, lines.map((line) => (typeof line === 'string' ? line : JSON.stringify(line)) + '\n').join(''));
  return path;
}

let counter = 0;
function envelope(time: string): Json {
  counter++;
  return {
    uuid: `00000000-0000-4000-8000-${String(counter).padStart(12, '0')}`,
    timestamp: `2026-12-12T${time}.000Z`,
    cwd: CWD,
    sessionId: 'e0000000-0000-4000-8000-000000000000',
    version: '2.1.341',
  };
}

export function human(text: string, time = '09:00:00', extra: Json = {}): Json {
  return {
    type: 'user',
    message: { role: 'user', content: [{ type: 'text', text }] },
    origin: { kind: 'human' },
    ...envelope(time),
    ...extra,
  };
}

/** One assistant record: a single content block of the API message `messageId`. */
export function assistant(
  messageId: string,
  stopReason: string | null,
  block: Json,
  time = '09:00:01',
  extra: Json = {},
): Json {
  return {
    message: { model: 'claude-opus-5-5', id: messageId, role: 'assistant', content: [block], stop_reason: stopReason },
    type: 'assistant',
    ...envelope(time),
    ...extra,
  };
}

export const text = (value: string): Json => ({ type: 'text', text: value });
export const thinking = (): Json => ({ type: 'thinking', thinking: '', signature: 'Es==' });
export const toolUse = (id: string, name: string, input: Json): Json => ({ type: 'tool_use', id, name, input });

export function toolResult(
  id: string,
  content: unknown,
  options: { isError?: boolean; toolUseResult?: unknown; time?: string; extra?: Json } = {},
): Json {
  const block: Json = { tool_use_id: id, type: 'tool_result', content };
  if (options.isError !== undefined) block.is_error = options.isError;
  const record: Json = { type: 'user', message: { role: 'user', content: [block] } };
  if (options.toolUseResult !== undefined) record.toolUseResult = options.toolUseResult;
  return { ...record, ...envelope(options.time ?? '09:00:02'), ...options.extra };
}

export function attachment(body: Json, time = '09:00:03'): Json {
  return { type: 'attachment', attachment: body, ...envelope(time) };
}
