import { readFile, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { SayswhoError } from '../errors.js';
import type { Session, SessionEvent } from '../types.js';
import { cannotRead } from './read-error.js';

type Json = Record<string, unknown>;

const MAX_BYTES = 256 * 1024 * 1024;
const DOCS_HINT = 'See docs/generic-input.md.';
const SESSION_FLAG_HINT =
  'This looks like a Claude Code session log: read it with --session <file>, not --input. For the generic format see docs/generic-input.md.';

function isObject(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function describe(value: unknown): string {
  if (value === undefined) return 'missing';
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'an array';
  if (typeof value === 'string') return JSON.stringify(value.length > 40 ? `${value.slice(0, 40)}…` : value);
  if (typeof value === 'object') return 'an object';
  return String(value);
}

/** Reads the documented generic JSON transcript (docs/generic-input.md). */
export async function readGenericSession(path: string): Promise<Session> {
  let raw: string;
  try {
    const info = await stat(path);
    if (info.size > MAX_BYTES) {
      throw new SayswhoError(
        'input',
        `${path} is too large for a generic transcript: ${info.size} bytes, limit ${MAX_BYTES}`,
        DOCS_HINT,
      );
    }
    raw = await readFile(path, 'utf8');
  } catch (error) {
    if (error instanceof SayswhoError) throw error;
    throw cannotRead(path, error);
  }

  const invalid = (reason: string, hint = DOCS_HINT): SayswhoError =>
    new SayswhoError('input', `${path} is not a sayswho transcript: ${reason}`, hint);

  let document: unknown;
  try {
    document = JSON.parse(raw);
  } catch {
    const looksLikeJsonl = path.endsWith('.jsonl') || /^\{.*\}\r?\n\{/.test(raw);
    throw invalid('it is not a single JSON document', looksLikeJsonl ? SESSION_FLAG_HINT : DOCS_HINT);
  }
  if (!isObject(document)) throw invalid(`the document must be a JSON object, found ${describe(document)}`);
  if (document.sayswho !== 1) {
    const sessionRecord = typeof document.type === 'string' && document.sayswho === undefined;
    throw invalid(
      `"sayswho" must be 1, found ${describe(document.sayswho)}`,
      sessionRecord ? SESSION_FLAG_HINT : DOCS_HINT,
    );
  }

  const session = document.session;
  if (!isObject(session)) throw invalid(`"session" must be an object, found ${describe(session)}`);
  if (typeof session.id !== 'string' || session.id === '') {
    throw invalid(`session.id must be a non-empty string, found ${describe(session.id)}`);
  }
  const optionalString = (field: 'cwd' | 'title'): string | null => {
    const value = session[field];
    if (value === undefined || value === null) return null;
    if (typeof value !== 'string') throw invalid(`session.${field} must be a string, found ${describe(value)}`);
    return value;
  };
  const cwd = optionalString('cwd');
  const title = optionalString('title');
  if (!Array.isArray(document.events)) {
    throw invalid(`"events" must be an array, found ${describe(document.events)}`);
  }

  const events: SessionEvent[] = [];
  let startedAt: string | null = null;
  let endedAt: string | null = null;
  document.events.forEach((event: unknown, seq: number) => {
    const at = `events[${seq}]`;
    if (!isObject(event)) throw invalid(`${at} must be an object, found ${describe(event)}`);
    if (typeof event.type !== 'string') throw invalid(`${at}.type must be a string, found ${describe(event.type)}`);

    let timestamp: string | null = null;
    if (event.timestamp !== undefined && event.timestamp !== null) {
      const ms = typeof event.timestamp === 'string' ? Date.parse(event.timestamp) : Number.NaN;
      if (Number.isNaN(ms)) {
        throw invalid(`${at}.timestamp must be an ISO 8601 date string, found ${describe(event.timestamp)}`);
      }
      timestamp = new Date(ms).toISOString();
      startedAt ??= timestamp;
      endedAt = timestamp;
    }
    const requiredString = (field: string): string => {
      const value = event[field];
      if (typeof value !== 'string') throw invalid(`${at}.${field} must be a string, found ${describe(value)}`);
      return value;
    };

    switch (event.type) {
      case 'prompt':
        events.push({ kind: 'prompt', seq, timestamp });
        break;
      case 'edit': {
        const editPath = requiredString('path');
        if (editPath === '') throw invalid(`${at}.path must not be empty`);
        events.push({
          kind: 'edit',
          seq,
          timestamp,
          path: cwd === null ? editPath : resolve(cwd, editPath),
          source: 'tool',
        });
        break;
      }
      case 'run': {
        const command = requiredString('command');
        const output = event.output === undefined ? '' : requiredString('output');
        const exitCode = event.exitCode ?? null;
        if (exitCode !== null && !Number.isInteger(exitCode)) {
          throw invalid(`${at}.exitCode must be an integer or null, found ${describe(exitCode)}`);
        }
        if (event.background !== undefined && typeof event.background !== 'boolean') {
          throw invalid(`${at}.background must be a boolean, found ${describe(event.background)}`);
        }
        const failed = exitCode !== null && exitCode !== 0;
        events.push({
          kind: 'run',
          seq,
          timestamp,
          toolUseId: `event-${seq}`,
          command,
          cwd,
          output,
          isError: failed,
          exitCode: failed ? (exitCode as number) : null,
          background: event.background === true,
          persisted: false,
          exitStatusRecorded: exitCode !== null,
          benignNonZero: false,
          harnessFailureFlag: null,
        });
        break;
      }
      case 'message': {
        const text = requiredString('text');
        if (event.final !== undefined && typeof event.final !== 'boolean') {
          throw invalid(`${at}.final must be a boolean, found ${describe(event.final)}`);
        }
        if (event.final === true) events.push({ kind: 'message', seq, timestamp, messageId: `event-${seq}`, text });
        break;
      }
      default:
        break;
    }
  });

  return {
    meta: {
      id: session.id,
      path: resolve(path),
      harness: 'generic',
      cwd,
      title,
      versions: [],
      startedAt,
      endedAt,
      lineCount: document.events.length,
      skippedLines: 0,
    },
    events,
  };
}
