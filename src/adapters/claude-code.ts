import { createReadStream } from 'node:fs';
import { basename, extname, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { SayswhoError } from '../errors.js';
import type { ReadOptions, Session, SessionEvent, SessionMeta } from '../types.js';
import { cannotRead } from './read-error.js';

type Json = Record<string, unknown>;

/** Records that are not part of the conversation write `type` first; their value decides without parsing. */
const TYPE_FIRST = /^\{"type":"([a-z-]+)"/;
const READ_TYPES = new Set(['user', 'assistant', 'attachment', 'system', 'ai-title']);
const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
const EXIT_CODE = /^Exit code (\d+)/;
const STALE_READ_NOTE =
  /\[This command modified (\d+) files? you've previously read: (.+)\. Call Read before editing\.\]\s*$/;
/** Openings of `user` text the harness wrote itself; used only when a record has no `origin`. */
const HARNESS_TEXT_PREFIXES = [
  '<task-notification>',
  '<system-reminder>',
  '<local-command',
  '<command-name>',
  '[Request interrupted',
  '<bash-',
];

interface PendingTool {
  name: string;
  command: string | null;
  runInBackground: boolean;
  editPath: string | null;
  cwd: string | null;
}

interface OpenMessage {
  seq: number;
  timestamp: string | null;
  stopReason: string | null;
  records: number;
  blocks: { index: number; text: string }[];
}

function isObject(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stringOrNull(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

/** Text of a `content` value: the string itself, or the `text` items of a block list joined by newlines. */
function flattenText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  const parts: string[] = [];
  for (const item of content) {
    if (isObject(item) && item.type === 'text' && typeof item.text === 'string') parts.push(item.text);
  }
  return parts.join('\n');
}

function originKind(holder: Json): string | null | undefined {
  if (holder.origin === undefined || holder.origin === null) return undefined;
  return isObject(holder.origin) ? stringOrNull(holder.origin.kind) : null;
}

class SessionBuilder {
  private readonly meta: SessionMeta;
  private readonly events: SessionEvent[] = [];
  private readonly seenUuids = new Set<string>();
  private readonly pending = new Map<string, PendingTool>();
  /**
   * The command whose result said it modified N files, until the next record that is not a file-changed notice.
   * The notices that follow it directly report that command's own writes, at most N of them.
   */
  private noticeRun: { seq: number; budget: number } | null = null;
  private readonly messages = new Map<string, OpenMessage>();
  private readonly keepOutput: (command: string) => boolean;
  private sessionId: string | null = null;
  private recognisedLines = 0;
  private genericDocument = false;

  constructor(path: string, options: ReadOptions) {
    this.keepOutput = options.keepOutput ?? (() => true);
    this.meta = {
      id: basename(path, extname(path)),
      path: resolve(path),
      harness: 'claude-code',
      cwd: null,
      title: null,
      versions: [],
      startedAt: null,
      endedAt: null,
      lineCount: 0,
      skippedLines: 0,
    };
  }

  line(line: string): void {
    const seq = this.meta.lineCount++;
    const typeFirst = TYPE_FIRST.exec(line);
    if (typeFirst !== null && !READ_TYPES.has(typeFirst[1] as string)) {
      this.recognisedLines++;
      return;
    }
    let rec: unknown;
    try {
      rec = JSON.parse(line);
    } catch {
      this.meta.skippedLines++;
      return;
    }
    if (!isObject(rec)) return;
    this.recognisedLines++;
    if (seq === 0 && rec.sayswho !== undefined && Array.isArray(rec.events)) this.genericDocument = true;

    const type = rec.type;
    if (type === 'ai-title') {
      if (typeof rec.aiTitle === 'string') this.meta.title = rec.aiTitle;
      return;
    }
    if (type !== 'user' && type !== 'assistant' && type !== 'attachment' && type !== 'system') return;
    if (typeof rec.uuid === 'string') {
      if (this.seenUuids.has(rec.uuid)) return;
      this.seenUuids.add(rec.uuid);
    }

    const timestamp = stringOrNull(rec.timestamp);
    this.noteEnvelope(rec, timestamp);
    if (type === 'assistant') this.assistant(rec, seq, timestamp);
    else if (type === 'user') this.user(rec, seq, timestamp);
    else if (type === 'attachment') this.attachment(rec, seq, timestamp);
  }

  finish(): Session {
    if (this.genericDocument || (this.recognisedLines === 0 && this.meta.skippedLines > 0)) {
      throw new SayswhoError(
        'input',
        `${this.meta.path} is not a Claude Code session log: no line holds a session record`,
        'A generic JSON transcript is read with --input <file>, not --session.',
      );
    }
    for (const [messageId, message] of this.messages) {
      if (message.stopReason !== 'end_turn' || message.blocks.length === 0) continue;
      const text = message.blocks
        .sort((a, b) => a.index - b.index)
        .map((block) => block.text)
        .join('\n\n');
      this.events.push({ kind: 'message', seq: message.seq, timestamp: message.timestamp, messageId, text });
    }
    this.events.sort((a, b) => a.seq - b.seq);
    if (this.sessionId !== null) this.meta.id = this.sessionId;
    return { meta: this.meta, events: this.events };
  }

  private noteEnvelope(rec: Json, timestamp: string | null): void {
    const meta = this.meta;
    if (meta.cwd === null && typeof rec.cwd === 'string') meta.cwd = rec.cwd;
    if (this.sessionId === null && typeof rec.sessionId === 'string' && rec.isSidechain !== true) {
      this.sessionId = rec.sessionId;
    }
    if (typeof rec.version === 'string' && !meta.versions.includes(rec.version)) meta.versions.push(rec.version);
    if (timestamp !== null) {
      meta.startedAt ??= timestamp;
      meta.endedAt = timestamp;
    }
  }

  private assistant(rec: Json, seq: number, timestamp: string | null): void {
    this.noticeRun = null;
    const message = rec.message;
    if (!isObject(message) || message.model === '<synthetic>') return;
    const messageId = message.id;
    if (typeof messageId !== 'string' || !messageId.startsWith('msg_')) return;

    let open = this.messages.get(messageId);
    if (open === undefined) {
      open = { seq, timestamp, stopReason: null, records: 0, blocks: [] };
      this.messages.set(messageId, open);
    }
    const arrival = open.records++;
    if (typeof message.stop_reason === 'string') open.stopReason = message.stop_reason;

    const block = Array.isArray(message.content) ? message.content[0] : undefined;
    if (!isObject(block)) return;
    if (block.type === 'text' && typeof block.text === 'string') {
      // A subagent's report goes to the parent agent, not to the user. Its runs and edits below still count.
      if (rec.isSidechain === true) return;
      // Every record of a message repeats its stop_reason, so narration of tool-calling messages is never kept.
      if (open.stopReason !== null && open.stopReason !== 'end_turn') return;
      const index = typeof rec.apiBlockIndex === 'number' ? rec.apiBlockIndex : arrival;
      open.blocks.push({ index, text: block.text });
    } else if (block.type === 'tool_use' && typeof block.id === 'string') {
      const input = isObject(block.input) ? block.input : {};
      const name = typeof block.name === 'string' ? block.name : '';
      this.pending.set(block.id, {
        name,
        command: name === 'Bash' ? String(input.command ?? '') : null,
        runInBackground: input.run_in_background === true,
        editPath: stringOrNull(input.file_path) ?? stringOrNull(input.notebook_path),
        cwd: stringOrNull(rec.cwd),
      });
    }
  }

  private user(rec: Json, seq: number, timestamp: string | null): void {
    this.noticeRun = null;
    const content = isObject(rec.message) ? rec.message.content : undefined;
    const results = Array.isArray(content)
      ? content.filter((block): block is Json => isObject(block) && block.type === 'tool_result')
      : [];
    if (results.length > 0) {
      for (const block of results) this.toolResult(rec, block, seq, timestamp);
      return;
    }

    const kind = originKind(rec);
    const typedByHuman =
      kind === undefined
        ? rec.toolUseResult === undefined &&
          rec.isMeta !== true &&
          rec.isCompactSummary !== true &&
          !startsWithHarnessText(flattenText(content))
        : kind === 'human';
    if (typedByHuman) this.events.push({ kind: 'prompt', seq, timestamp });
  }

  private toolResult(rec: Json, block: Json, seq: number, timestamp: string | null): void {
    const toolUseId = block.tool_use_id;
    if (typeof toolUseId !== 'string') return;
    const tool = this.pending.get(toolUseId);
    if (tool === undefined) return;
    this.pending.delete(toolUseId);

    const text = flattenText(block.content);
    const isError = block.is_error === true;
    const exit = EXIT_CODE.exec(text);
    const denied =
      (rec.toolDenialKind !== undefined && rec.toolDenialKind !== null) ||
      (isError && tool.name === 'Bash' && exit === null);
    if (denied) {
      this.events.push({ kind: 'denied', seq, timestamp, toolName: tool.name, command: tool.command });
      return;
    }

    if (tool.name === 'Bash') {
      const tur = isObject(rec.toolUseResult) ? rec.toolUseResult : {};
      const command = tool.command ?? '';
      this.events.push({
        kind: 'run',
        seq,
        timestamp,
        toolUseId,
        command,
        cwd: tool.cwd,
        output: this.keepOutput(command) ? text : '',
        isError,
        exitCode: isError && exit !== null ? Number(exit[1]) : null,
        background: tool.runInBackground || typeof tur.backgroundTaskId === 'string',
        persisted: text.startsWith('<persisted-output>') || typeof tur.persistedOutputPath === 'string',
        exitStatusRecorded: true,
        benignNonZero: typeof tur.returnCodeInterpretation === 'string',
        harnessFailureFlag: stringOrNull(tur.hiddenRunFailure),
      });
      const note = STALE_READ_NOTE.exec(text);
      if (note !== null) this.noticeRun = { seq, budget: Number(note[1]) };
      for (const path of shellEditPaths(tur, text)) {
        this.events.push({ kind: 'edit', seq, timestamp, path: absolutise(path, tool.cwd), source: 'shell' });
      }
      return;
    }

    if (EDIT_TOOLS.has(tool.name) && !isError && tool.editPath !== null) {
      this.events.push({ kind: 'edit', seq, timestamp, path: absolutise(tool.editPath, tool.cwd), source: 'tool' });
    }
  }

  private attachment(rec: Json, seq: number, timestamp: string | null): void {
    const attachment = rec.attachment;
    if (!isObject(attachment)) return;
    if (attachment.type === 'queued_command' && originKind(attachment) === 'human') {
      this.events.push({ kind: 'prompt', seq, timestamp });
    } else if (attachment.type === 'edited_text_file' && typeof attachment.filename === 'string') {
      const path = absolutise(attachment.filename, stringOrNull(rec.cwd));
      const own = this.noticeRun;
      if (own !== null && own.budget > 0) {
        own.budget -= 1;
        this.events.push({ kind: 'edit', seq: own.seq, timestamp, path, source: 'shell' });
      } else {
        this.events.push({ kind: 'edit', seq, timestamp, path, source: 'external' });
      }
    }
  }
}

function startsWithHarnessText(text: string): boolean {
  return HARNESS_TEXT_PREFIXES.some((prefix) => text.startsWith(prefix));
}

function absolutise(path: string, cwd: string | null): string {
  return cwd === null ? path : resolve(cwd, path);
}

/** Files a Bash call changed: the harness's own diff when present, otherwise its "modified files" note. */
function shellEditPaths(tur: Json, text: string): string[] {
  const paths = new Set<string>();
  const diff = tur.bashEditDiff;
  if (isObject(diff)) {
    if (Array.isArray(diff.files)) {
      for (const file of diff.files) {
        if (isObject(file) && typeof file.filePath === 'string') paths.add(file.filePath);
      }
    }
    if (Array.isArray(diff.changedFiles)) {
      for (const file of diff.changedFiles) {
        if (typeof file === 'string') paths.add(file);
      }
    }
  }
  if (paths.size === 0) {
    const note = STALE_READ_NOTE.exec(text);
    if (note !== null) {
      for (const path of (note[2] as string).split(', ')) paths.add(path);
    }
  }
  return [...paths];
}

/** Streams a Claude Code session transcript (JSONL) and returns its normalised events in file order. */
export function readClaudeSession(path: string, options: ReadOptions = {}): Promise<Session> {
  return new Promise<Session>((resolvePromise, reject) => {
    const builder = new SessionBuilder(path, options);
    let failed = false;
    const fail = (error: unknown): void => {
      if (failed) return;
      failed = true;
      lines.close();
      reject(cannotRead(path, error));
    };
    const stream = createReadStream(path, { encoding: 'utf8' });
    // Registered before readline attaches: readline re-emits input errors on itself, and an unhandled one throws.
    stream.on('error', fail);
    const lines = createInterface({ input: stream, crlfDelay: Infinity });
    lines.on('error', fail);
    lines.on('line', (line) => builder.line(line));
    lines.on('close', () => {
      if (failed) return;
      try {
        resolvePromise(builder.finish());
      } catch (error) {
        reject(error);
      }
    });
  });
}
