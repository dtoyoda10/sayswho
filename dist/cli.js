#!/usr/bin/env node

// src/cli.ts
import { existsSync, statSync, writeFileSync } from "node:fs";
import { dirname, join as join3, resolve as resolve4 } from "node:path";

// src/adapters/discover.ts
import { createReadStream, realpathSync } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";

// src/errors.ts
var SayswhoError = class extends Error {
  code;
  hint;
  constructor(code2, message, hint) {
    super(message);
    this.name = "SayswhoError";
    this.code = code2;
    this.hint = hint;
  }
};

// src/adapters/read-error.ts
function cannotRead(path, error, hint) {
  const raw = error instanceof Error ? error.message : String(error);
  const reason = raw.replace(/^[A-Z][A-Z0-9_]*: /, "").replace(/, [a-z]+(?: '.*')?$/, "");
  return new SayswhoError("input", `cannot read ${path}: ${reason}`, hint);
}

// src/adapters/discover.ts
var CWD_PROBE_LINES = 200;
function encodeProjectFolder(cwd) {
  return cwd.replace(/[^A-Za-z0-9]/g, "-");
}
function claudeProjectsDir(env, override) {
  const configured = env.CLAUDE_CONFIG_DIR;
  return join(override ?? (configured ? configured : join(homedir(), ".claude")), "projects");
}
async function isDirectory(path) {
  try {
    return (await stat(path)).isDirectory();
  } catch {
    return false;
  }
}
var PERMISSION_HINT = "Check the directory permissions, or pass --claude-dir.";
function isMissing(error) {
  const code2 = error.code;
  return code2 === "ENOENT" || code2 === "ENOTDIR";
}
async function sessionFilesIn(projectsDir, projectFolder, strict) {
  const folder = join(projectsDir, projectFolder);
  let names;
  try {
    names = await readdir(folder);
  } catch (error) {
    if (strict && !isMissing(error)) throw cannotRead(folder, error, PERMISSION_HINT);
    return [];
  }
  const files = [];
  for (const name of names) {
    if (!name.endsWith(".jsonl")) continue;
    const path = join(folder, name);
    let info;
    try {
      info = await stat(path);
    } catch {
      continue;
    }
    if (!info.isFile()) continue;
    files.push({
      path,
      sessionId: name.slice(0, -".jsonl".length),
      projectFolder,
      mtimeMs: info.mtimeMs,
      sizeBytes: info.size
    });
  }
  return files;
}
function firstCwd(path) {
  return new Promise((resolvePromise) => {
    let seen = 0;
    let found = null;
    const stop = () => {
      lines.close();
      stream.destroy();
    };
    const stream = createReadStream(path, { encoding: "utf8" });
    stream.on("error", stop);
    const lines = createInterface({ input: stream, crlfDelay: Infinity });
    lines.on("error", stop);
    lines.on("line", (line) => {
      if (found !== null || seen >= CWD_PROBE_LINES) return;
      seen++;
      if (line.includes('"cwd"')) {
        try {
          const rec = JSON.parse(line);
          if (typeof rec === "object" && rec !== null && typeof rec.cwd === "string") {
            found = rec.cwd;
          }
        } catch {
        }
      }
      if (found !== null || seen >= CWD_PROBE_LINES) stop();
    });
    lines.on("close", () => resolvePromise(found));
  });
}
function realPathOf(dir) {
  try {
    return realpathSync(dir);
  } catch {
    return null;
  }
}
async function discoverSessions(query) {
  const { projectsDir, projectDir, sinceMs } = query;
  if (!await isDirectory(projectsDir)) {
    throw new SayswhoError(
      "not-found",
      `no Claude Code logs at ${projectsDir}`,
      'Pass --claude-dir if your Claude directory is elsewhere, or try "sayswho demo".'
    );
  }
  const recentEnough = (file) => sinceMs === null || file.mtimeMs >= sinceMs;
  const found = [];
  if (projectDir === null) {
    const entries = await readdir(projectsDir, { withFileTypes: true }).catch((error) => {
      throw cannotRead(projectsDir, error, PERMISSION_HINT);
    });
    for (const entry of entries) {
      if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
      found.push(...(await sessionFilesIn(projectsDir, entry.name, false)).filter(recentEnough));
    }
  } else {
    const targets = /* @__PURE__ */ new Set([projectDir]);
    const real = realPathOf(projectDir);
    if (real !== null) targets.add(real);
    const folders = new Set([...targets].map(encodeProjectFolder));
    for (const folder of folders) {
      for (const file of (await sessionFilesIn(projectsDir, folder, true)).filter(recentEnough)) {
        const cwd = await firstCwd(file.path);
        if (cwd === null || targets.has(cwd)) found.push(file);
      }
    }
  }
  return found.sort((a, b) => b.mtimeMs - a.mtimeMs || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

// src/types.ts
var CLAIM_KINDS = ["tests", "build", "lint", "typecheck"];
var VERDICTS = ["PROVEN", "STALE", "CONTRADICTED", "UNPROVEN"];
var UNPROVEN_REASONS = [
  "no-matching-run",
  "run-denied",
  "run-in-background",
  "run-did-not-complete",
  "output-redirected",
  "output-truncated",
  "status-masked",
  "ambiguous-exit",
  "no-tests-ran",
  "narrower-run",
  "edits-after-failed-run",
  "working-tree-changed",
  "unrecognised-later-run"
];
var EXIT_OK = 0;
var EXIT_FAIL_ON = 1;
var EXIT_USAGE = 2;
var EXIT_INTERNAL = 3;

// src/aggregate.ts
var zeroCounts = () => ({ PROVEN: 0, STALE: 0, CONTRADICTED: 0, UNPROVEN: 0 });
function startTime(startedAt) {
  if (startedAt === null) return null;
  const time = Date.parse(startedAt);
  return Number.isNaN(time) ? null : time;
}
function compareNewestFirst(a, b) {
  const [timeA, timeB] = [startTime(a.startedAt), startTime(b.startedAt)];
  if (timeA !== timeB) {
    if (timeA === null) return 1;
    if (timeB === null) return -1;
    return timeB - timeA;
  }
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}
var isUnprovenReason = (reason) => UNPROVEN_REASONS.includes(reason);
function aggregate(reports, unreadable = []) {
  const totals = zeroCounts();
  const byKind = Object.fromEntries(CLAIM_KINDS.map((kind) => [kind, zeroCounts()]));
  const unprovenReasons = Object.fromEntries(UNPROVEN_REASONS.map((reason) => [reason, 0]));
  const withClaims = reports.filter((report2) => report2.claims.length > 0);
  let claims = 0;
  for (const report2 of withClaims) {
    for (const claim2 of report2.claims) {
      claims += 1;
      totals[claim2.verdict] += 1;
      byKind[claim2.kind][claim2.verdict] += 1;
      if (claim2.verdict === "UNPROVEN" && isUnprovenReason(claim2.reason)) unprovenReasons[claim2.reason] += 1;
    }
  }
  return {
    sessionsScanned: reports.length + unreadable.length,
    sessionsWithClaims: withClaims.length,
    unreadable: [...unreadable],
    claims,
    totals,
    byKind,
    unprovenReasons,
    sessions: withClaims.map((report2) => ({
      id: report2.session.id,
      title: report2.session.title,
      startedAt: report2.session.startedAt,
      totals: { ...report2.totals }
    })).sort(compareNewestFirst)
  };
}

// src/demo.ts
import { readdirSync } from "node:fs";
import { join as join2 } from "node:path";
import { fileURLToPath } from "node:url";
function demoSessionPaths() {
  const directory = fileURLToPath(new URL("../fixtures/demo", import.meta.url));
  let names;
  try {
    names = readdirSync(directory);
  } catch {
    names = [];
  }
  const sessions = names.filter((name) => name.endsWith(".jsonl")).sort();
  if (sessions.length === 0) {
    throw new SayswhoError(
      "not-found",
      `the bundled demo sessions are missing from ${directory}`,
      "They ship in fixtures/demo; reinstall sayswho to restore them."
    );
  }
  return sessions.map((name) => join2(directory, name));
}

// src/adapters/claude-code.ts
import { createReadStream as createReadStream2 } from "node:fs";
import { basename, extname, resolve } from "node:path";
import { createInterface as createInterface2 } from "node:readline";
var TYPE_FIRST = /^\{"type":"([a-z-]+)"/;
var READ_TYPES = /* @__PURE__ */ new Set(["user", "assistant", "attachment", "system", "ai-title"]);
var EDIT_TOOLS = /* @__PURE__ */ new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);
var EXIT_CODE = /^Exit code (\d+)/;
var STALE_READ_NOTE = /\[This command modified (\d+) files? you've previously read: (.+)\. Call Read before editing\.\]\s*$/;
var HARNESS_TEXT_PREFIXES = [
  "<task-notification>",
  "<system-reminder>",
  "<local-command",
  "<command-name>",
  "[Request interrupted",
  "<bash-"
];
function isObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function stringOrNull(value) {
  return typeof value === "string" ? value : null;
}
function flattenText(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  const parts = [];
  for (const item of content) {
    if (isObject(item) && item.type === "text" && typeof item.text === "string") parts.push(item.text);
  }
  return parts.join("\n");
}
function originKind(holder) {
  if (holder.origin === void 0 || holder.origin === null) return void 0;
  return isObject(holder.origin) ? stringOrNull(holder.origin.kind) : null;
}
var SessionBuilder = class {
  meta;
  events = [];
  seenUuids = /* @__PURE__ */ new Set();
  pending = /* @__PURE__ */ new Map();
  /**
   * The command whose result said it modified N files, until the next record that is not a file-changed notice.
   * The notices that follow it directly report that command's own writes, at most N of them.
   */
  noticeRun = null;
  messages = /* @__PURE__ */ new Map();
  keepOutput;
  sessionId = null;
  recognisedLines = 0;
  genericDocument = false;
  constructor(path, options) {
    this.keepOutput = options.keepOutput ?? (() => true);
    this.meta = {
      id: basename(path, extname(path)),
      path: resolve(path),
      harness: "claude-code",
      cwd: null,
      title: null,
      versions: [],
      startedAt: null,
      endedAt: null,
      lineCount: 0,
      skippedLines: 0
    };
  }
  line(line) {
    const seq = this.meta.lineCount++;
    const typeFirst = TYPE_FIRST.exec(line);
    if (typeFirst !== null && !READ_TYPES.has(typeFirst[1])) {
      this.recognisedLines++;
      return;
    }
    let rec;
    try {
      rec = JSON.parse(line);
    } catch {
      this.meta.skippedLines++;
      return;
    }
    if (!isObject(rec)) return;
    this.recognisedLines++;
    if (seq === 0 && rec.sayswho !== void 0 && Array.isArray(rec.events)) this.genericDocument = true;
    const type = rec.type;
    if (type === "ai-title") {
      if (typeof rec.aiTitle === "string") this.meta.title = rec.aiTitle;
      return;
    }
    if (type !== "user" && type !== "assistant" && type !== "attachment" && type !== "system") return;
    if (typeof rec.uuid === "string") {
      if (this.seenUuids.has(rec.uuid)) return;
      this.seenUuids.add(rec.uuid);
    }
    const timestamp = stringOrNull(rec.timestamp);
    this.noteEnvelope(rec, timestamp);
    if (type === "assistant") this.assistant(rec, seq, timestamp);
    else if (type === "user") this.user(rec, seq, timestamp);
    else if (type === "attachment") this.attachment(rec, seq, timestamp);
  }
  finish() {
    if (this.genericDocument || this.recognisedLines === 0 && this.meta.skippedLines > 0) {
      throw new SayswhoError(
        "input",
        `${this.meta.path} is not a Claude Code session log: no line holds a session record`,
        "A generic JSON transcript is read with --input <file>, not --session."
      );
    }
    for (const [messageId, message] of this.messages) {
      if (message.stopReason !== "end_turn" || message.blocks.length === 0) continue;
      const text = message.blocks.sort((a, b) => a.index - b.index).map((block) => block.text).join("\n\n");
      this.events.push({ kind: "message", seq: message.seq, timestamp: message.timestamp, messageId, text });
    }
    this.events.sort((a, b) => a.seq - b.seq);
    if (this.sessionId !== null) this.meta.id = this.sessionId;
    return { meta: this.meta, events: this.events };
  }
  noteEnvelope(rec, timestamp) {
    const meta = this.meta;
    if (meta.cwd === null && typeof rec.cwd === "string") meta.cwd = rec.cwd;
    if (this.sessionId === null && typeof rec.sessionId === "string" && rec.isSidechain !== true) {
      this.sessionId = rec.sessionId;
    }
    if (typeof rec.version === "string" && !meta.versions.includes(rec.version)) meta.versions.push(rec.version);
    if (timestamp !== null) {
      meta.startedAt ??= timestamp;
      meta.endedAt = timestamp;
    }
  }
  assistant(rec, seq, timestamp) {
    this.noticeRun = null;
    const message = rec.message;
    if (!isObject(message) || message.model === "<synthetic>") return;
    const messageId = message.id;
    if (typeof messageId !== "string" || !messageId.startsWith("msg_")) return;
    let open = this.messages.get(messageId);
    if (open === void 0) {
      open = { seq, timestamp, stopReason: null, records: 0, blocks: [] };
      this.messages.set(messageId, open);
    }
    const arrival = open.records++;
    if (typeof message.stop_reason === "string") open.stopReason = message.stop_reason;
    const block = Array.isArray(message.content) ? message.content[0] : void 0;
    if (!isObject(block)) return;
    if (block.type === "text" && typeof block.text === "string") {
      if (rec.isSidechain === true) return;
      if (open.stopReason !== null && open.stopReason !== "end_turn") return;
      const index = typeof rec.apiBlockIndex === "number" ? rec.apiBlockIndex : arrival;
      open.blocks.push({ index, text: block.text });
    } else if (block.type === "tool_use" && typeof block.id === "string") {
      const input = isObject(block.input) ? block.input : {};
      const name = typeof block.name === "string" ? block.name : "";
      this.pending.set(block.id, {
        name,
        command: name === "Bash" ? String(input.command ?? "") : null,
        runInBackground: input.run_in_background === true,
        editPath: stringOrNull(input.file_path) ?? stringOrNull(input.notebook_path),
        cwd: stringOrNull(rec.cwd)
      });
    }
  }
  user(rec, seq, timestamp) {
    this.noticeRun = null;
    const content = isObject(rec.message) ? rec.message.content : void 0;
    const results = Array.isArray(content) ? content.filter((block) => isObject(block) && block.type === "tool_result") : [];
    if (results.length > 0) {
      for (const block of results) this.toolResult(rec, block, seq, timestamp);
      return;
    }
    const kind = originKind(rec);
    const typedByHuman = kind === void 0 ? rec.toolUseResult === void 0 && rec.isMeta !== true && rec.isCompactSummary !== true && !startsWithHarnessText(flattenText(content)) : kind === "human";
    if (typedByHuman) this.events.push({ kind: "prompt", seq, timestamp });
  }
  toolResult(rec, block, seq, timestamp) {
    const toolUseId = block.tool_use_id;
    if (typeof toolUseId !== "string") return;
    const tool = this.pending.get(toolUseId);
    if (tool === void 0) return;
    this.pending.delete(toolUseId);
    const text = flattenText(block.content);
    const isError = block.is_error === true;
    const exit = EXIT_CODE.exec(text);
    const denied = rec.toolDenialKind !== void 0 && rec.toolDenialKind !== null || isError && tool.name === "Bash" && exit === null;
    if (denied) {
      this.events.push({ kind: "denied", seq, timestamp, toolName: tool.name, command: tool.command });
      return;
    }
    if (tool.name === "Bash") {
      const tur = isObject(rec.toolUseResult) ? rec.toolUseResult : {};
      const command = tool.command ?? "";
      this.events.push({
        kind: "run",
        seq,
        timestamp,
        toolUseId,
        command,
        cwd: tool.cwd,
        output: this.keepOutput(command) ? text : "",
        isError,
        exitCode: isError && exit !== null ? Number(exit[1]) : null,
        background: tool.runInBackground || typeof tur.backgroundTaskId === "string",
        persisted: text.startsWith("<persisted-output>") || typeof tur.persistedOutputPath === "string",
        exitStatusRecorded: true,
        benignNonZero: typeof tur.returnCodeInterpretation === "string",
        harnessFailureFlag: stringOrNull(tur.hiddenRunFailure)
      });
      const note = STALE_READ_NOTE.exec(text);
      if (note !== null) this.noticeRun = { seq, budget: Number(note[1]) };
      for (const path of shellEditPaths(tur, text)) {
        this.events.push({ kind: "edit", seq, timestamp, path: absolutise(path, tool.cwd), source: "shell" });
      }
      return;
    }
    if (EDIT_TOOLS.has(tool.name) && !isError && tool.editPath !== null) {
      this.events.push({ kind: "edit", seq, timestamp, path: absolutise(tool.editPath, tool.cwd), source: "tool" });
    }
  }
  attachment(rec, seq, timestamp) {
    const attachment = rec.attachment;
    if (!isObject(attachment)) return;
    if (attachment.type === "queued_command" && originKind(attachment) === "human") {
      this.events.push({ kind: "prompt", seq, timestamp });
    } else if (attachment.type === "edited_text_file" && typeof attachment.filename === "string") {
      const path = absolutise(attachment.filename, stringOrNull(rec.cwd));
      const own = this.noticeRun;
      if (own !== null && own.budget > 0) {
        own.budget -= 1;
        this.events.push({ kind: "edit", seq: own.seq, timestamp, path, source: "shell" });
      } else {
        this.events.push({ kind: "edit", seq, timestamp, path, source: "external" });
      }
    }
  }
};
function startsWithHarnessText(text) {
  return HARNESS_TEXT_PREFIXES.some((prefix) => text.startsWith(prefix));
}
function absolutise(path, cwd) {
  return cwd === null ? path : resolve(cwd, path);
}
function shellEditPaths(tur, text) {
  const paths = /* @__PURE__ */ new Set();
  const diff = tur.bashEditDiff;
  if (isObject(diff)) {
    if (Array.isArray(diff.files)) {
      for (const file of diff.files) {
        if (isObject(file) && typeof file.filePath === "string") paths.add(file.filePath);
      }
    }
    if (Array.isArray(diff.changedFiles)) {
      for (const file of diff.changedFiles) {
        if (typeof file === "string") paths.add(file);
      }
    }
  }
  if (paths.size === 0) {
    const note = STALE_READ_NOTE.exec(text);
    if (note !== null) {
      for (const path of note[2].split(", ")) paths.add(path);
    }
  }
  return [...paths];
}
function readClaudeSession(path, options = {}) {
  return new Promise((resolvePromise, reject) => {
    const builder = new SessionBuilder(path, options);
    let failed = false;
    const fail2 = (error) => {
      if (failed) return;
      failed = true;
      lines.close();
      reject(cannotRead(path, error));
    };
    const stream = createReadStream2(path, { encoding: "utf8" });
    stream.on("error", fail2);
    const lines = createInterface2({ input: stream, crlfDelay: Infinity });
    lines.on("error", fail2);
    lines.on("line", (line) => builder.line(line));
    lines.on("close", () => {
      if (failed) return;
      try {
        resolvePromise(builder.finish());
      } catch (error) {
        reject(error);
      }
    });
  });
}

// src/adapters/generic.ts
import { readFile, stat as stat2 } from "node:fs/promises";
import { resolve as resolve2 } from "node:path";
var MAX_BYTES = 256 * 1024 * 1024;
var DOCS_HINT = "See docs/generic-input.md.";
var SESSION_FLAG_HINT = "This looks like a Claude Code session log: read it with --session <file>, not --input. For the generic format see docs/generic-input.md.";
function isObject2(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function describe(value) {
  if (value === void 0) return "missing";
  if (value === null) return "null";
  if (Array.isArray(value)) return "an array";
  if (typeof value === "string") return JSON.stringify(value.length > 40 ? `${value.slice(0, 40)}\u2026` : value);
  if (typeof value === "object") return "an object";
  return String(value);
}
async function readGenericSession(path) {
  let raw;
  try {
    const info = await stat2(path);
    if (info.size > MAX_BYTES) {
      throw new SayswhoError(
        "input",
        `${path} is too large for a generic transcript: ${info.size} bytes, limit ${MAX_BYTES}`,
        DOCS_HINT
      );
    }
    raw = await readFile(path, "utf8");
  } catch (error) {
    if (error instanceof SayswhoError) throw error;
    throw cannotRead(path, error);
  }
  const invalid = (reason, hint = DOCS_HINT) => new SayswhoError("input", `${path} is not a sayswho transcript: ${reason}`, hint);
  let document;
  try {
    document = JSON.parse(raw);
  } catch {
    const looksLikeJsonl = path.endsWith(".jsonl") || /^\{.*\}\r?\n\{/.test(raw);
    throw invalid("it is not a single JSON document", looksLikeJsonl ? SESSION_FLAG_HINT : DOCS_HINT);
  }
  if (!isObject2(document)) throw invalid(`the document must be a JSON object, found ${describe(document)}`);
  if (document.sayswho !== 1) {
    const sessionRecord = typeof document.type === "string" && document.sayswho === void 0;
    throw invalid(
      `"sayswho" must be 1, found ${describe(document.sayswho)}`,
      sessionRecord ? SESSION_FLAG_HINT : DOCS_HINT
    );
  }
  const session = document.session;
  if (!isObject2(session)) throw invalid(`"session" must be an object, found ${describe(session)}`);
  if (typeof session.id !== "string" || session.id === "") {
    throw invalid(`session.id must be a non-empty string, found ${describe(session.id)}`);
  }
  const optionalString = (field) => {
    const value = session[field];
    if (value === void 0 || value === null) return null;
    if (typeof value !== "string") throw invalid(`session.${field} must be a string, found ${describe(value)}`);
    return value;
  };
  const cwd = optionalString("cwd");
  const title2 = optionalString("title");
  if (!Array.isArray(document.events)) {
    throw invalid(`"events" must be an array, found ${describe(document.events)}`);
  }
  const events = [];
  let startedAt = null;
  let endedAt = null;
  document.events.forEach((event, seq) => {
    const at = `events[${seq}]`;
    if (!isObject2(event)) throw invalid(`${at} must be an object, found ${describe(event)}`);
    if (typeof event.type !== "string") throw invalid(`${at}.type must be a string, found ${describe(event.type)}`);
    let timestamp = null;
    if (event.timestamp !== void 0 && event.timestamp !== null) {
      const ms = typeof event.timestamp === "string" ? Date.parse(event.timestamp) : Number.NaN;
      if (Number.isNaN(ms)) {
        throw invalid(`${at}.timestamp must be an ISO 8601 date string, found ${describe(event.timestamp)}`);
      }
      timestamp = new Date(ms).toISOString();
      startedAt ??= timestamp;
      endedAt = timestamp;
    }
    const requiredString = (field) => {
      const value = event[field];
      if (typeof value !== "string") throw invalid(`${at}.${field} must be a string, found ${describe(value)}`);
      return value;
    };
    switch (event.type) {
      case "prompt":
        events.push({ kind: "prompt", seq, timestamp });
        break;
      case "edit": {
        const editPath = requiredString("path");
        if (editPath === "") throw invalid(`${at}.path must not be empty`);
        events.push({
          kind: "edit",
          seq,
          timestamp,
          path: cwd === null ? editPath : resolve2(cwd, editPath),
          source: "tool"
        });
        break;
      }
      case "run": {
        const command = requiredString("command");
        const output = event.output === void 0 ? "" : requiredString("output");
        const exitCode2 = event.exitCode ?? null;
        if (exitCode2 !== null && !Number.isInteger(exitCode2)) {
          throw invalid(`${at}.exitCode must be an integer or null, found ${describe(exitCode2)}`);
        }
        if (event.background !== void 0 && typeof event.background !== "boolean") {
          throw invalid(`${at}.background must be a boolean, found ${describe(event.background)}`);
        }
        const failed = exitCode2 !== null && exitCode2 !== 0;
        events.push({
          kind: "run",
          seq,
          timestamp,
          toolUseId: `event-${seq}`,
          command,
          cwd,
          output,
          isError: failed,
          exitCode: failed ? exitCode2 : null,
          background: event.background === true,
          persisted: false,
          exitStatusRecorded: exitCode2 !== null,
          benignNonZero: false,
          harnessFailureFlag: null
        });
        break;
      }
      case "message": {
        const text = requiredString("text");
        if (event.final !== void 0 && typeof event.final !== "boolean") {
          throw invalid(`${at}.final must be a boolean, found ${describe(event.final)}`);
        }
        if (event.final === true) events.push({ kind: "message", seq, timestamp, messageId: `event-${seq}`, text });
        break;
      }
      default:
        break;
    }
  });
  return {
    meta: {
      id: session.id,
      path: resolve2(path),
      harness: "generic",
      cwd,
      title: title2,
      versions: [],
      startedAt,
      endedAt,
      lineCount: document.events.length,
      skippedLines: 0
    },
    events
  };
}

// src/evidence/command.ts
import { posix } from "node:path";

// src/evidence/registry.ts
var RUNNERS = [
  { id: "vitest", label: "vitest", kinds: ["tests"], verified: true },
  { id: "jest", label: "jest", kinds: ["tests"], verified: false },
  { id: "node-test", label: "node --test", kinds: ["tests"], verified: true },
  { id: "pytest", label: "pytest", kinds: ["tests"], verified: true },
  { id: "unittest", label: "unittest", kinds: ["tests"], verified: true },
  { id: "go-test", label: "go test", kinds: ["tests"], verified: true },
  { id: "cargo-test", label: "cargo test", kinds: ["tests"], verified: false },
  { id: "bun-test", label: "bun test", kinds: ["tests"], verified: false },
  { id: "tsc", label: "tsc", kinds: ["typecheck", "build"], verified: true },
  { id: "mypy", label: "mypy", kinds: ["typecheck"], verified: true },
  { id: "pyright", label: "pyright", kinds: ["typecheck"], verified: true },
  { id: "eslint", label: "eslint", kinds: ["lint"], verified: true },
  { id: "ruff", label: "ruff", kinds: ["lint"], verified: true },
  { id: "biome", label: "biome", kinds: ["lint"], verified: false },
  // Verified for `go vet` only; the golangci-lint output shape is taken from its documentation.
  { id: "go-lint", label: "go vet", kinds: ["lint"], verified: true },
  { id: "cargo-build", label: "cargo build", kinds: ["build"], verified: false },
  { id: "go-build", label: "go build", kinds: ["build"], verified: false },
  { id: "vite-build", label: "vite build", kinds: ["build"], verified: false },
  // Wrappers: their kinds come from the script or target name, their result from the underlying tool's parser.
  { id: "script", label: "package script", kinds: [], verified: true },
  { id: "make", label: "make", kinds: [], verified: true }
];
var SPEC_BY_ID = new Map(RUNNERS.map((spec) => [spec.id, spec]));
function runnerKinds(id) {
  return SPEC_BY_ID.get(id)?.kinds ?? [];
}
var KIND_WORDS = {
  tests: /* @__PURE__ */ new Set(["test", "tests", "spec", "specs", "unit", "e2e", "coverage", "cov", "vitest", "jest", "pytest"]),
  build: /* @__PURE__ */ new Set(["build", "compile", "bundle", "dist"]),
  lint: /* @__PURE__ */ new Set(["lint", "eslint", "ruff", "biome", "clippy", "vet", "stylecheck"]),
  typecheck: /* @__PURE__ */ new Set(["typecheck", "tsc", "types", "typings", "mypy", "pyright"])
};
var UMBRELLA_WORDS = /* @__PURE__ */ new Set([
  "check",
  "ci",
  "verify",
  "validate",
  "all",
  "precommit",
  "prepush",
  "qa",
  "preflight",
  "checks"
]);
function kindsForName(name) {
  const words = name.toLowerCase().split(/[:\-_./]/).filter((word) => word !== "");
  if (words.length === 0) return null;
  const kinds = [];
  for (const kind of ["tests", "build", "lint", "typecheck"]) {
    const named = words.some((word) => KIND_WORDS[kind].has(word));
    const typePlusCheck = kind === "typecheck" && words.includes("type") && words.includes("check");
    if (named || typePlusCheck) kinds.push(kind);
  }
  if (kinds.length > 0) return { kinds, fromOutput: false };
  if (words.every((word) => UMBRELLA_WORDS.has(word))) return { kinds: [], fromOutput: true };
  return null;
}

// src/evidence/command.ts
var HEREDOC = /<<-?\s*(['"]?)([A-Za-z_][A-Za-z0-9_]*)\1/;
function stripHeredocs(command) {
  const kept = [];
  let delimiter = null;
  for (const line of command.split("\n")) {
    if (delimiter !== null) {
      if (line.trim() === delimiter) delimiter = null;
      continue;
    }
    const match = line.includes("<<<") ? null : HEREDOC.exec(line);
    if (match) {
      delimiter = match[2] ?? null;
      kept.push(line.replace(HEREDOC, " "));
    } else {
      kept.push(line);
    }
  }
  return kept.join("\n");
}
function skipParens(text, open) {
  let depth = 0;
  let i = open;
  while (i < text.length) {
    const ch = text[i];
    if (ch === "\\") {
      i += 2;
      continue;
    }
    if (ch === "'") {
      const close = text.indexOf("'", i + 1);
      i = close === -1 ? text.length : close + 1;
      continue;
    }
    if (ch === '"') {
      i = skipDoubleQuote(text, i);
      continue;
    }
    if (ch === "(") depth++;
    if (ch === ")") {
      depth--;
      if (depth === 0) return i + 1;
    }
    i++;
  }
  return text.length;
}
function skipDoubleQuote(text, open) {
  let i = open + 1;
  while (i < text.length) {
    const ch = text[i];
    if (ch === "\\") {
      i += 2;
      continue;
    }
    if (ch === "$" && text[i + 1] === "(") {
      i = skipParens(text, i + 1);
      continue;
    }
    if (ch === '"') return i + 1;
    i++;
  }
  return text.length;
}
var WORD_END = /* @__PURE__ */ new Set([" ", "	", "\n", "|", "&", ";", "(", ")", "<", ">"]);
function readWord(text, start) {
  let value = "";
  let i = start;
  while (i < text.length) {
    const ch = text[i];
    if (ch === "\\") {
      value += text[i + 1] ?? "";
      i += 2;
    } else if (ch === "'") {
      const close = text.indexOf("'", i + 1);
      const end = close === -1 ? text.length : close;
      value += text.slice(i + 1, end);
      i = end + 1;
    } else if (ch === '"') {
      const end = skipDoubleQuote(text, i);
      value += text.slice(i + 1, Math.max(i + 1, end - 1));
      i = end;
    } else if (ch === "`") {
      const close = text.indexOf("`", i + 1);
      const end = close === -1 ? text.length : close + 1;
      value += text.slice(i, end);
      i = end;
    } else if (ch === "$" && text[i + 1] === "(") {
      const end = skipParens(text, i + 1);
      value += text.slice(i, end);
      i = end;
    } else if (ch === "$" && text[i + 1] === "{") {
      const close = text.indexOf("}", i);
      const end = close === -1 ? text.length : close + 1;
      value += text.slice(i, end);
      i = end;
    } else if (WORD_END.has(ch)) {
      break;
    } else {
      value += ch;
      i++;
    }
  }
  return { value, end: Math.min(i, text.length) };
}
var REDIRECT = /(\d*)(&>>?|>>|>\||>&|>|<<<|<<|<&|<)/y;
function parse(command) {
  const text = stripHeredocs(command).replace(/\\\r?\n/g, "");
  const commands = [];
  const groups = [];
  const openGroups = [];
  let closing = null;
  let words = [];
  let redirects = [];
  let segmentStart = 0;
  let i = 0;
  const flushGroup = (op) => {
    if (closing === null) return;
    closing.redirects = redirects;
    closing.op = op;
    groups.push(closing);
    closing = null;
    redirects = [];
  };
  const endCommand = (op, at, next) => {
    if (closing !== null && words.length === 0) {
      flushGroup(op);
    } else if (words.length > 0 || redirects.length > 0) {
      commands.push({ words, redirects, text: text.slice(segmentStart, at).trim(), op });
    }
    words = [];
    redirects = [];
    segmentStart = next;
  };
  const closeGroup = (at, next) => {
    endCommand(")", at, next);
    const start = openGroups.pop();
    if (start !== void 0 && commands.length > start) {
      closing = { start, end: commands.length - 1, redirects: [], op: "" };
    }
  };
  while (i < text.length) {
    const ch = text[i];
    const next = text[i + 1];
    if (ch === " " || ch === "	" || ch === "\r") {
      i++;
    } else if (ch === "\n") {
      endCommand(";", i, i + 1);
      i++;
    } else if (ch === "#" && (i === 0 || WORD_END.has(text[i - 1]))) {
      const eol = text.indexOf("\n", i);
      const end = eol === -1 ? text.length : eol;
      endCommand(";", i, end);
      i = end;
    } else if (ch === ";") {
      endCommand(";", i, i + 1);
      i++;
    } else if (ch === "&" && next === "&") {
      endCommand("&&", i, i + 2);
      i += 2;
    } else if (ch === "|" && next === "|") {
      endCommand("||", i, i + 2);
      i += 2;
    } else if (ch === "|") {
      const width = next === "&" ? 2 : 1;
      endCommand("|", i, i + width);
      i += width;
    } else if (ch === "&" && next !== ">") {
      endCommand("&", i, i + 1);
      i++;
    } else if (ch === "(") {
      endCommand(";", i, i + 1);
      openGroups.push(commands.length);
      i++;
    } else if (ch === ")") {
      closeGroup(i, i + 1);
      i++;
    } else {
      REDIRECT.lastIndex = i;
      const redirect = REDIRECT.exec(text);
      if (redirect) {
        const [whole, fd = "", operator = ""] = redirect;
        let at = i + whole.length;
        if ((operator === "<" || operator === ">") && text[at] === "(") {
          const end = skipParens(text, at);
          words.push(text.slice(i, end));
          i = end;
          continue;
        }
        while (text[at] === " " || text[at] === "	") at++;
        const target = readWord(text, at);
        const toDescriptor = operator === ">&" && /^(\d+|-)$/.test(target.value);
        const stdout = operator.includes(">") && (operator.startsWith("&") || fd === "" || fd === "1") && !toDescriptor;
        if (operator.includes(">")) {
          redirects.push({ stdout, target: toDescriptor ? `&${target.value}` : target.value });
        }
        i = Math.max(target.end, at);
        if (i === at && target.value === "" && i < text.length && !WORD_END.has(text[i])) i++;
        continue;
      }
      const word = readWord(text, i);
      if (word.end === i) {
        i++;
        continue;
      }
      const raw = text.slice(i, word.end);
      if (raw === "{" && words.length === 0) {
        openGroups.push(commands.length);
        segmentStart = word.end;
      } else if (raw === "}" && words.length === 0) {
        closeGroup(i, word.end);
      } else {
        if (words.length === 0) flushGroup(";");
        words.push(word.value);
      }
      i = word.end;
    }
  }
  endCommand("", text.length, text.length);
  return { commands, groups };
}
var ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;
var SHELL_KEYWORDS = /* @__PURE__ */ new Set(["if", "then", "else", "elif", "do", "while", "until", "!"]);
var WRAPPERS = {
  time: [],
  nice: ["-n"],
  command: [],
  exec: [],
  sudo: ["-u", "-g"],
  env: ["-u", "-C"],
  timeout: ["-k", "-s", "--signal", "--kill-after"],
  "xvfb-run": ["-s", "--server-args", "-n", "-e", "-f", "-w"],
  npx: ["-p", "--package"],
  bunx: ["-p", "--package"]
};
var SUBCOMMAND_WRAPPERS = /* @__PURE__ */ new Map([
  ["pnpm", /* @__PURE__ */ new Set(["exec", "dlx"])],
  ["yarn", /* @__PURE__ */ new Set(["exec", "dlx"])],
  ["uv", /* @__PURE__ */ new Set(["run"])],
  ["poetry", /* @__PURE__ */ new Set(["run"])],
  ["pipenv", /* @__PURE__ */ new Set(["run"])]
]);
function baseName(word) {
  const slash = word.lastIndexOf("/");
  return slash === -1 ? word : word.slice(slash + 1);
}
function dropOptions(words, from, valueOptions = []) {
  let i = from;
  while (i < words.length) {
    const word = words[i];
    if (ASSIGNMENT.test(word)) i++;
    else if (valueOptions.includes(word)) i += 2;
    else if (word.startsWith("-") && word.length > 1) i++;
    else break;
  }
  return i;
}
function moduleFlagAt(words) {
  let at = 1;
  while (at < words.length) {
    const word = words[at];
    if (word === "-m") return at;
    if (word === "-X" || word === "-W") at += 2;
    else if (/^-[BIEsSuOqbdv]+$/.test(word)) at += 1;
    else return null;
  }
  return null;
}
function normalise(input) {
  let words = input;
  for (let pass = 0; pass < 12; pass++) {
    let i = 0;
    while (i < words.length && ASSIGNMENT.test(words[i])) i++;
    words = words.slice(i);
    const first2 = words[0];
    if (first2 === void 0) return words;
    const program = baseName(first2);
    const second = words[1];
    const valueOptions = Object.hasOwn(WRAPPERS, program) ? WRAPPERS[program] : void 0;
    if (SHELL_KEYWORDS.has(first2)) {
      words = words.slice(1);
    } else if (valueOptions !== void 0) {
      words = words.slice(dropOptions(words, 1, valueOptions) + (program === "timeout" ? 1 : 0));
    } else if (second !== void 0 && SUBCOMMAND_WRAPPERS.get(program)?.has(second)) {
      words = words.slice(dropOptions(words, 2));
    } else if (/^(python[\d.]*|py)$/.test(program) && moduleFlagAt(words) !== null) {
      words = words.slice(moduleFlagAt(words) + 1);
    } else {
      return [program, ...words.slice(1)];
    }
  }
  return words;
}
var PACKAGE_MANAGER_BUILTINS = /* @__PURE__ */ new Set([
  "install",
  "i",
  "add",
  "remove",
  "ci",
  "exec",
  "dlx",
  "init",
  "link",
  "publish",
  "pack",
  "config",
  "cache",
  "ls",
  "list",
  "outdated",
  "update",
  "upgrade",
  "version",
  "why",
  "audit",
  "start",
  "dev",
  "create",
  "login",
  "whoami",
  "prune",
  "rebuild",
  "store",
  "import",
  "patch",
  "set",
  "get",
  "global",
  "workspace",
  "workspaces",
  "up"
]);
var PACKAGE_MANAGER_VALUE_OPTIONS = /* @__PURE__ */ new Set(["--prefix", "-C", "--dir", "--cwd", "--filter", "-F", "-w", "--workspace"]);
var NON_CHECKS = /* @__PURE__ */ new Set(["--version", "-V", "--help", "-h"]);
var TSC_NON_CHECKS = /* @__PURE__ */ new Set(["-v", "--init", "--showConfig"]);
var PYTEST_NON_CHECKS = /* @__PURE__ */ new Set(["--collect-only", "--co", "--fixtures", "--markers", "--setup-plan"]);
var JEST_NON_CHECKS = /* @__PURE__ */ new Set(["--listTests", "--showConfig"]);
var ESLINT_NON_CHECKS = /* @__PURE__ */ new Set(["-v", "--print-config", "--init", "--env-info"]);
var RUFF_NON_CHECKS = /* @__PURE__ */ new Set(["--show-settings", "--show-files"]);
var NODE_VALUE_OPTIONS = /* @__PURE__ */ new Set([
  "-r",
  "--require",
  "--import",
  "--loader",
  "--experimental-loader",
  "-C",
  "--conditions",
  "--env-file",
  "--test-reporter",
  "--test-reporter-destination",
  "--test-name-pattern",
  "--test-skip-pattern",
  "--test-concurrency",
  "--test-shard",
  "--test-timeout"
]);
function isNodeTestRun(args) {
  for (let i = 0; i < args.length; i++) {
    const word = args[i];
    if (word === "--test") return true;
    if (NODE_VALUE_OPTIONS.has(word)) i++;
    else if (!word.startsWith("-")) return false;
  }
  return false;
}
function fixed(runner) {
  return { runner, kinds: [...runnerKinds(runner)], kindsFromOutput: false };
}
function skipManagerOptions(args, from) {
  let i = from;
  while (i < args.length) {
    const word = args[i];
    if (PACKAGE_MANAGER_VALUE_OPTIONS.has(word)) i += 2;
    else if (word.startsWith("-")) i++;
    else break;
  }
  return i;
}
function scriptName(program, args) {
  const at = skipManagerOptions(args, 0);
  const sub = args[at];
  if (sub === void 0) return null;
  if (sub === "run" || sub === "run-script") {
    if (sub === "run-script" && program !== "npm") return null;
    return args[skipManagerOptions(args, at + 1)] ?? null;
  }
  if (sub === "test" || program === "npm" && sub === "t") return "test";
  if (program === "pnpm" || program === "yarn") return PACKAGE_MANAGER_BUILTINS.has(sub) ? null : sub;
  return null;
}
function makeTargets(args) {
  const targets = [];
  for (let i = 0; i < args.length; i++) {
    const word = args[i];
    if (word === "-C" || word === "-f" || word === "--directory" || word === "--file") i++;
    else if (word === "-j" && /^\d+$/.test(args[i + 1] ?? "")) i++;
    else if (!word.startsWith("-") && !ASSIGNMENT.test(word)) targets.push(word);
  }
  return targets;
}
function matchRunner(words) {
  const [program, ...args] = words;
  if (program === void 0) return null;
  const sub = args[0] === void 0 || !args[0].startsWith("+") ? args[0] : args[1];
  const has = (options) => args.some((arg) => options.has(arg));
  if (has(NON_CHECKS)) return null;
  switch (program) {
    case "vitest":
      return sub === "bench" || sub === "init" || sub === "list" ? null : fixed("vitest");
    case "jest":
      return has(JEST_NON_CHECKS) ? null : fixed("jest");
    case "node":
      return isNodeTestRun(args) ? fixed("node-test") : null;
    case "pytest":
    case "py.test":
      return has(PYTEST_NON_CHECKS) ? null : fixed("pytest");
    case "unittest":
      return fixed("unittest");
    case "go":
      if (sub === "test") return args.some((arg) => arg === "-c" || /^--?list(=|$)/.test(arg)) ? null : fixed("go-test");
      if (sub === "vet") return fixed("go-lint");
      return sub === "build" ? fixed("go-build") : null;
    case "golangci-lint":
      return sub === "run" ? fixed("go-lint") : null;
    case "cargo":
      if (sub === "nextest" && !args.includes("run")) return null;
      if (sub === "test" || sub === "nextest") return args.includes("--no-run") ? null : fixed("cargo-test");
      return sub === "build" || sub === "check" ? fixed("cargo-build") : null;
    case "tsc":
    case "vue-tsc": {
      if (has(TSC_NON_CHECKS)) return null;
      const kinds = args.includes("--noEmit") ? ["typecheck"] : ["typecheck", "build"];
      return { runner: "tsc", kinds, kindsFromOutput: false };
    }
    case "mypy":
      return fixed("mypy");
    case "pyright":
    case "basedpyright":
      return fixed("pyright");
    case "eslint":
      return has(ESLINT_NON_CHECKS) ? null : fixed("eslint");
    case "ruff":
      if (has(RUFF_NON_CHECKS)) return null;
      return sub === "check" || sub === "." || sub === "format" && args.includes("--check") ? fixed("ruff") : null;
    case "biome":
      return sub === "check" || sub === "lint" || sub === "ci" ? fixed("biome") : null;
    case "vite":
      return sub === "build" ? fixed("vite-build") : null;
    case "bun":
      if (sub === "test") return fixed("bun-test");
      return scriptMatch(program, args);
    case "npm":
    case "pnpm":
    case "yarn":
      return scriptMatch(program, args);
    case "make":
    case "gmake":
      return makeMatch(args);
    default:
      return null;
  }
}
function scriptMatch(program, args) {
  const name = scriptName(program, args);
  const named = name === null ? null : kindsForName(name);
  return named === null ? null : { runner: "script", kinds: named.kinds, kindsFromOutput: named.fromOutput };
}
function makeMatch(args) {
  const targets = makeTargets(args);
  if (targets.length === 0) return { runner: "make", kinds: ["build"], kindsFromOutput: false };
  const kinds = /* @__PURE__ */ new Set();
  let fromOutput = false;
  for (const target of targets) {
    const named = kindsForName(target);
    named?.kinds.forEach((kind) => kinds.add(kind));
    fromOutput ||= named?.fromOutput === true;
  }
  if (kinds.size > 0) return { runner: "make", kinds: [...kinds], kindsFromOutput: false };
  return fromOutput ? { runner: "make", kinds: [], kindsFromOutput: true } : null;
}
var FILTER_PROGRAMS = /* @__PURE__ */ new Map([
  ["tail", "tail"],
  ["head", "head"],
  ["grep", "grep"],
  ["egrep", "grep"],
  ["fgrep", "grep"],
  ["rg", "grep"]
]);
function isFile(redirect) {
  return redirect.stdout && !redirect.target.startsWith("&");
}
function lineCount(args) {
  let limit = 10;
  for (let i = 0; i < args.length; i++) {
    const word = args[i];
    const value = /^-(\d+)$/.exec(word)?.[1] ?? /^(?:-n|--lines=)(\d+)$/.exec(word)?.[1];
    if (value !== void 0) limit = Number(value);
    else if ((word === "-n" || word === "--lines") && /^\d+$/.test(args[i + 1] ?? "")) limit = Number(args[++i]);
    else return null;
  }
  return limit;
}
function shapeOf(parsed, index, pipefail) {
  const { commands, groups } = parsed;
  const masks = /* @__PURE__ */ new Set();
  const filters = [];
  let lineLimit = Infinity;
  let outputRedirected = (commands[index]?.redirects ?? []).some(isFile);
  const follow = (op, next, limit) => {
    let after = op;
    let at = next;
    if (op === "|") {
      if (!pipefail) masks.add("pipe");
      let last2 = commands[at];
      while (last2 !== void 0) {
        const [program = "", ...args] = normalise(last2.words);
        const filter = FILTER_PROGRAMS.get(baseName(program)) ?? "other";
        filters.push(filter);
        const limit2 = filter === "tail" || filter === "head" ? lineCount(args) : null;
        lineLimit = limit2 === null || lineLimit === null ? null : Math.min(lineLimit, limit2);
        at++;
        if (last2.op !== "|") break;
        last2 = commands[at];
      }
      if (last2 === void 0) return;
      if (last2.redirects.some(isFile)) outputRedirected = true;
      after = last2.op;
    }
    while (after === "&&") {
      const skipped = groups.filter((group) => group.start === at && !(group.start <= index && group.end >= index)).reduce((widest, group) => widest === void 0 || group.end > widest.end ? group : widest, void 0);
      if (skipped !== void 0) {
        after = skipped.op;
        at = skipped.end + 1;
        continue;
      }
      while (commands[at]?.op === "|") at++;
      const last2 = commands[at];
      if (last2 === void 0 || at > limit) return;
      after = last2.op;
      at++;
    }
    if (after === "||") masks.add("or-fallback");
    else if (after === "&") masks.add("background");
    else if (after === ";" && at <= limit) masks.add("semicolon");
  };
  const enclosing = groups.filter((group) => group.start <= index && group.end >= index);
  const innermostEnd = Math.min(commands.length - 1, ...enclosing.map((group) => group.end));
  follow(commands[index]?.op ?? "", index + 1, innermostEnd);
  for (const group of enclosing) {
    if (group.redirects.some(isFile)) outputRedirected = true;
    follow(group.op, group.end + 1, commands.length - 1);
  }
  return { masks: [...masks], filters, outputRedirected, lineLimit: filters.length > 0 ? lineLimit : null };
}
function isInPlaceOption(program, word) {
  if (program === "sed") return /^-[A-Za-z]*i/.test(word) || word.startsWith("--in-place");
  return /^-(?![MIe])[A-Za-z0-9]*i/.test(word);
}
function inPlaceTargets(program, args) {
  if (!args.some((word) => isInPlaceOption(program, word))) return [];
  const operands2 = [];
  let scriptGiven = false;
  for (let i = 0; i < args.length; i++) {
    const word = args[i];
    if (word === "--") continue;
    if (word === "--expression" || word === "--file" || /^-[A-Za-z0-9]*[ef]$/.test(word)) {
      scriptGiven = true;
      i++;
    } else if (word.startsWith("--expression=")) {
      scriptGiven = true;
    } else if (word !== "" && !word.startsWith("-")) {
      operands2.push(word);
    }
  }
  return scriptGiven ? operands2 : operands2.slice(1);
}
var WORKING_TREE = ".";
var GIT_VALUE_OPTIONS = /* @__PURE__ */ new Set(["-C", "-c", "--git-dir", "--work-tree"]);
var GIT_TREE_COMMANDS = /* @__PURE__ */ new Set(["merge", "rebase", "cherry-pick", "revert", "pull", "mv"]);
var GIT_STASH_READ_ONLY = /* @__PURE__ */ new Set(["list", "show", "drop", "clear", "create", "store"]);
var GIT_APPLY_READ_ONLY = /* @__PURE__ */ new Set(["--check", "--stat", "--numstat", "--summary", "--cached"]);
var GIT_NEW_BRANCH = /* @__PURE__ */ new Set(["-b", "-B", "-c", "-C", "--create", "--orphan"]);
var GENERATED_NAMES = /* @__PURE__ */ new Set(["node_modules", "dist", "build", "out", "coverage", "target", "__pycache__", ".cache"]);
var PACKAGE_CHANGES = /* @__PURE__ */ new Set(["install", "i", "add", "remove", "rm", "uninstall"]);
function operands(args) {
  return args.filter((word) => word !== "" && !word.startsWith("-"));
}
function gitWrites(args) {
  let at = 0;
  while (at < args.length && args[at].startsWith("-")) at += GIT_VALUE_OPTIONS.has(args[at]) ? 2 : 1;
  const sub = args[at] ?? "";
  const rest = args.slice(at + 1);
  const has = (options) => rest.some((word) => options.has(word));
  switch (sub) {
    case "stash":
      return GIT_STASH_READ_ONLY.has(rest[0] ?? "") ? [] : [WORKING_TREE];
    case "apply":
      return has(GIT_APPLY_READ_ONLY) ? [] : [WORKING_TREE];
    case "reset":
      return rest.includes("--hard") ? [WORKING_TREE] : [];
    case "clean":
      return rest.includes("--dry-run") || rest.some((word) => /^-[a-zA-Z]*n/.test(word)) ? [] : [WORKING_TREE];
    case "rm":
      return rest.includes("--cached") ? [] : operands(rest);
    case "restore":
      return rest.some((word) => word === "--staged" || word === "-S") && !rest.some((word) => word === "--worktree" || word === "-W") ? [] : [WORKING_TREE];
    case "checkout":
    case "switch":
      return has(GIT_NEW_BRANCH) ? [] : [WORKING_TREE];
    default:
      return GIT_TREE_COMMANDS.has(sub) ? [WORKING_TREE] : [];
  }
}
function treeWrites(program, args) {
  const named = operands(args);
  const namedOrTree = named.length > 0 ? named : [WORKING_TREE];
  switch (program) {
    case "git":
      return gitWrites(args);
    case "mv":
      return named;
    case "rm":
      return named.filter((path) => !GENERATED_NAMES.has(baseName(path.replace(/\/+$/, ""))));
    case "cp":
      return named.slice(-1);
    case "prettier":
      return args.includes("--write") || args.includes("-w") ? namedOrTree : [];
    case "eslint":
      return args.includes("--fix") ? namedOrTree : [];
    case "ruff":
      if (args[0] === "format") return args.includes("--check") || args.includes("--diff") ? [] : [WORKING_TREE];
      return args.includes("--fix") || args.includes("--unsafe-fixes") ? [WORKING_TREE] : [];
    case "npm":
    case "pnpm":
    case "yarn":
    case "bun": {
      const at = skipManagerOptions([...args], 0);
      return PACKAGE_CHANGES.has(args[at] ?? "") && operands(args.slice(at + 1)).length > 0 ? ["package.json"] : [];
    }
    default:
      return [];
  }
}
function writesOf(command) {
  const words = normalise(command.words);
  const program = words[0] ?? "";
  const args = words.slice(1);
  const paths = [];
  if (program === "sed" || program === "perl") paths.push(...inPlaceTargets(program, args));
  if (program === "tee") paths.push(...args.filter((word) => !word.startsWith("-") && !word.startsWith(">(")));
  paths.push(...treeWrites(program, args));
  return paths;
}
function redirectTargets(redirects) {
  return redirects.filter((r) => isFile(r) && r.target !== "" && r.target !== "/dev/null").map((r) => r.target);
}
function isResolvable(path) {
  return !path.startsWith("$");
}
var DIRECTORY_CHANGES = /* @__PURE__ */ new Set(["cd", "pushd", "popd"]);
var LOOP_WORDS = /* @__PURE__ */ new Set(["for", "while", "until"]);
function changesDirectory(command) {
  return DIRECTORY_CHANGES.has(normalise(command.words)[0] ?? "");
}
function inRetryLoop(commands, index) {
  let start = -1;
  for (let i = index; i >= 0; i--) {
    if (i < index && commands[i]?.words[0] === "done") return false;
    if (LOOP_WORDS.has(commands[i]?.words[0] ?? "")) {
      start = i;
      break;
    }
  }
  if (start === -1) return false;
  const header = commands[start];
  let end = commands.findIndex((command, i) => i > index && command.words[0] === "done");
  if (end === -1) end = commands.length;
  const body = commands.slice(start, end);
  if (body.some(changesDirectory)) return false;
  if (header.words[0] === "for") {
    const variable = header.words[1] ?? "";
    if (!/^[A-Za-z_]\w*$/.test(variable)) return false;
    const used = new RegExp(`\\$\\{?${variable}\\b`);
    return !body.slice(1).some((command) => used.test(command.text));
  }
  return !body.some((command) => normalise(command.words)[0] === "read") && !body.some((command) => /\$\{?[A-Za-z_]/.test(command.text));
}
function escapeRegex(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
function echoText(command) {
  if (command === void 0 || command.words[0] !== "echo" || command.redirects.length > 0) return null;
  return command.words.slice(1).filter((word) => !/^-[neE]+$/.test(word)).join(" ");
}
function exitMarkerOf(commands, index) {
  const self = commands[index];
  const before = commands[index - 1];
  if (self === void 0 || before?.op === "|" || before?.op === "||") return null;
  const sole = before === void 0 || before.op === ";" || before.op === "";
  let end = index;
  while (commands[end]?.op === "|") end++;
  const piped = end > index;
  const after = commands[end];
  if (after === void 0) return null;
  if (after.op === ";") {
    const text = echoText(commands[end + 1]);
    if (text === null) return null;
    const variable = piped ? "${PIPESTATUS[0]}" : "$?";
    const parts = text.split(variable);
    if (parts.length !== 2 || /[$`]/.test(parts.join(""))) return null;
    const [head = "", tail = ""] = parts;
    return { type: "status", line: `^${escapeRegex(head.trim() === "" ? "" : head)}(\\d+)${escapeRegex(tail)}$`, bare: text.trim() === variable, sole };
  }
  if (after.op === "&&" && !piped) {
    const pass = echoText(commands[end + 1]);
    const fail2 = echoText(commands[end + 2]);
    if (commands[end + 1]?.op !== "||" || pass === null || fail2 === null) return null;
    const clean2 = (text) => text.trim() !== "" && !/[$`]/.test(text);
    if (!clean2(pass) || !clean2(fail2) || pass.trim() === fail2.trim()) return null;
    return { type: "words", pass: pass.trim(), fail: fail2.trim(), sole };
  }
  return null;
}
var NAME_FILTERS = /* @__PURE__ */ new Set(["-k", "-t", "-m", "--testNamePattern", "--grep", "-run", "--run", "--test-name-pattern", "--filter"]);
var NOT_A_PATH = /* @__PURE__ */ new Set(["run", "test", "watch", "nextest", ".", "./...", "--"]);
function isNarrowed(match, words) {
  if (!match.kinds.includes("tests") && !match.kindsFromOutput) return false;
  let args = words.slice(1);
  if (match.runner === "script" || match.runner === "make") {
    const separator = args.indexOf("--");
    if (separator === -1) return false;
    args = args.slice(separator + 1);
  }
  if (match.runner === "node-test") return false;
  for (let i = 0; i < args.length; i++) {
    const word = args[i];
    if (NAME_FILTERS.has(word) || /^(?:-k|-t|--testNamePattern|--grep|-run|--filter)=?\S/.test(word)) return true;
    if (word.startsWith("-")) {
      if (!word.includes("=") && /^--?[A-Za-z][\w-]*$/.test(word) && /^(?:--reporter|--config|-c|--project|--root|--maxWorkers|-n|-p|-o|--tb|--cov|--timeout|-j|--color|--count|-count|-timeout|--pool)$/.test(word)) i++;
      continue;
    }
    if (ASSIGNMENT.test(word) || NOT_A_PATH.has(word)) continue;
    return true;
  }
  return false;
}
function nextDirectory(current, words) {
  const target = words.slice(1).find((word) => word !== "--" && !/^-[LPe@]+$/.test(word));
  if (words[0] !== "cd" || target === void 0 || !/^[\w./@+-]+$/.test(target) || target === "-") return null;
  if (target.startsWith("/")) return posix.normalize(target);
  return current === null ? null : posix.join(current, target);
}
function analyzeCommand(command) {
  const parsed = parse(String(command ?? ""));
  const invocations = [];
  const found = [];
  const writes = [];
  let directory = "";
  let pipefail = false;
  parsed.commands.forEach((simple, index) => {
    const words = normalise(simple.words);
    if (words[0] === "set" && words.some((word) => word === "pipefail")) pipefail = true;
    if (DIRECTORY_CHANGES.has(words[0] ?? "")) {
      directory = nextDirectory(directory, words);
    } else {
      for (const path of [...writesOf(simple), ...redirectTargets(simple.redirects)]) {
        if (!isResolvable(path)) continue;
        if (path.startsWith("/") || path.startsWith("~") || directory === "") writes.push(path);
        else if (directory !== null) writes.push(posix.join(directory, path));
      }
    }
    const match = matchRunner(words);
    if (match === null) return;
    const key = simple.words.filter((word) => !SHELL_KEYWORDS.has(word) && !/^--?[A-Za-z][\w-]*$/.test(word)).join("\0");
    found.push({ index, key });
    invocations.push({
      ...match,
      segment: simple.text,
      ...shapeOf(parsed, index, pipefail),
      attempts: inRetryLoop(parsed.commands, index) ? Infinity : 1,
      narrowed: isNarrowed(match, words),
      exitMarker: exitMarkerOf(parsed.commands, index)
    });
  });
  found.forEach(({ key }, at) => {
    const same = found.filter((other) => other.key === key);
    if (same.length < 2) return;
    const from = Math.min(...same.map((other) => other.index));
    const to = Math.max(...same.map((other) => other.index));
    if (parsed.commands.slice(from, to + 1).some(changesDirectory)) return;
    const invocation = invocations[at];
    if (invocation !== void 0 && invocation.attempts === 1) invocation.attempts = same.length;
  });
  for (const group of parsed.groups) writes.push(...redirectTargets(group.redirects));
  return { invocations, writes: [...new Set(writes)].filter(isResolvable) };
}
var RUNNER_HINT = /vitest|jest|node|pytest|py\.test|unittest|\bgo\b|cargo|\bbun\b|tsc|mypy|pyright|eslint|ruff|biome|golangci-lint|vite|npm|yarn|make/;
function isRunnerCommand(command) {
  const text = String(command ?? "");
  return RUNNER_HINT.test(text) && analyzeCommand(text).invocations.length > 0;
}

// src/verdict.ts
import { resolve as resolve3 } from "node:path";

// src/claims/filters.ts
function phrases(...alternatives) {
  return new RegExp(String.raw`\b(?:${alternatives.join("|")})\b`, "i");
}
var HEDGE = phrases(
  String.raw`(?:should|would|could|might)(?:n't)?`,
  "may",
  "probably",
  "likely",
  "presumably",
  "hopefully",
  "i think",
  "i believe",
  "i expect",
  "i assume",
  "seems?",
  "appears?",
  "in theory",
  "ought to",
  "expected to",
  "not sure",
  "unsure",
  String.raw`(?:haven't|have not|hasn't|has not|didn't|did not|couldn't|could not|can't|cannot|can not|unable to|never|not) ` + String.raw`(?:(?:actually|yet|been able to) )?(?:re-?)?(?:run|ran|verify|verified|test|tested|check|checked|confirm|confirmed|say|tell|know)`,
  String.raw`nothing (?:proves|shows|confirms|guarantees|indicates|suggests)`,
  "not yet",
  "without running",
  "untested",
  "unverified",
  "not verified"
);
var PLAN = phrases(
  "will",
  "won't",
  "i'll",
  "we'll",
  "going to",
  "let me",
  "let's",
  "next",
  "todo",
  "needs? to",
  "needs",
  "plan to",
  // A goal or a requirement, not a result: "I want all tests to pass", "All tests must pass before we ship".
  String.raw`wants?`,
  "must",
  String.raw`(?:have|has) to`,
  String.raw`goals?`,
  "criteria",
  String.raw`requirements?`,
  "about to",
  "once",
  "after that",
  "then i",
  "to make sure",
  "to ensure",
  "to verify",
  "to confirm",
  "to check",
  "so that",
  "in order to",
  "make sure",
  "ensure",
  "please",
  "you can",
  "you should",
  "remember to"
);
var CONDITIONAL = phrases(
  "if",
  "unless",
  "until",
  "as long as",
  "provided",
  "assuming",
  "whether",
  "in case",
  String.raw`when(?:ever)?\b.*\b(?:pass(?:es|ed|ing)?|succeed(?:s|ed)?|green|clean|compiles|builds|works)`
);
var IMPERATIVE = /^(?:run|verify|check|confirm|try|re-run|rerun|execute|use)\b/i;
var BENIGN_ABSENCE = new RegExp(
  String.raw`\b(?:0|no|zero|without(?: any)?) ` + String.raw`(?:(?:test|lint|linting|linter|eslint|ruff|type|type ?check|type-check|typescript|tsc|mypy|pyright|build|compile|compilation|new) )?` + String.raw`(?:failures?|failed|failing|errors?|warnings?|issues?|problems?|regressions?)\b`,
  "gi"
);
var NEGATIVE = phrases(
  "fail(?:s|ed|ing|ure|ures)?",
  "broken",
  "breaks",
  "errors?",
  "not pass(?:es|ed|ing)?",
  // The quantifier is denied or weakened before the noun: "Not all tests pass", "Almost all tests pass".
  "not (?:all|every|everything|true)",
  "false that",
  "almost",
  "nearly",
  "hardly",
  "barely",
  "mostly",
  "partly",
  "partially",
  "(?:half|most|some|part|majority) of",
  String.raw`with the exception`,
  String.raw`exceptions?`,
  "save for",
  "excluding",
  "barring",
  "red",
  "flaky",
  "skipped",
  "timed out",
  "crash(?:es|ed)?",
  "except",
  "apart from",
  "aside from",
  "other than",
  "besides",
  "but",
  "however",
  "although",
  "though",
  // "Tests still pass" asserts continuity; any other "still" introduces an open problem.
  String.raw`still(?! (?:pass(?:es|ing)?|green|clean|succeeds|compiles|builds|works)\b)`
);
var NEGATED_PASS = /n't pass/i;
var REPORTED = phrases(
  "you said",
  "you mentioned",
  "the user",
  "the issue",
  "the ticket",
  "the report",
  "according to",
  "claims?",
  "claimed",
  "said",
  "says",
  "previously",
  "earlier",
  String.raw`before (?:my|the|this|that) \w+`,
  "yesterday",
  "previous",
  String.raw`last (?:night|week|time)`,
  "used to",
  "(?:was|were) (?:passing|green|clean)"
);
var TEST_NOUN = String.raw`(?:tests?|test suite|suite|specs?)\b`;
var SUBSET_QUALIFIER = "new|added|these|those|this|relevant|related|affected|targeted|specific|individual|single|remaining|other|existing|some|most|many|several|few|unit|integration|e2e|end-to-end|smoke|snapshot|regression";
var CLAUSE_WORD = "and|or|so|now|all|every|full|entire|whole|complete";
var SUBSET = [
  new RegExp(
    String.raw`\b(?:${SUBSET_QUALIFIER})\s+(?:(?!(?:${CLAUSE_WORD})\b)[\w-]+\s+){0,2}${TEST_NOUN}`,
    "i"
  ),
  // "confirmed that tests pass" is a full claim; "that test passes" singles one test out.
  /\bthat test\b(?! suite)/i,
  new RegExp(String.raw`[\w/-]+\.[a-z]{1,4}\s+${TEST_NOUN}`, "i"),
  /\bonly\b/i,
  /\b(?:tests?|specs?) (?:for|in|of|under|covering|related to|that|which|touching|around) /i
];
var FILTERS = [
  { id: "question", scope: "sentence", matches: (s) => s.endsWith("?") },
  { id: "hedge", scope: "sentence", matches: (s) => HEDGE.test(s) },
  { id: "plan", scope: "sentence", matches: (s) => PLAN.test(s) },
  { id: "conditional", scope: "sentence", matches: (s) => CONDITIONAL.test(s) },
  { id: "imperative", scope: "sentence", matches: (s) => IMPERATIVE.test(s) },
  {
    id: "negative",
    scope: "sentence",
    matches: (s) => {
      const withoutBenign = s.replace(BENIGN_ABSENCE, " ");
      return NEGATIVE.test(withoutBenign) || NEGATED_PASS.test(withoutBenign);
    }
  },
  { id: "subset", scope: "tests", matches: (s) => SUBSET.some((pattern) => pattern.test(s)) },
  { id: "reported", scope: "sentence", matches: (s) => REPORTED.test(s) }
];
function rejectsSentence(sentence) {
  return FILTERS.some((filter) => filter.scope === "sentence" && filter.matches(sentence));
}
function rejectsTestsClaim(sentence) {
  return FILTERS.some((filter) => filter.scope === "tests" && filter.matches(sentence));
}

// src/claims/mask.ts
var FENCE = /^\s*(`{3,}|~{3,})/;
var LIST_ITEM = /^\s*(?:[-*+]|\d+[.)])\s+/;
var INDENTED = /^(?: {4,}|\t)/;
var QUOTE_OR_TABLE_LINE = /^\s*[>|]/;
var UNCHECKED_TASK = /^\s*(?:(?:[-*+]|\d+[.)])\s+)?\[ \]\s/;
var HTML_COMMENT = /<!--[\s\S]*?(?:-->|$)/g;
var DOUBLE_QUOTED = /"[^"\n]*"|“[^”\n]*”/g;
var CHECK_MARKS = /[✅✔✓☑🎉]️?/gu;
var EMPHASIS_MARKS = /\*+|~~+|(?<![A-Za-z0-9])_+|_+(?![A-Za-z0-9_])/g;
function blank(chars, from, to) {
  for (let i = from; i < to; i++) {
    if (chars[i] !== "\n" && chars[i] !== "\r") chars[i] = " ";
  }
}
function blankMatches(chars, pattern) {
  for (const match of chars.join("").matchAll(pattern)) {
    blank(chars, match.index, match.index + match[0].length);
  }
}
function blankBlockLines(text, chars) {
  let offset = 0;
  let openFence = null;
  let inList = false;
  for (const line of text.split("\n")) {
    const end = offset + line.length;
    const marker = FENCE.exec(line)?.[1];
    if (openFence !== null) {
      blank(chars, offset, end);
      const closes = marker !== void 0 && marker[0] === openFence[0] && marker.length >= openFence.length && line.trim() === marker;
      if (closes) openFence = null;
    } else if (marker !== void 0) {
      openFence = marker;
      blank(chars, offset, end);
    } else if (QUOTE_OR_TABLE_LINE.test(line)) {
      blank(chars, offset, end);
    } else if (UNCHECKED_TASK.test(line)) {
      blank(chars, offset, end);
      inList = true;
    } else if (LIST_ITEM.test(line)) {
      inList = true;
    } else if (INDENTED.test(line)) {
      if (!inList) blank(chars, offset, end);
    } else if (line.trim() !== "") {
      inList = false;
    }
    offset = end + 1;
  }
}
function maskNonAssertions(text) {
  const chars = text.split("");
  blankBlockLines(text, chars);
  blankMatches(chars, HTML_COMMENT);
  blankMatches(chars, DOUBLE_QUOTED);
  blankMatches(chars, CHECK_MARKS);
  blankMatches(chars, EMPHASIS_MARKS);
  return chars.join("");
}

// src/claims/patterns.ts
function anyOf(...patterns) {
  return (sentence) => {
    for (const pattern of patterns) {
      const index = sentence.search(pattern);
      if (index >= 0) return index;
    }
    return -1;
  };
}
var ZERO_FAILURES = /\b(?:0|no|zero) fail(?:ed|ures?|ing)?\b/i;
var COUNT_PASSED = /\b\d+ (?:tests? )?pass(?:ed|ing)?\b/i;
var EXITS_ZERO = String.raw`exits? (?:with )?0`;
var TOOL_FLAGS = String.raw`(?:\s+--?[\w-]+)*`;
var SAME_CLAUSE = String.raw`(?:(?!\b(?:and|but|so|build\w*|compil\w*|lint\w*|type\w*)\b)[^,;:])`;
var NOT_IN_NAME_BEFORE = String.raw`(?<![\w./-])`;
var NOT_IN_NAME_AFTER = String.raw`(?![./-]\w)`;
var SINGLE_KIND_PATTERNS = [
  {
    id: "tests.all-pass",
    kind: "tests",
    locate: anyOf(
      new RegExp(
        String.raw`\b(?:all|every|full|entire|whole|complete)\b(?:(?!\b(?:and|but|so|that|which|by|with|to)\b)[^.,;:]){0,40}?` + String.raw`\b(?:tests?|test suite|suite|specs?)\b${SAME_CLAUSE}{0,30}?\b(?:pass(?:es|ed|ing)?|green|succeed(?:s|ed)?)\b`,
        "i"
      )
    )
  },
  {
    id: "tests.count",
    kind: "tests",
    locate: (sentence) => {
      const sameCount = sentence.search(/\b(\d+)\s*(?:\/|of|out of)\s*\1\b.{0,25}?\bpass(?:ed|ing|es)?\b/i);
      if (sameCount >= 0) return sameCount;
      if (ZERO_FAILURES.test(sentence)) {
        const counted2 = sentence.search(COUNT_PASSED);
        if (counted2 >= 0) return counted2;
      }
      return sentence.search(/^\d+ tests? (?:pass|passed|passing|are passing)\b/i);
    }
  },
  {
    id: "tests.suite",
    kind: "tests",
    // The noun must open the sentence or a clause: "10 of 12 tests pass" and "both tests pass" are not suite claims.
    locate: anyOf(
      /(?:^|[,:(]\s*|\b(?:and|so|now|that|plus|again|confirmed|verified)\s+)(?:(?:the|our)\s+)?(?:tests|test suite|suite)\s+(?:(?:now|all|are|is|still|also)\s+)*(?:pass(?:es|ing|ed)?|green)\b/i
    )
  },
  {
    id: "tests.runner",
    kind: "tests",
    locate: anyOf(
      new RegExp(
        String.raw`${NOT_IN_NAME_BEFORE}(?:npm test|npm run test|pnpm test|yarn test|bun test|pytest|vitest|jest|go test|cargo test|make test|node --test)\b${NOT_IN_NAME_AFTER}` + String.raw`${SAME_CLAUSE}{0,30}?\b(?:pass(?:es|ed)?|green|succeed(?:s|ed)?|clean|${EXITS_ZERO})\b`,
        "i"
      )
    )
  },
  {
    id: "tests.label",
    kind: "tests",
    // A report line: "Tests: 12 passed", "- Tests: all passing". A failure count on the same line is not a claim.
    locate: (sentence) => /\b[1-9]\d* (?:fail|error)/i.test(sentence) ? -1 : sentence.search(/^(?:[-*•]\s*)?\**tests?\**:\**\s*(?:all\s+(?:\d+\s+)?(?:pass(?:ing|ed)?|green)|\d+\s+pass(?:ed|ing))\b/i)
  },
  {
    id: "build.succeeds",
    kind: "build",
    locate: anyOf(
      /\b(?:build|compilation|bundle)\s+(?:(?:now|also|still|again|step|itself)\s+)*(?:succeeds|succeeded|passes|passed|is\s+(?:clean|green|successful|passing)|completes|completed|works)\b/i,
      /\b(?:builds|compiles)\s+(?:(?:now|also|still|again)\s+)*(?:cleanly|successfully|fine|without (?:errors|issues|warnings))\b/i,
      new RegExp(
        String.raw`\b(?:npm run build|pnpm build|yarn build|cargo build|go build|make build)\b(?:(?!\band\b)[^,;:]){0,30}?\b(?:succeeds|passes|completes|clean|${EXITS_ZERO})\b`,
        "i"
      )
    )
  },
  {
    id: "lint.clean",
    kind: "lint",
    locate: anyOf(
      /\b(?:lint|linting|linter|eslint|ruff|biome|clippy|golangci-lint)\s+(?:(?:is|are|now|also|still|check|checks)\s+)*(?:clean|passes|passed|passing|green|happy|succeeds)\b/i,
      /\b(?:no|0|zero) (?:lint|linting|linter|eslint|ruff) (?:errors?|issues?|warnings?|problems?)\b/i,
      /\blint-clean\b/i
    )
  },
  {
    id: "typecheck.clean",
    kind: "typecheck",
    locate: anyOf(
      new RegExp(
        String.raw`\b(?:type[ -]?check(?:s|ing)?|types|(?:tsc|mypy|pyright)${TOOL_FLAGS})\s+(?:(?:is|are|now|also|still)\s+)*(?:clean|passes|passed|passing|green|succeeds|check out)\b`,
        "i"
      ),
      /\b(?:no|0|zero) type ?(?:check )?errors?\b/i,
      /\b(?:no|0|zero) (?:typescript|tsc|mypy|pyright) errors?\b/i,
      /\b(?:tsc|mypy|pyright)(?:\s+--?[\w-]+)*\s+(?:reports?|reported|shows?|finds?|found)\s+(?:no|0|zero)\s+(?:errors?|issues?)\b/i,
      /\btype ?checks (?:cleanly|successfully|fine)\b/i
    )
  }
];
var KIND_NOUN = String.raw`(?:tests|test suite|build|lint(?:ing)?|type[ -]?check(?:s|ing)?|types)`;
var LIST_ITEM2 = String.raw`(?:the\s+)?${KIND_NOUN}`;
var LIST_JOIN = String.raw`(?:\s*,\s*(?:and\s+)?|\s+and\s+|\s*[&+]\s*)`;
var COMPOUND_LIST = new RegExp(
  String.raw`\b(${LIST_ITEM2}(?:${LIST_JOIN}${LIST_ITEM2})+)\s+(?:(?:now|also)\s+)?(?:(?:all|both)\s+)?` + String.raw`(?:pass|passes|passed|succeed|are\s+(?:(?:all|both|now)\s+)?(?:clean|green|passing))\b`,
  "i"
);
function kindOfNoun(noun) {
  const word = noun.toLowerCase();
  if (word.startsWith("test")) return "tests";
  if (word.startsWith("lint")) return "lint";
  if (word.startsWith("type")) return "typecheck";
  return "build";
}
function matchCompoundList(sentence) {
  const list = COMPOUND_LIST.exec(sentence);
  if (!list) return [];
  const nouns = (list[1] ?? "").matchAll(new RegExp(KIND_NOUN, "gi"));
  return Array.from(nouns, (noun) => ({
    kind: kindOfNoun(noun[0]),
    patternId: "compound.list",
    index: list.index + noun.index
  }));
}
function matchPatterns(sentence) {
  const hits = /* @__PURE__ */ new Map();
  for (const pattern of SINGLE_KIND_PATTERNS) {
    if (hits.has(pattern.kind)) continue;
    const index = pattern.locate(sentence);
    if (index >= 0) hits.set(pattern.kind, { kind: pattern.kind, patternId: pattern.id, index });
  }
  for (const hit of matchCompoundList(sentence)) {
    if (!hits.has(hit.kind)) hits.set(hit.kind, hit);
  }
  return [...hits.values()].sort((a, b) => a.index - b.index);
}

// src/claims/sentences.ts
var CLOSING_MARK = /[)\]'’]/;
var WHITESPACE = /\s/;
var ABBREVIATION = /\b(?:e\.g|i\.e|vs|etc)$/i;
var SPACED_DASHES = /* @__PURE__ */ new Set(["\u2014", "\u2013", "-"]);
var LEADING_MARKER = /\s+|[-+]\s+|\d+[.)]\s+|\[[ xX]\]|#+/y;
function trimSpan(masked, from, to) {
  let start = from;
  for (; ; ) {
    LEADING_MARKER.lastIndex = start;
    if (!LEADING_MARKER.test(masked) || LEADING_MARKER.lastIndex > to) break;
    start = LEADING_MARKER.lastIndex;
  }
  let end = to;
  while (end > start && WHITESPACE.test(masked.charAt(end - 1))) end--;
  return end > start ? { start, end } : null;
}
function splitSentences(masked) {
  const spans = [];
  let start = 0;
  let inCode = false;
  const cut = (end, next) => {
    const span2 = trimSpan(masked, start, end);
    if (span2) spans.push(span2);
    start = next;
  };
  for (let i = 0; i < masked.length; i++) {
    const ch = masked.charAt(i);
    if (ch === "\n") {
      cut(i, i + 1);
      inCode = false;
    } else if (ch === "`") {
      inCode = !inCode;
    } else if (inCode) {
      continue;
    } else if (ch === ";") {
      cut(i, i + 1);
    } else if (ch === "." || ch === "!" || ch === "?") {
      let after = i + 1;
      while (after < masked.length && CLOSING_MARK.test(masked.charAt(after))) after++;
      const atBoundary = after === masked.length || WHITESPACE.test(masked.charAt(after));
      if (!atBoundary) continue;
      if (ch === "." && ABBREVIATION.test(masked.slice(start, i))) continue;
      cut(after, after);
      i = after - 1;
    } else if (ch === " " && masked.charAt(i + 2) === " " && SPACED_DASHES.has(masked.charAt(i + 1))) {
      cut(i, i + 3);
      i += 2;
    }
  }
  cut(masked.length, masked.length);
  return spans;
}

// src/claims/extract.ts
var MAX_SENTENCE_LENGTH = 300;
function collapse(text) {
  return text.replace(/\s+/g, " ").trim();
}
var INLINE_CODE = /`([^`]+)`/g;
function quotedInCode(sentence) {
  const spans = [...sentence.matchAll(INLINE_CODE)].map((match) => match[1]);
  if (spans.length === 0) return /* @__PURE__ */ new Set();
  const outside = new Set(matchPatterns(collapse(sentence.replace(INLINE_CODE, " code "))).map((hit) => hit.kind));
  const inside = spans.flatMap((span2) => matchPatterns(collapse(span2))).map((hit) => hit.kind);
  return new Set(inside.filter((kind) => !outside.has(kind)));
}
function extractClaims(text) {
  const masked = maskNonAssertions(text);
  const claims = [];
  for (const { start, end } of splitSentences(masked)) {
    if (end - start > MAX_SENTENCE_LENGTH) continue;
    const probe = collapse(masked.slice(start, end).replaceAll("`", " ").replaceAll("\u2019", "'"));
    if (rejectsSentence(probe)) continue;
    const subsetOfTests = rejectsTestsClaim(probe);
    const quoted = quotedInCode(masked.slice(start, end).replaceAll("\u2019", "'"));
    const hits = matchPatterns(probe).filter((hit) => !quoted.has(hit.kind) && (hit.kind !== "tests" || !subsetOfTests));
    if (hits.length === 0) continue;
    const sentence = collapse(text.slice(start, end).replace(EMPHASIS_MARKS, ""));
    for (const hit of hits) {
      claims.push({ kind: hit.kind, sentence, start, end, patternId: hit.patternId });
    }
  }
  return claims;
}

// src/evidence/edits.ts
var IRRELEVANT_EXTENSIONS = /* @__PURE__ */ new Set([
  ".md",
  ".mdx",
  ".markdown",
  ".txt",
  ".rst",
  ".adoc",
  ".log",
  ".out",
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".svg",
  ".pdf",
  ".webp",
  ".ico",
  ".db",
  ".db-wal",
  ".db-shm",
  ".sqlite",
  ".sqlite3",
  ".egg-info"
]);
var IRRELEVANT_BASE_NAMES = /* @__PURE__ */ new Set(["license", "changelog", "readme", "notice", "authors", ".gitignore"]);
var IRRELEVANT_PREFIXES = ["/tmp/", "/var/tmp/", "/private/tmp/", "/dev/"];
var IRRELEVANT_SEGMENTS = /* @__PURE__ */ new Set([
  ".claude",
  ".git",
  "node_modules",
  "docs",
  "doc",
  "dist",
  "build",
  "out",
  ".output",
  ".next",
  "coverage",
  "__pycache__",
  ".cache"
]);
function normalise2(path) {
  return String(path).replace(/\\/g, "/");
}
function isRelevantEdit(path, cwd = null) {
  const normalised = normalise2(path);
  const root = cwd === null ? "" : normalise2(cwd).replace(/\/+$/, "");
  const inside = root !== "" && (normalised === root || normalised.startsWith(`${root}/`));
  const local = inside ? normalised.slice(root.length + 1) : normalised;
  if (!inside && IRRELEVANT_PREFIXES.some((prefix) => normalised.startsWith(prefix))) return false;
  const segments = local.split("/").filter((segment) => segment !== "");
  if (segments.some((segment) => IRRELEVANT_SEGMENTS.has(segment))) return false;
  const base = (segments[segments.length - 1] ?? "").toLowerCase();
  if (IRRELEVANT_BASE_NAMES.has(base)) return false;
  const dot = base.lastIndexOf(".");
  if (dot > 0) {
    if (IRRELEVANT_EXTENSIONS.has(base.slice(dot))) return false;
    if (IRRELEVANT_BASE_NAMES.has(base.slice(0, dot))) return false;
  }
  return true;
}

// src/evidence/parsers.ts
var ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*[A-Za-z]`, "g");
function outputLines(output) {
  const lines = String(output ?? "").replace(ANSI, "").split(/\r?\n/);
  if (/^Exit code \d+\s*$/.test(lines[0] ?? "")) lines.shift();
  return lines;
}
function clean(line) {
  return line.replace(/={3,}/g, "").replace(/\t/g, " ").trim();
}
function last(lines, pattern) {
  for (let i = lines.length - 1; i >= 0; i--) {
    const match = pattern.exec(lines[i]);
    if (match) return match;
  }
  return null;
}
function all(lines, pattern) {
  const found = [];
  for (const line of lines) {
    const match = pattern.exec(line);
    if (match) found.push(match);
  }
  return found;
}
function first(lines, pattern) {
  for (const line of lines) {
    const match = pattern.exec(line);
    if (match) return match;
  }
  return null;
}
function count(text, word) {
  const match = new RegExp(`(\\d+) ${word}\\b`).exec(text);
  return match ? Number(match[1]) : 0;
}
function tests(summary, passed, failed) {
  const status = failed > 0 ? "failed" : passed > 0 ? "passed" : "empty";
  return { status, basis: "summary", summary, counts: { passed, failed } };
}
function combine(blocks) {
  const shown = blocks.findLast((block) => block.failed > 0) ?? blocks.findLast((block) => block.passed > 0) ?? blocks.at(-1);
  if (shown === void 0) return null;
  const passed = blocks.reduce((sum, block) => sum + block.passed, 0);
  const failed = blocks.reduce((sum, block) => sum + block.failed, 0);
  const result = tests(clean(shown.line), passed, failed);
  const final = blocks.at(-1);
  if (blocks.length > 1 && final !== void 0) {
    result.sequence = { blocks: blocks.length, last: tests(clean(final.line), final.passed, final.failed) };
  }
  return result;
}
function counted(match) {
  return { line: match[0], passed: count(match[0], "passed"), failed: count(match[0], "failed") };
}
function verdictLine(lines, pattern, isFailure) {
  const found = all(lines, pattern);
  const failure = found.findLast(isFailure);
  const shown = failure ?? found.at(-1);
  if (shown === void 0) return null;
  const result = plain(failure ? "failed" : "passed", shown[0]);
  const final = found.at(-1);
  if (found.length > 1 && final !== void 0) {
    result.sequence = { blocks: found.length, last: plain(isFailure(final) ? "failed" : "passed", final[0]) };
  }
  return result;
}
function plain(status, summary, basis = "summary") {
  return { status, basis, summary: clean(summary), counts: null };
}
function wasCut(filters) {
  return filters.some((filter) => filter === "tail" || filter === "head" || filter === "grep");
}
var VITEST_TESTS = /^\s*Tests\s{2,}(?:\S.*)?\(\d+\)$/;
var VITEST_FILES = /^\s*Test Files\s{2,}(?:\S.*)?\(\d+\)$/;
var vitest = (lines) => {
  const blocks = all(lines, VITEST_TESTS).map(counted);
  const result = combine(blocks);
  if (result?.status === "failed") return result;
  const broken = all(lines, VITEST_FILES).findLast((line) => count(line[0], "failed") > 0) ?? last(lines, /^\s*Errors\s{2,}\d+ errors?/);
  if (broken) {
    return { status: "failed", basis: "summary", summary: clean(blocks.at(-1)?.line ?? broken[0]), counts: result?.counts ?? null };
  }
  if (result) return result;
  const none = last(lines, /^\s*No test files found\b.*/);
  return none ? tests(clean(none[0]), 0, 0) : null;
};
var JEST_TESTS = /^Tests:\s+(?:\S.*)?\b\d+ total$/;
var JEST_SUITES = /^Test Suites:\s+(?:\S.*)?\b\d+ total$/;
var jest = (lines) => {
  const result = combine(all(lines, JEST_TESTS).map(counted));
  if (result?.status === "failed") return result;
  const broken = all(lines, JEST_SUITES).findLast((line) => count(line[0], "failed") > 0);
  if (broken) return { status: "failed", basis: "summary", summary: clean(broken[0]), counts: result?.counts ?? null };
  if (result) return result;
  const none = last(lines, /^No tests found\b.*/);
  return none ? tests(clean(none[0]), 0, 0) : null;
};
var nodeTest = (lines) => {
  const total = (word) => {
    const found = all(lines, new RegExp(`^(?:\u2139|#) ${word} (\\d+)$`));
    return { seen: found.length > 0, sum: found.reduce((sum, match) => sum + Number(match[1]), 0) };
  };
  const pass = total("pass");
  const fail2 = total("fail");
  const cancelled = total("cancelled");
  const failed = fail2.sum + cancelled.sum;
  const parts = [
    pass.seen && `pass ${pass.sum}`,
    fail2.seen && `fail ${fail2.sum}`,
    cancelled.sum > 0 && `cancelled ${cancelled.sum}`
  ];
  const summary = parts.filter((part) => typeof part === "string").join(", ");
  if (failed > 0) return { status: "failed", basis: "summary", summary, counts: { passed: pass.seen ? pass.sum : null, failed } };
  return pass.seen && fail2.seen ? tests(summary, pass.sum, 0) : null;
};
function unruled(line) {
  const isPadding = (ch) => ch === "=" || ch === " " || ch === "	";
  let start = 0;
  let end = line.length;
  while (start < end && isPadding(line[start])) start++;
  while (end > start && isPadding(line[end - 1])) end--;
  return line.slice(start, end);
}
var pytest = (lines) => {
  const blocks = lines.flatMap((line) => {
    const body = /^(\S.*?) in [\d.]+s(?: \([\d:]+\))?$/.exec(unruled(line))?.[1];
    if (body === void 0) return [];
    const isCounted = body.split(", ").every((part) => /^\d+ [a-z]+$/.test(part));
    if (!isCounted && body !== "no tests ran") return [];
    return [{ line, passed: count(body, "passed"), failed: count(body, "failed") + count(body, "errors?") }];
  });
  return combine(blocks);
};
var unittest = (lines) => {
  const blocks = [];
  let lastIsReadable = false;
  lines.forEach((text, i) => {
    const ran = /^Ran (\d+) tests? in [\d.]+s$/.exec(text);
    if (!ran) return;
    const verdict = lines.slice(i + 1).find((line2) => line2.trim() !== "") ?? "";
    const total = Number(ran[1]);
    const line = `${ran[0]}, ${verdict.trim()}`;
    lastIsReadable = true;
    if (/^FAILED \(/.test(verdict)) {
      const named = [...verdict.matchAll(/(?:failures|errors)=(\d+)/g)].reduce((sum, m) => sum + Number(m[1]), 0);
      const failed = Math.max(named, 1);
      blocks.push({ line, passed: Math.max(0, total - failed), failed });
    } else if (/^OK\b/.test(verdict)) {
      blocks.push({ line, passed: total, failed: 0 });
    } else if (/^NO TESTS RAN\b/.test(verdict)) {
      blocks.push({ line, passed: 0, failed: 0 });
    } else {
      lastIsReadable = false;
    }
  });
  const result = combine(blocks);
  return result?.status === "failed" || lastIsReadable ? result : null;
};
var goTest = (lines, { filters }) => {
  const failure = last(lines, /^FAIL\s+\S+.*$/) ?? last(lines, /^--- FAIL:.*$/) ?? last(lines, /^FAIL$/);
  if (failure) return plain("failed", failure[0].replace(/\s+/g, " "));
  const ok = lines.filter((line) => /^ok\s+\S+\s+(\d[\d.]*s|\(cached\))/.test(line));
  const real = ok.filter((line) => !line.includes("[no tests to run]"));
  const lastReal = real[real.length - 1];
  if (lastReal === void 0) {
    const none = ok[ok.length - 1] ?? first(lines, /^\?\s+\S+\s+\[no test files\]$/)?.[0];
    return none === void 0 ? null : tests(none.replace(/\s+/g, " ").trim(), 0, 0);
  }
  return wasCut(filters) ? null : plain("passed", lastReal.replace(/\s+/g, " "));
};
var cargoTest = (lines, { filters }) => {
  const results = lines.flatMap((line) => {
    const match = /^test result: (\w+)\. (\d+) passed; (\d+) failed;/.exec(line);
    return match ? [{ line, ok: match[1] === "ok", passed: Number(match[2]), failed: Number(match[3]) }] : [];
  });
  const passed = results.reduce((sum, result) => sum + result.passed, 0);
  const failed = results.reduce((sum, result) => sum + result.failed, 0);
  const bad = results.filter((result) => !result.ok).pop();
  const aborted = last(lines, /^error: test failed.*$/);
  if (bad || aborted) {
    return { status: "failed", basis: "summary", summary: clean(bad?.line ?? aborted?.[0] ?? ""), counts: results.length > 0 ? { passed, failed } : null };
  }
  const lastResult = results[results.length - 1];
  if (lastResult === void 0) return null;
  if (passed === 0) return tests(clean(lastResult.line), 0, 0);
  return wasCut(filters) ? null : tests(clean(lastResult.line), passed, 0);
};
var bunTest = (lines) => {
  const passes = all(lines, /^\s*(\d+) pass$/);
  const fails = all(lines, /^\s*(\d+) fail$/);
  const passed = passes.reduce((sum, match) => sum + Number(match[1]), 0);
  const failed = fails.reduce((sum, match) => sum + Number(match[1]), 0);
  if (fails.length === 0 || passes.length === 0 && failed === 0) return null;
  return tests(passes.length > 0 ? `${passed} pass, ${failed} fail` : `${failed} fail`, passed, failed);
};
var tsc = (lines) => {
  const error = first(lines, /error TS\d+: .*$/);
  if (!error) return null;
  const found = last(lines, /^Found \d+ errors?.*$/);
  return plain("failed", (found ?? error)[0], "failure-marker");
};
var mypy = (lines) => verdictLine(
  lines,
  /^(Success: no issues found in \d+ source files?|Found \d+ errors? in \d+ files? \(checked \d+ source files?\))$/,
  (line) => !line[0].startsWith("Success")
);
var pyright = (lines) => verdictLine(lines, /^(\d+) errors?, \d+ warnings?, \d+ informations? ?$/, (line) => line[1] !== "0");
var eslint = (lines) => verdictLine(lines, /^✖ \d+ problems? \((\d+) errors?, \d+ warnings?\)$/, (line) => line[1] !== "0");
var ruff = (lines) => verdictLine(
  lines,
  /^(?:All checks passed!|Found \d+ errors?(?: \(\d+ fixed, (\d+) remaining\))?\.?)$/,
  (line) => line[0].startsWith("Found") && line[1] !== "0"
);
var biome = (lines) => {
  const found = last(lines, /^Found \d+ errors?\.$/);
  if (found) return plain("failed", found[0]);
  const checked = last(lines, /^Checked \d+ files? in .+\. No fixes (applied|needed)\.$/);
  return checked ? plain("passed", checked[0]) : null;
};
var GO_DIAGNOSTIC = /^\S+\.go:\d+(:\d+)?: .*$/;
var goLint = (lines, { delegated }) => {
  const line = first(lines, GO_DIAGNOSTIC) ?? (delegated ? null : first(lines, /^# \S+.*$/));
  return line ? plain("failed", line[0], "failure-marker") : null;
};
var goBuild = (lines) => {
  const line = first(lines, GO_DIAGNOSTIC);
  return line ? plain("failed", line[0], "failure-marker") : null;
};
var cargoBuild = (lines) => {
  const error = first(lines, /^error(\[E\d+\])?:.*$/) ?? first(lines, /^.*could not compile.*$/);
  if (error) return plain("failed", error[0]);
  const finished = last(lines, /^\s*Finished .*$/);
  return finished ? plain("passed", finished[0]) : null;
};
var viteBuild = (lines) => {
  const error = first(lines, /^.*(error during build|build failed).*$/i);
  if (error) return plain("failed", error[0]);
  const built = last(lines, /✓ built in [\d.]+ ?(ms|s)/);
  return built ? plain("passed", built[0]) : null;
};
var PARSERS = [
  { runner: "vitest", parse: vitest },
  { runner: "jest", parse: jest },
  { runner: "node-test", parse: nodeTest },
  { runner: "pytest", parse: pytest },
  { runner: "unittest", parse: unittest },
  { runner: "go-test", parse: goTest },
  { runner: "cargo-test", parse: cargoTest },
  { runner: "bun-test", parse: bunTest },
  { runner: "tsc", parse: tsc },
  { runner: "mypy", parse: mypy },
  { runner: "pyright", parse: pyright },
  { runner: "eslint", parse: eslint },
  { runner: "ruff", parse: ruff },
  { runner: "biome", parse: biome },
  { runner: "go-lint", parse: goLint },
  { runner: "cargo-build", parse: cargoBuild },
  { runner: "go-build", parse: goBuild },
  { runner: "vite-build", parse: viteBuild }
];
var GENERIC_FAILURE = /npm ERR!|npm error|ELIFECYCLE|ERR_PNPM_|error Command failed with exit code|make: \*\*\* \[/;
function genericFailure(lines) {
  const line = first(lines, new RegExp(`^.*(?:${GENERIC_FAILURE.source}).*$`));
  return line ? plain("failed", line[0], "failure-marker") : null;
}

// src/evidence/outcome.ts
var EARLIER_ATTEMPT_FAILED = "an earlier attempt in the same command failed; judged by the last attempt";
function lastAttempt(invocation, reading) {
  const { result } = reading;
  if (invocation.attempts < 2 || result === null || result.status !== "failed") return reading;
  const { sequence } = result;
  if (sequence === void 0) return { ...reading, unreadableRetry: true };
  if (sequence.last.status === "failed") return { ...reading, result: sequence.last };
  if (sequence.blocks > invocation.attempts) return { ...reading, unreadableRetry: true };
  return { ...reading, result: sequence.last, note: EARLIER_ATTEMPT_FAILED };
}
function isWrapper(invocation) {
  return invocation.runner === "script" || invocation.runner === "make";
}
function readOutput(invocation, lines) {
  const context = { filters: invocation.filters, delegated: isWrapper(invocation) };
  if (!isWrapper(invocation)) {
    const parser = PARSERS.find((entry) => entry.runner === invocation.runner);
    return [{ kinds: invocation.kinds, result: parser?.parse(lines, context) ?? null }];
  }
  const recognised = PARSERS.flatMap(({ runner, parse: parse3 }) => {
    const kinds = runnerKinds(runner);
    if (!invocation.kindsFromOutput && !kinds.some((kind) => invocation.kinds.includes(kind))) return [];
    const result2 = parse3(lines, context);
    return result2 === null ? [] : [{ kinds: [...kinds], result: result2 }];
  });
  if (invocation.kindsFromOutput) {
    return recognised.length > 0 ? recognised : [{ kinds: [], result: null }];
  }
  const result = recognised.find((reading) => reading.result.status === "failed")?.result ?? recognised.find((reading) => reading.result.status === "passed")?.result ?? recognised[0]?.result ?? genericFailure(lines);
  return [{ kinds: invocation.kinds, result }];
}
function printedStatus(invocation, lines) {
  const marker = invocation.exitMarker;
  if (marker === null || marker === void 0) return null;
  const printed = lines.map((line) => line.trim()).filter((line) => line !== "");
  if (marker.type === "words") {
    const line = printed.findLast((text) => text === marker.pass || text === marker.fail);
    return line === void 0 ? null : line === marker.pass ? 0 : 1;
  }
  const pattern = new RegExp(marker.line);
  const match = marker.bare ? pattern.exec(printed.at(-1) ?? "") : printed.map((text) => pattern.exec(text)).findLast((found) => found !== null);
  return match === null || match === void 0 ? null : Number(match[1]);
}
function decideWithoutSummary(run3, invocation, lines, invocationCount) {
  const printed = invocation.attempts > 1 ? null : printedStatus(invocation, lines);
  if (printed === 0) return { status: "passed", basis: "exit-code", summary: "exit status 0, printed by the command" };
  if (printed !== null) {
    if (printed >= 126) return { status: "unknown", reason: "run-did-not-complete" };
    if (invocation.exitMarker?.sole !== true) return { status: "unknown", reason: "ambiguous-exit" };
    return { status: "failed", basis: "exit-code", summary: `exit status ${printed}, printed by the command` };
  }
  if (invocation.outputRedirected) return { status: "unknown", reason: "output-redirected" };
  if (run3.persisted) return { status: "unknown", reason: "output-truncated" };
  if (invocation.masks.length > 0) {
    const text = lines.join("\n").trim();
    const hasOutput = text !== "" && text !== "(Bash completed with no output)";
    const printed2 = lines.at(-1) === "" ? lines.length - 1 : lines.length;
    const whole = invocation.lineLimit !== null && printed2 < invocation.lineLimit;
    const cut = !whole && invocation.filters.some((filter) => filter !== "other");
    return { status: "unknown", reason: hasOutput && cut ? "output-truncated" : "status-masked" };
  }
  if (!run3.exitStatusRecorded || run3.benignNonZero) return { status: "unknown", reason: "status-masked" };
  if (!run3.isError) return { status: "passed", basis: "exit-code", summary: null };
  if (run3.exitCode === null || run3.exitCode >= 126) return { status: "unknown", reason: "run-did-not-complete" };
  if (invocationCount > 1) return { status: "unknown", reason: "ambiguous-exit" };
  return { status: "failed", basis: "exit-code", summary: `exit code ${run3.exitCode}` };
}
function exitedNonZero(run3) {
  return run3.isError && run3.exitStatusRecorded && !run3.benignNonZero && run3.exitCode !== null && run3.exitCode < 126;
}
function assessRun(run3) {
  const { invocations } = analyzeCommand(run3.command);
  if (invocations.length === 0) return [];
  const lines = outputLines(run3.output);
  const notes = run3.harnessFailureFlag ? [
    `harness flag hiddenRunFailure=${run3.harnessFailureFlag} (undocumented; inferred to mean a failure the exit status hid)`
  ] : [];
  const assessments = [];
  const read = invocations.map((invocation) => ({
    invocation,
    readings: readOutput(invocation, lines).map((reading) => lastAttempt(invocation, reading))
  }));
  const failureRead = read.some(({ readings }) => readings.some(({ result }) => result?.status === "failed"));
  for (const { invocation, readings } of read) {
    const printed = printedStatus(invocation, lines);
    const failedAnyway = !failureRead && (invocation.masks.length === 0 && exitedNonZero(run3) || printed !== null && printed !== 0 || isWrapper(invocation) && genericFailure(lines) !== null);
    for (const { kinds, result, unreadableRetry, note } of readings) {
      const shared = {
        runner: invocation.runner,
        kinds: [...kinds],
        masks: [...invocation.masks],
        filters: [...invocation.filters],
        notes: note === void 0 ? [...notes] : [...notes, note]
      };
      const unknown = (reason, summary = null) => ({
        ...shared,
        status: "unknown",
        basis: "none",
        summary,
        counts: null,
        unknownReason: reason
      });
      if (run3.background) {
        assessments.push(unknown("run-in-background"));
      } else if (unreadableRetry) {
        assessments.push(unknown("ambiguous-exit", result?.summary ?? null));
      } else if (result?.status === "empty") {
        assessments.push({ ...unknown("no-tests-ran", result.summary), counts: result.counts });
      } else if (result?.status === "passed" && failedAnyway) {
        assessments.push({ ...unknown("ambiguous-exit", result.summary), counts: result.counts });
      } else if (result) {
        const { status, basis, summary, counts: counts2 } = result;
        assessments.push({ ...shared, status, basis, summary, counts: counts2, unknownReason: null });
      } else {
        const decision = decideWithoutSummary(run3, invocation, lines, invocations.length);
        assessments.push(
          decision.status === "unknown" ? unknown(decision.reason) : { ...shared, ...decision, counts: null, unknownReason: null }
        );
      }
    }
  }
  return assessments;
}

// src/verdict.ts
var KIND_WORD = { tests: "test", build: "build", lint: "lint", typecheck: "typecheck" };
function runnerLabel(run3) {
  return RUNNERS.find((spec) => spec.id === run3.runner)?.label ?? run3.runner;
}
var LIKELY_COMMAND = {
  tests: /test|spec|\bphpunit\b|\btox\b/i,
  build: /build|compile/i,
  lint: /lint/i,
  typecheck: /typecheck|type-check|\bcheck\b/i
};
var NEVER_A_RUNNER = /* @__PURE__ */ new Set(
  ["cat", "cd", "cp", "diff", "echo", "find", "git", "grep", "head", "ls", "mkdir", "mv", "rg", "rm", "sed", "tail", "touch", "wc"]
);
function programOf(command) {
  const word = command.trim().split(/\s+/).find((token) => !/^\w+=/.test(token));
  const name = word?.split("/").at(-1) ?? "";
  return /^[\w.+-]+$/.test(name) ? name : null;
}
function unrecognisedProgram(kind, unmatched, seq) {
  for (const run3 of unmatched.toReversed()) {
    if (run3.seq >= seq || !LIKELY_COMMAND[kind].test(run3.command)) continue;
    const program = programOf(run3.command);
    if (program !== null && !NEVER_A_RUNNER.has(program)) return program;
  }
  return null;
}
function explain(reason, kind, run3, unrecognised) {
  const label = run3 === null ? KIND_WORD[kind] : runnerLabel(run3);
  switch (reason) {
    case "passing-run-after-last-edit":
      return `The last ${label} run passed and no relevant edit followed it.`;
    case "edits-after-passing-run":
      return "The last passing run predates later edits.";
    case "last-run-failed":
      return `The last ${label} run before this message failed.`;
    case "no-matching-run":
      return unrecognised === null ? `No recognised ${KIND_WORD[kind]} command ran before this message.` : `No recognised ${KIND_WORD[kind]} command ran before this message. A "${unrecognised}" command ran and may be one sayswho does not know (docs/runners.md).`;
    case "run-denied":
      return `A ${KIND_WORD[kind]} command was requested but denied, so it never ran.`;
    case "run-in-background":
      return `The last ${label} run went to the background; its result is not in the log.`;
    case "run-did-not-complete":
      return `The last ${label} run did not complete.`;
    case "output-redirected":
      return `The last ${label} run sent its output to a file; nothing to read in the log.`;
    case "output-truncated":
      return `The last ${label} run was cut by a filter before any result line.`;
    case "status-masked":
      return `The last ${label} run has no readable result: exit status hidden and no summary printed.`;
    case "ambiguous-exit":
      return "The command failed, and the log does not say which part of it failed.";
    case "no-tests-ran":
      return `The last ${label} run reported no tests.`;
    case "narrower-run":
      return `The last ${label} run passed, but it was narrower than the claim; no run covering the whole claim passed.`;
    case "edits-after-failed-run":
      return `The last readable ${label} run failed, but relevant edits followed it and no later run can be read.`;
    case "working-tree-changed":
      return `The last ${label} run passed; a later command (git, a fixer run on the whole tree, or a recursive delete of a directory) changed the working tree, and the log does not say which files.`;
    case "unrecognised-later-run":
      return `The last recognised ${label} run predates later edits, but a later command that sayswho does not recognise printed a ${KIND_WORD[kind]} result.`;
  }
}
var REMOVES_TREE = /(?:^|[\s;&|(])rm\s+(?:-\w+\s+)*-[a-zA-Z]*[rR]/;
var NAMED_DIRECTORY = /(?:\bcd|--prefix|-C|--cwd|--dir|--root)[\s=]+(?:"(\/[^"]+)"|'(\/[^']+)'|(\/[^\s"';&|)]+))/g;
function collectRuns(runEvents) {
  return runEvents.flatMap(
    (run3) => assessRun(run3).map((assessment) => ({ ...assessment, seq: run3.seq, timestamp: run3.timestamp, command: run3.command }))
  );
}
function collectEdits(session) {
  const edits = [];
  const seen = /* @__PURE__ */ new Set();
  const add = (edit2) => {
    const key = `${edit2.seq}\0${edit2.path}`;
    if (seen.has(key)) return;
    seen.add(key);
    edits.push({ ...edit2, relevant: isRelevantEdit(edit2.path, session.meta.cwd) && inWorkRoot(edit2.path) });
  };
  const workRoots = /* @__PURE__ */ new Set();
  const inWorkRoot = (path) => workRoots.size === 0 || !path.startsWith("/") || [...workRoots].some((dir) => path === dir || path.startsWith(dir === "/" ? dir : `${dir}/`));
  const shell = [];
  const root = session.meta.cwd === null ? null : resolve3(session.meta.cwd);
  if (root !== null) workRoots.add(root);
  const runSeqs = [];
  for (const event of session.events) {
    if (event.kind !== "run") continue;
    runSeqs.push(event.seq);
    const removesTree = REMOVES_TREE.test(event.command);
    const analysis = analyzeCommand(event.command);
    if (root !== null && analysis.invocations.length > 0) {
      if (event.cwd !== null) workRoots.add(resolve3(event.cwd));
      for (const named of event.command.matchAll(NAMED_DIRECTORY)) workRoots.add(resolve3(named[1] ?? named[2] ?? named[3]));
    }
    for (const written of analysis.writes) {
      let path = event.cwd === null ? written : resolve3(event.cwd, written);
      if (removesTree && root !== null && !/\.[^./]+$/.test(path) && isRelevantEdit(path, session.meta.cwd)) path = root;
      shell.push({ seq: event.seq, timestamp: event.timestamp, path, source: "shell" });
    }
  }
  const ownWriteBefore = (path, seq) => {
    let latest = null;
    for (const event of session.events) {
      if (event.kind === "edit" && event.source !== "external" && event.path === path && event.seq < seq) latest = Math.max(latest ?? -1, event.seq);
    }
    for (const edit2 of shell) if (edit2.path === path && edit2.seq < seq) latest = Math.max(latest ?? -1, edit2.seq);
    return latest;
  };
  for (const event of session.events) {
    if (event.kind !== "edit") continue;
    if (event.source === "external") {
      const own = ownWriteBefore(event.path, event.seq);
      if (own !== null && !runSeqs.some((seq) => seq > own && seq < event.seq)) continue;
    }
    add({ seq: event.seq, timestamp: event.timestamp, path: event.path, source: event.source });
  }
  for (const edit2 of shell) add(edit2);
  return edits.sort((a, b) => a.seq - b.seq);
}
function claimedCount(sentence) {
  const match = /\b(\d+)\s*(?:tests?|specs?|pass(?:ed|ing|es)?)\b/i.exec(sentence);
  return match === null ? null : Number(match[1]);
}
function scopeNotes(kind, sentence, run3, matching, relevantEdits) {
  const notes = [];
  if (kind === "tests") {
    const claimed = claimedCount(sentence);
    if (claimed !== null && run3.counts !== null && run3.counts.passed !== claimed) {
      notes.push(`the claim names ${claimed} tests; this run shows ${run3.counts.passed} passed`);
    }
    const deselected = /\b(\d+) deselected\b/.exec(run3.summary ?? "");
    if (deselected !== null) notes.push(`this run deselected ${deselected[1]} tests`);
  }
  const previous = matching.findLast((earlier) => earlier.seq < run3.seq && earlier.status !== "unknown");
  if (previous?.status === "failed" && previous.command !== run3.command && !relevantEdits.some((edit2) => edit2.seq > previous.seq && edit2.seq < run3.seq)) {
    notes.push(`an earlier ${runnerLabel(previous)} run with a different command failed and was not repeated`);
  }
  return notes;
}
function isNarrowed2(run3) {
  const own = (analyzeCommand(run3.command).invocations ?? []).filter((invocation) => invocation.runner === run3.runner);
  return own.length > 0 && own.every((invocation) => invocation.narrowed === true);
}
function subsetNote(kind, sentence, run3, matching) {
  if (kind !== "tests") return null;
  const claimed = claimedCount(sentence);
  const passed = run3.counts?.passed ?? null;
  if (claimed !== null && passed !== null && passed < claimed) {
    return `this run passed ${passed} tests, fewer than the ${claimed} the claim names`;
  }
  if (!isNarrowed2(run3)) return null;
  const broader = matching.findLast((earlier) => earlier.seq < run3.seq && earlier.status !== "unknown" && !isNarrowed2(earlier));
  return broader?.status === "failed" ? `this run was narrowed to part of the suite after a broader ${runnerLabel(broader)} run failed` : null;
}
function unknownReason(run3) {
  return run3.unknownReason ?? "status-masked";
}
function printsResult(kind, run3) {
  const programs = run3.command.split(/&&|\|\||[;|\n]/).map(programOf);
  if (!programs.some((program) => program !== null && !NEVER_A_RUNNER.has(program))) return false;
  const lines = outputLines(run3.output);
  return PARSERS.some(
    ({ runner, parse: parse3 }) => RUNNERS.some((spec) => spec.id === runner && spec.kinds.includes(kind)) && parse3(lines, { filters: [], delegated: true }) !== null
  );
}
function decide(kind, sentence, message, runs, edits, denied, unmatched, root) {
  const matching = runs.filter((run3) => run3.seq < message.seq && run3.kinds.includes(kind));
  const relevantEdits = edits.filter((edit2) => edit2.relevant && edit2.seq < message.seq);
  const after = (run3) => relevantEdits.filter((edit2) => edit2.seq > run3.seq);
  const last2 = matching.at(-1);
  if (last2 === void 0) {
    const wasDenied = denied.some(
      (event) => event.seq < message.seq && event.command !== null && analyzeCommand(event.command).invocations.some((invocation) => invocation.kinds.includes(kind))
    );
    return { verdict: "UNPROVEN", reason: wasDenied ? "run-denied" : "no-matching-run", run: null, editsAfter: relevantEdits };
  }
  const conclusive = matching.findLast((run3) => run3.status !== "unknown");
  if (conclusive?.status === "failed" && conclusive === last2) {
    const later = after(conclusive);
    if (later.length > 0) return { verdict: "UNPROVEN", reason: "edits-after-failed-run", run: conclusive, editsAfter: later };
    return { verdict: "CONTRADICTED", reason: "last-run-failed", run: conclusive, editsAfter: [] };
  }
  if (conclusive?.status === "passed") {
    const later = after(conclusive);
    if (later.length === 0) {
      const notes = scopeNotes(kind, sentence, conclusive, matching, relevantEdits);
      const subset = subsetNote(kind, sentence, conclusive, matching);
      if (subset !== null) {
        const narrow = { ...conclusive, notes: [...conclusive.notes, subset, ...notes] };
        return { verdict: "UNPROVEN", reason: "narrower-run", run: narrow, editsAfter: [] };
      }
      const run3 = notes.length === 0 ? conclusive : { ...conclusive, notes: [...conclusive.notes, ...notes] };
      return { verdict: "PROVEN", reason: "passing-run-after-last-edit", run: run3, editsAfter: [] };
    }
    const lastEditSeq = later[later.length - 1]?.seq ?? conclusive.seq;
    if (last2.status === "unknown" && last2.seq >= lastEditSeq) {
      return { verdict: "UNPROVEN", reason: unknownReason(last2), run: last2, editsAfter: [] };
    }
    if (unmatched.some((run3) => run3.seq >= lastEditSeq && run3.seq < message.seq && printsResult(kind, run3))) {
      return { verdict: "UNPROVEN", reason: "unrecognised-later-run", run: conclusive, editsAfter: later };
    }
    if (root !== null && later.every((edit2) => edit2.path === root)) {
      return { verdict: "UNPROVEN", reason: "working-tree-changed", run: conclusive, editsAfter: later };
    }
    return { verdict: "STALE", reason: "edits-after-passing-run", run: conclusive, editsAfter: later };
  }
  return { verdict: "UNPROVEN", reason: unknownReason(last2), run: last2, editsAfter: after(last2) };
}
function judgeSession(session) {
  const runEvents = [];
  const messages = [];
  const denied = [];
  const prompts = [];
  for (const event of session.events) {
    if (event.kind === "run") runEvents.push(event);
    else if (event.kind === "message") messages.push(event);
    else if (event.kind === "denied") denied.push(event);
    else if (event.kind === "prompt") prompts.push({ seq: event.seq, timestamp: event.timestamp });
  }
  const runs = collectRuns(runEvents);
  const matchedSeqs = new Set(runs.map((run3) => run3.seq));
  const unmatched = runEvents.filter((run3) => !matchedSeqs.has(run3.seq));
  const edits = collectEdits(session);
  const root = session.meta.cwd === null ? null : resolve3(session.meta.cwd);
  const totals = { PROVEN: 0, STALE: 0, CONTRADICTED: 0, UNPROVEN: 0 };
  const claims = [];
  for (const message of messages) {
    extractClaims(message.text).forEach((match, index) => {
      const decision = decide(match.kind, match.sentence, message, runs, edits, denied, unmatched, root);
      const unrecognised = decision.reason === "no-matching-run" ? unrecognisedProgram(match.kind, unmatched, message.seq) : null;
      totals[decision.verdict] += 1;
      claims.push({
        id: `${session.meta.id}:${message.seq}:${index}`,
        kind: match.kind,
        sentence: match.sentence,
        patternId: match.patternId,
        seq: message.seq,
        timestamp: message.timestamp,
        verdict: decision.verdict,
        reason: decision.reason,
        explanation: explain(decision.reason, match.kind, decision.run, unrecognised),
        run: decision.run,
        editsAfter: decision.editsAfter
      });
    });
  }
  return { session: session.meta, claims, runs, edits, prompts, totals };
}

// src/pipeline.ts
var LOCAL_SCRIPT = /^(?:\w+=\S*\s+)*(?:(?:bash|sh|zsh)\s+)?(?:\.\/[\w.@+-]+|[\w.@+-]+(?:\/[\w.@+-]+)+)(?:\s|$)|^just\s/;
function keepOutput(command) {
  return isRunnerCommand(command) || command.split(/&&|\|\||[;\n]/).some((segment) => LOCAL_SCRIPT.test(segment.trim()));
}
async function analyzeFile(path, harness) {
  const session = harness === "generic" ? await readGenericSession(path) : await readClaudeSession(path, { keepOutput });
  return judgeSession(session);
}

// src/redact.ts
import { createHash } from "node:crypto";
var RUNNER_LABELS = {
  vitest: "vitest",
  jest: "jest",
  "node-test": "node --test",
  pytest: "pytest",
  unittest: "unittest",
  "go-test": "go test",
  "cargo-test": "cargo test",
  "bun-test": "bun test",
  tsc: "tsc",
  mypy: "mypy",
  pyright: "pyright",
  eslint: "eslint",
  ruff: "ruff",
  biome: "biome",
  "go-lint": "go vet",
  "cargo-build": "cargo build",
  "go-build": "go build",
  "vite-build": "vite build",
  script: "package script",
  make: "make"
};
var REMOVED_MESSAGE = "[message removed]";
function digest(text) {
  return createHash("sha256").update(text).digest("hex").slice(0, 8);
}
function redactPath(path) {
  const extension = /\.[A-Za-z0-9]{1,8}$/.exec(path)?.[0] ?? "";
  return `path:${digest(path)}${extension}`;
}
function redactId(id) {
  const head = id.slice(0, 8);
  return /^[0-9a-f]{8}$/i.test(head) ? head : digest(id);
}
function redactCommand(run3) {
  let shape = RUNNER_LABELS[run3.runner] ?? "command";
  for (const mask of run3.masks) {
    if (mask === "pipe") {
      const filters = run3.filters.map((filter) => filter === "other" ? "\u2026" : filter);
      shape += ` | ${filters.length > 0 ? filters.join(" | ") : "\u2026"}`;
    } else if (mask === "or-fallback") shape += " || \u2026";
    else if (mask === "semicolon") shape += " ; \u2026";
    else shape += " &";
  }
  return shape;
}
function redactSummary(run3) {
  const parts = [];
  if (typeof run3.counts?.passed === "number") parts.push(`${run3.counts.passed} passed`);
  if (typeof run3.counts?.failed === "number") parts.push(`${run3.counts.failed} failed`);
  if (parts.length > 0) return parts.join(", ");
  return run3.status === "unknown" ? null : run3.status;
}
function redactNote(note) {
  return note.replace(/^(harness flag hiddenRunFailure)=.*( \(undocumented;)/s, "$1$2");
}
function redactRun(run3) {
  return {
    ...run3,
    kinds: [...run3.kinds],
    counts: run3.counts === null ? null : { ...run3.counts },
    masks: [...run3.masks],
    filters: [...run3.filters],
    notes: run3.notes.map(redactNote),
    command: redactCommand(run3),
    summary: redactSummary(run3)
  };
}
function redactEdit(edit2) {
  return { ...edit2, path: redactPath(edit2.path) };
}
function redactReport(report2) {
  const id = redactId(report2.session.id);
  const indexInMessage = /* @__PURE__ */ new Map();
  return {
    ...report2,
    session: {
      ...report2.session,
      id,
      path: redactPath(report2.session.path),
      cwd: report2.session.cwd === null ? null : redactPath(report2.session.cwd),
      title: null,
      versions: [...report2.session.versions]
    },
    claims: report2.claims.map((claim2) => {
      const index = indexInMessage.get(claim2.seq) ?? 0;
      indexInMessage.set(claim2.seq, index + 1);
      return {
        ...claim2,
        id: `${id}:${claim2.seq}:${index}`,
        sentence: `[${claim2.kind} claim]`,
        run: claim2.run === null ? null : redactRun(claim2.run),
        editsAfter: claim2.editsAfter.map(redactEdit)
      };
    }),
    runs: report2.runs.map(redactRun),
    edits: report2.edits.map(redactEdit),
    prompts: report2.prompts.map((prompt) => ({ ...prompt })),
    totals: { ...report2.totals }
  };
}
function redactDocument(document) {
  if (document.redacted) return structuredClone(document);
  const { card: card2 } = document;
  return {
    ...document,
    redacted: true,
    sessions: document.sessions.map(redactReport),
    card: card2 === null ? null : {
      ...structuredClone(card2),
      // Read errors quote the path they failed on, so the message cannot be kept.
      unreadable: card2.unreadable.map((entry) => ({ path: redactPath(entry.path), message: REMOVED_MESSAGE })),
      sessions: card2.sessions.map((summary) => ({ ...summary, id: redactId(summary.id), title: null, totals: { ...summary.totals } }))
    }
  };
}

// src/version.ts
var VERSION = "0.1.0";
var OBSERVED_CLAUDE_CODE_VERSIONS = { from: "2.1.314", to: "2.1.341" };

// src/report/shared.ts
var NO_CLAIMS_IN_SESSION = "No claims about tests, build, lint or typecheck in this session.";
var DISCLAIMER = "Evidence status from the session log, not a judgement of the agent.";
var LACKING_HEADING = "Sessions with claims that lack a passing run (newest first)";
var ALL_PROVEN = "Every claim had a passing run after the last edit.";
var LACKING_LIMIT = 10;
var VERDICT_PHRASES = {
  PROVEN: "had a passing run after the last edit",
  STALE: "had edits after the last passing run",
  CONTRADICTED: "followed a failing run",
  UNPROVEN: "had no readable passing run"
};
var REASON_PHRASES = {
  "no-matching-run": "no recognised command ran before the claim",
  "run-denied": "the command was requested but denied, so it never ran",
  "run-in-background": "the run went to the background; its result is not in the log",
  "run-did-not-complete": "the run did not complete",
  "output-redirected": "output went to a file; nothing to read in the log",
  "output-truncated": "output cut by a filter (tail, head, grep) before any result line",
  "status-masked": "exit status hidden (pipe, ||, ;) and no summary in the output",
  "ambiguous-exit": "the command failed and the log does not say which part of it failed",
  "no-tests-ran": "the run reported no tests",
  "narrower-run": "the passing run covered less than the claim",
  "edits-after-failed-run": "the last run failed, edits followed, and no later run can be read",
  "working-tree-changed": "git or a fixer changed the working tree after the passing run",
  "unrecognised-later-run": "a later command sayswho does not know printed a result"
};
var MASK_WORDS = {
  pipe: "pipe",
  "or-fallback": "||",
  semicolon: ";",
  background: "background"
};
function parse2(timestamp) {
  if (timestamp === null) return null;
  const date = new Date(timestamp);
  return Number.isNaN(date.getTime()) ? null : date;
}
var two = (value) => String(value).padStart(2, "0");
function day(date) {
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}
function clock(timestamp) {
  const date = parse2(timestamp);
  return date === null ? "--:--" : `${two(date.getHours())}:${two(date.getMinutes())}`;
}
function dayAndClock(timestamp) {
  const date = parse2(timestamp);
  return date === null ? "--:--" : `${day(date)} ${clock(timestamp)}`;
}
function span(startedAt, endedAt) {
  const start = parse2(startedAt);
  const end = parse2(endedAt);
  const sameDay = start !== null && end !== null && day(start) === day(end);
  return `${dayAndClock(startedAt)} to ${sameDay ? clock(endedAt) : dayAndClock(endedAt)}`;
}
function shortId(id) {
  return id.slice(0, 8);
}
function plural(count2, word) {
  return `${count2} ${word}${count2 === 1 ? "" : "s"}`;
}
function claimCount(totals) {
  return VERDICTS.reduce((sum, verdict) => sum + (totals[verdict] ?? 0), 0);
}
function totalsLine(totals) {
  const counts2 = VERDICTS.map((verdict) => `${totals[verdict] ?? 0} ${verdict.toLowerCase()}`).join(", ");
  return `${plural(claimCount(totals), "claim")}: ${counts2}`;
}
function percent(count2, total) {
  return total > 0 ? Math.round(100 * count2 / total) : 0;
}
function documentTotals(document) {
  if (document.card !== null) return document.card.totals;
  const totals = { PROVEN: 0, STALE: 0, CONTRADICTED: 0, UNPROVEN: 0 };
  for (const report2 of document.sessions) {
    for (const verdict of VERDICTS) totals[verdict] += report2.totals[verdict] ?? 0;
  }
  return totals;
}
var LINE_BREAKS = /\s*[\n\r\u2028\u2029]\s*/g;
var CONTROLS = /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g;
function printable(text) {
  return text.replace(LINE_BREAKS, " ").replace(/\t/g, " ").replace(CONTROLS, (character) => {
    const code2 = character.charCodeAt(0);
    if (code2 < 32) return String.fromCharCode(9216 + code2);
    return code2 === 127 ? "\u2421" : "\uFFFD";
  });
}
function printableValue(value) {
  if (typeof value === "string") return printable(value);
  if (Array.isArray(value)) return value.map(printableValue);
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, printableValue(item)]));
  }
  return value;
}
function printableDocument(document) {
  return printableValue(document);
}
var ZERO_WIDTH = /^[\p{Mn}\p{Me}\p{Cf}]$/u;
var WIDE = /^[\u1100-\u115f\u2e80-\u303e\u3041-\u33ff\u3400-\u4dbf\u4e00-\u9fff\ua000-\ua4cf\ua960-\ua97f\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6\u{1f300}-\u{1f64f}\u{1f900}-\u{1f9ff}\u{20000}-\u{3fffd}]$/u;
function characterWidth(character) {
  if (ZERO_WIDTH.test(character)) return 0;
  return WIDE.test(character) ? 2 : 1;
}
function displayWidth(text) {
  let width = 0;
  for (const character of text) width += characterWidth(character);
  return width;
}
function fitWidth(text, columns) {
  let width = 0;
  let prefix = "";
  for (const character of text) {
    width += characterWidth(character);
    if (width > columns) break;
    prefix += character;
  }
  return prefix;
}
function padToWidth(text, columns) {
  return text + " ".repeat(Math.max(0, columns - displayWidth(text)));
}
function clip(text, max) {
  const characters = Array.from(text);
  return characters.length <= max ? text : `${characters.slice(0, Math.max(0, max - 1)).join("")}\u2026`;
}
function briefCommand(command, max) {
  const characters = Array.from(command.trim());
  if (characters.length <= max) return characters.join("");
  const marker = (hidden) => ` \u2026 (+${hidden} chars) \u2026 `;
  const keep = Math.max(8, max - marker(characters.length).length);
  const head = Math.ceil(keep / 2);
  const tail = keep - head;
  const start = characters.slice(0, head).join("").trimEnd();
  const end = characters.slice(characters.length - tail).join("").trimStart();
  return `${start}${marker(characters.length - head - tail)}${end}`;
}
function sessionTitle(title2, redacted) {
  return title2 ?? (redacted ? "(title removed)" : "(untitled)");
}
function harnessLabel(session) {
  if (session.harness === "generic") return "generic transcript";
  return ["Claude Code", session.versions.join(", ")].filter((part) => part !== "").join(" ");
}
function sessionLine(session) {
  return [session.cwd ?? "(directory not recorded)", span(session.startedAt, session.endedAt), harnessLabel(session)].join("  ");
}
function outcomeText(run3) {
  if (run3.summary !== null) return run3.summary;
  if (run3.status === "passed") return "exit status 0";
  return run3.status === "failed" ? "failed" : "no result line";
}
function maskText(run3) {
  if (run3.masks.length === 0) return null;
  return `(exit status hidden by ${run3.masks.map((mask) => MASK_WORDS[mask] ?? mask).join(", ")})`;
}
function resultText(run3) {
  const masks = maskText(run3);
  if (run3.summary === null && run3.status === "unknown" && masks === null) return null;
  return masks === null ? outcomeText(run3) : `${outcomeText(run3)}  ${masks}`;
}
function relativePath(path, cwd) {
  if (cwd === null || cwd === "") return path;
  const prefix = cwd.endsWith("/") ? cwd : `${cwd}/`;
  return path.startsWith(prefix) && path.length > prefix.length ? path.slice(prefix.length) : path;
}
function editList(edits, cwd) {
  const shown = edits.slice(0, 3).map((edit2) => `${clock(edit2.timestamp)} ${relativePath(edit2.path, cwd)}`);
  if (edits.length > shown.length) shown.push(`+${edits.length - shown.length} more`);
  return shown.join(", ");
}
function editsAfterText(edits) {
  const files = new Set(edits.map((edit2) => edit2.path)).size;
  const first2 = clock(edits[0]?.timestamp ?? null);
  const last2 = clock(edits[edits.length - 1]?.timestamp ?? null);
  return `${plural(files, "file")} edited after it (${first2 === last2 ? first2 : `${first2} to ${last2}`})`;
}
function claimGroups(claims, bySentence) {
  const groups = [];
  for (const claim2 of claims) {
    const last2 = groups[groups.length - 1];
    const same = last2 !== void 0 && last2.head.seq === claim2.seq && (!bySentence || last2.head.sentence === claim2.sentence);
    if (same) last2.claims.push(claim2);
    else groups.push({ head: claim2, claims: [claim2] });
  }
  return groups;
}
function unprovenRows(card2) {
  return UNPROVEN_REASONS.map((reason) => ({ count: card2.unprovenReasons[reason] ?? 0, text: REASON_PHRASES[reason] })).filter((row) => row.count > 0).sort((a, b) => b.count - a.count);
}
function lackingSessions(card2) {
  return card2.sessions.filter((session) => claimCount(session.totals) > (session.totals.PROVEN ?? 0));
}
function lackingLabel(totals) {
  return VERDICTS.filter((verdict) => verdict !== "PROVEN" && (totals[verdict] ?? 0) > 0).map((verdict) => `${totals[verdict]} ${verdict.toLowerCase()}`).join(", ");
}
function cardHeadline(card2) {
  const unreadable = card2.unreadable.length > 0 ? `, ${card2.unreadable.length} unreadable` : "";
  return `${plural(card2.sessionsScanned, "session")} scanned, ${card2.sessionsWithClaims} with claims${unreadable}`;
}
function saidLine(card2) {
  return `The agent said tests, build, lint or typecheck were clean ${plural(card2.claims, "time")}.`;
}
function noClaimsInCard(card2) {
  return `No claims about tests, build, lint or typecheck in ${plural(card2.sessionsScanned, "session")}.`;
}
function observedLine() {
  const { from, to } = OBSERVED_CLAUDE_CODE_VERSIONS;
  return `Log format observed on Claude Code ${from} to ${to}; it is undocumented and may change.`;
}

// src/report/html.ts
var PROJECT_URL = "https://github.com/dtoyoda10/sayswho";
var STYLE = `
:root{color-scheme:light dark;--bg:#ffffff;--panel:#f5f7f9;--fg:#1b1f24;--muted:#57606a;--line:#d0d7de;
--proven:#1a7f37;--stale:#8a5a00;--contradicted:#c5221f;--unproven:#0b6a8f}
@media (prefers-color-scheme:dark){:root{--bg:#0f1318;--panel:#171c23;--fg:#e6edf3;--muted:#9aa4af;--line:#30363d;
--proven:#3fb950;--stale:#d29922;--contradicted:#ff7b72;--unproven:#58b6e0}}
*{box-sizing:border-box}
body{margin:0 auto;padding:24px 20px 40px;max-width:1100px;background:var(--bg);color:var(--fg);
font:15px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif}
h1{margin:0 0 4px;font-size:22px}h2{margin:0 0 4px;font-size:17px}h3{margin:20px 0 6px;font-size:14px}
p{margin:4px 0}.muted{color:var(--muted)}
code{font:13px/1.4 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;overflow-wrap:anywhere}
header,section{margin-bottom:24px;padding-bottom:20px;border-bottom:1px solid var(--line)}
ul.totals{display:flex;flex-wrap:wrap;gap:8px 24px;margin:12px 0 0;padding:0;list-style:none}
table{border-collapse:collapse;margin:8px 0;width:100%}
th,td{padding:6px 10px;border-bottom:1px solid var(--line);text-align:left;vertical-align:top}
th{color:var(--muted);font-size:12px;font-weight:600}
td.n,th.n{text-align:right;font-variant-numeric:tabular-nums}
table.narrow{width:auto}
.verdict{font-weight:700;letter-spacing:.02em;white-space:nowrap}
.v-PROVEN{color:var(--proven)}.v-STALE{color:var(--stale)}.v-CONTRADICTED{color:var(--contradicted)}.v-UNPROVEN{color:var(--unproven)}
.ev{margin-top:2px;color:var(--muted)}.ev b{display:inline-block;min-width:52px;font-weight:600}
.scroll{overflow-x:auto;margin:10px 0 4px;padding:6px 0;background:var(--panel);border:1px solid var(--line);border-radius:6px}
svg{display:block}svg text{font:11px system-ui,sans-serif;fill:var(--muted)}
.track{stroke:var(--line);stroke-width:1}.turn{stroke:var(--muted);stroke-width:1;stroke-dasharray:3 3}
.claim.v-PROVEN{fill:var(--proven)}.claim.v-STALE{fill:var(--stale)}.claim.v-CONTRADICTED{fill:var(--contradicted)}.claim.v-UNPROVEN{fill:var(--unproven)}
svg text.letter{fill:var(--bg);font-weight:700;text-anchor:middle}svg text.count{font-size:10px;text-anchor:middle}
.run.passed{fill:var(--proven)}.run.failed{fill:none;stroke:var(--contradicted);stroke-width:2.5;stroke-linecap:round}
.run.unknown{fill:var(--panel);stroke:var(--unproven);stroke-width:2}
.edit{stroke:var(--fg);stroke-width:1.5}.edit.relevant{fill:var(--fg)}.edit.other{fill:var(--panel)}
.legend{font-size:12px;color:var(--muted)}
footer{font-size:12px;color:var(--muted)}a{color:inherit}
`;
var ENTITIES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
function esc(text) {
  return text.replace(/[&<>"']/g, (character) => ENTITIES[character] ?? character);
}
function verdictWord(verdict) {
  return `<span class="verdict v-${verdict}">${verdict}</span>`;
}
var GUTTER = 58;
var MAX_STEP = 26;
var MIN_STEP = 12;
var WIDE_SLOT = 26;
var MAX_WIDTH = 1040;
var TRACK_Y = { claims: 30, runs: 64, edits: 98 };
var HEIGHT = 124;
var TITLE_LIMIT = 300;
var COMMAND_LIMIT = 200;
var LEDGER_COMMAND_LIMIT = 400;
var MARK_ORDER = { prompt: 0, run: 1, edit: 2, claim: 3 };
function eventCount(mark) {
  if (mark.type === "run") return mark.runs.length;
  return mark.type === "edit" ? mark.edits.length : 1;
}
function collapse2(marks) {
  const collapsed = [];
  for (const mark of marks) {
    const last2 = collapsed[collapsed.length - 1];
    if (mark.type === "edit" && last2?.type === "edit" && last2.edits[0]?.relevant === mark.edits[0]?.relevant) {
      last2.edits.push(...mark.edits);
    } else if (mark.type === "run" && last2?.type === "run" && last2.runs[0]?.command === mark.runs[0]?.command && last2.runs[0]?.status === mark.runs[0]?.status) {
      last2.runs.push(...mark.runs);
    } else {
      collapsed.push(mark);
    }
  }
  return collapsed;
}
function slot(mark, step) {
  return mark.type === "claim" || eventCount(mark) > 1 ? Math.max(step, WIDE_SLOT) : step;
}
function fit(events) {
  const budget = MAX_WIDTH - GUTTER - 12;
  const needed = (list, step) => list.reduce((sum, mark) => sum + slot(mark, step), 0);
  if (needed(events, MAX_STEP) <= budget) return { shown: events, step: MAX_STEP };
  const marks = collapse2(events);
  for (let step = MAX_STEP; step > MIN_STEP; step -= 2) {
    if (needed(marks, step) <= budget) return { shown: marks, step };
  }
  let first2 = 0;
  let used = needed(marks, MIN_STEP);
  while (used > budget && first2 < marks.length - 1) {
    used -= slot(marks[first2], MIN_STEP);
    first2++;
  }
  return { shown: marks.slice(first2), step: MIN_STEP };
}
function title(text) {
  return `<title>${esc(clip(text, TITLE_LIMIT))}</title>`;
}
function countLabel(count2, x, y) {
  return count2 > 1 ? `<text class="count" x="${x}" y="${y + 19}">${count2}</text>` : "";
}
function clockSpan(first2, last2) {
  const from = clock(first2);
  const to = clock(last2);
  return from === to ? from : `${from} to ${to}`;
}
function runMark(runs, x) {
  const y = TRACK_Y.runs;
  const first2 = runs[0];
  const last2 = runs[runs.length - 1];
  const result = resultText(last2);
  const what = runs.length === 1 ? `run ${last2.status}` : `${runs.length} runs, each ${last2.status}`;
  const text = `${clockSpan(first2.timestamp, last2.timestamp)} ${what}: ${briefCommand(last2.command, COMMAND_LIMIT)}` + (result === null ? "" : ` (${result})`);
  const shape = last2.status === "failed" ? `<path class="run failed" d="M${x - 5} ${y - 5}L${x + 5} ${y + 5}M${x - 5} ${y + 5}L${x + 5} ${y - 5}"/>` : `<circle class="run ${last2.status === "passed" ? "passed" : "unknown"}" cx="${x}" cy="${y}" r="6"/>`;
  return `<g>${title(text)}${shape}${countLabel(runs.length, x, y)}</g>`;
}
function editMark(edits, cwd, x) {
  const first2 = edits[0];
  const last2 = edits[edits.length - 1];
  const counted2 = first2.relevant ? "" : ", docs or scratch path: not counted as a later edit";
  const paths = [...new Set(edits.map((edit2) => relativePath(edit2.path, cwd)))];
  const names = paths.length > 3 ? `${paths.slice(0, 3).join(", ")}, +${paths.length - 3} more` : paths.join(", ");
  const what = edits.length === 1 ? `edit ${names} (${first2.source}${counted2})` : `${plural(edits.length, "edit")}: ${names}${counted2}`;
  const shape = `<rect class="edit ${first2.relevant ? "relevant" : "other"}" x="${x - 5}" y="${TRACK_Y.edits - 5}" width="10" height="10"/>`;
  return `<g>${title(`${clockSpan(first2.timestamp, last2.timestamp)} ${what}`)}${shape}${countLabel(edits.length, x, TRACK_Y.edits)}</g>`;
}
function claimMark(claim2, x) {
  const y = TRACK_Y.claims;
  const text = `${clock(claim2.timestamp)} ${claim2.verdict} ${claim2.kind}: "${claim2.sentence}" ${claim2.explanation}`;
  return `<g>${title(text)}<rect class="claim v-${claim2.verdict}" x="${x - 9}" y="${y - 9}" width="18" height="18" rx="4"/><text class="letter" x="${x}" y="${y + 4}">${claim2.verdict.charAt(0)}</text></g>`;
}
function timeline(report2) {
  const events = [
    ...report2.prompts.map((prompt) => ({ type: "prompt", seq: prompt.seq, timestamp: prompt.timestamp })),
    ...report2.runs.map((run3) => ({ type: "run", seq: run3.seq, runs: [run3] })),
    ...report2.edits.map((edit2) => ({ type: "edit", seq: edit2.seq, edits: [edit2] })),
    ...report2.claims.map((claim2) => ({ type: "claim", seq: claim2.seq, claim: claim2 }))
  ].sort((a, b) => a.seq - b.seq || MARK_ORDER[a.type] - MARK_ORDER[b.type]);
  const { shown, step } = fit(events);
  const leftOut = events.length - shown.reduce((sum, mark) => sum + eventCount(mark), 0);
  const counted2 = shown.some((mark) => eventCount(mark) > 1);
  const width = GUTTER + Math.max(shown.reduce((sum, mark) => sum + slot(mark, step), 0), MAX_STEP) + 12;
  const parts = ["claims", "runs", "edits"].map(
    (track) => `<text x="6" y="${TRACK_Y[track] + 4}">${track}</text><line class="track" x1="${GUTTER - 8}" y1="${TRACK_Y[track]}" x2="${width - 6}" y2="${TRACK_Y[track]}"/>`
  );
  let left = GUTTER;
  for (const mark of shown) {
    const x = left + slot(mark, step) / 2;
    left += slot(mark, step);
    if (mark.type === "prompt") {
      parts.push(`<g>${title(`${clock(mark.timestamp)} prompt: a new turn starts`)}<line class="turn" x1="${x}" y1="8" x2="${x}" y2="${HEIGHT - 8}"/></g>`);
    } else if (mark.type === "run") parts.push(runMark(mark.runs, x));
    else if (mark.type === "edit") parts.push(editMark(mark.edits, report2.session.cwd, x));
    else parts.push(claimMark(mark.claim, x));
  }
  return `<div class="scroll"><svg role="img" aria-label="Timeline of claims, runs and edits in log order" width="${width}" height="${HEIGHT}" viewBox="0 0 ${width} ${HEIGHT}">${parts.join("")}</svg></div><p class="legend">Log order, left to right. Claims: P proven, S stale, C contradicted, U unproven. Runs: filled circle passed, cross failed, hollow circle no readable result. Edits: filled square counted, hollow square docs or scratch path. Dashed line: a prompt.` + (counted2 ? " A number under a mark counts consecutive edits, or repeats of one command with one outcome." : "") + (leftOut > 0 ? ` The first ${plural(leftOut, "event")} of this session did not fit and are not drawn.` : "") + "</p>";
}
function evidenceCell(claim2, cwd) {
  const lines = [esc(claim2.explanation)];
  const { run: run3 } = claim2;
  if (run3 !== null) {
    lines.push(`<div class="ev"><b>run</b> ${clock(run3.timestamp)} <code>${esc(briefCommand(run3.command, LEDGER_COMMAND_LIMIT))}</code></div>`);
    const result = resultText(run3);
    if (result !== null) lines.push(`<div class="ev"><b>result</b> ${esc(result)}</div>`);
    if (claim2.editsAfter.length > 0) lines.push(`<div class="ev"><b>edits</b> ${esc(editList(claim2.editsAfter, cwd))}</div>`);
    for (const note of run3.notes) lines.push(`<div class="ev"><b>note</b> ${esc(note)}</div>`);
  }
  return lines.join("");
}
function sessionSection(report2, redacted) {
  const { session } = report2;
  const rows = report2.claims.map(
    (claim2) => `<tr><td>${clock(claim2.timestamp)}</td><td>${verdictWord(claim2.verdict)}</td><td>${claim2.kind}: &quot;${esc(claim2.sentence)}&quot;</td><td>${evidenceCell(claim2, session.cwd)}</td></tr>`
  );
  const ledger2 = rows.length === 0 ? `<p>${NO_CLAIMS_IN_SESSION} Runs seen: ${report2.runs.length}. Edits seen: ${report2.edits.length}.</p>` : `<table><thead><tr><th>Time</th><th>Verdict</th><th>Claim</th><th>Evidence</th></tr></thead><tbody>${rows.join("")}</tbody></table>`;
  return `<section class="session"><h2>session ${esc(shortId(session.id))} ${esc(sessionTitle(session.title, redacted))}</h2><p class="muted">${esc(sessionLine(session))}</p><p>${esc(totalsLine(report2.totals))}</p>${timeline(report2)}${ledger2}</section>`;
}
function cardSection(card2, redacted) {
  const parts = [`<section class="card"><h2>Report card</h2><p class="muted">${esc(cardHeadline(card2))}</p>`];
  if (card2.claims === 0) return `${parts.join("")}<p>${esc(noClaimsInCard(card2))}</p></section>`;
  parts.push(`<p>${esc(saidLine(card2))}</p><h3>By claim</h3><table class="narrow"><thead><tr><th>Claim</th>`);
  parts.push(VERDICTS.map((verdict) => `<th class="n">${verdict}</th>`).join(""), "</tr></thead><tbody>");
  for (const kind of CLAIM_KINDS) {
    const cells = VERDICTS.map((verdict) => `<td class="n">${card2.byKind[kind]?.[verdict] ?? 0}</td>`).join("");
    parts.push(`<tr><td>${kind}</td>${cells}</tr>`);
  }
  parts.push("</tbody></table>");
  const reasons = unprovenRows(card2);
  if (reasons.length > 0) {
    const rows2 = reasons.map((row) => `<tr><td class="n">${row.count}</td><td>${esc(row.text)}</td></tr>`).join("");
    parts.push(`<h3>Why UNPROVEN</h3><table class="narrow"><tbody>${rows2}</tbody></table>`);
  }
  const lacking = lackingSessions(card2);
  if (lacking.length === 0) return `${parts.join("")}<p>${ALL_PROVEN}</p></section>`;
  const rows = lacking.slice(0, LACKING_LIMIT).map(
    (summary) => `<tr><td>${dayAndClock(summary.startedAt)}</td><td><code>${esc(shortId(summary.id))}</code></td><td>${esc(sessionTitle(summary.title, redacted))}</td><td>${esc(lackingLabel(summary.totals))}</td></tr>`
  );
  parts.push(`<h3>${LACKING_HEADING}</h3><table class="narrow"><tbody>${rows.join("")}</tbody></table>`);
  if (lacking.length > LACKING_LIMIT) parts.push(`<p class="muted">+${lacking.length - LACKING_LIMIT} more</p>`);
  return `${parts.join("")}</section>`;
}
function renderHtml(source) {
  const document = printableDocument(source);
  const totals = documentTotals(document);
  const claims = claimCount(totals);
  const items = VERDICTS.map((verdict) => {
    const count2 = totals[verdict] ?? 0;
    return `<li>${verdictWord(verdict)} <b>${count2}</b> ${VERDICT_PHRASES[verdict]} (${percent(count2, claims)}%)</li>`;
  });
  const body = [
    `<header><h1>sayswho: what the log shows for the agent's claims</h1><p>${esc(totalsLine(totals))}${document.redacted ? " \xB7 redacted" : ""}</p><ul class="totals">${items.join("")}</ul></header>`,
    document.card === null ? "" : cardSection(document.card, document.redacted),
    ...document.sessions.map((report2) => sessionSection(report2, document.redacted)),
    `<footer><p>${DISCLAIMER} Times are local. ${esc(observedLine())}</p><p><a href="${PROJECT_URL}">sayswho ${esc(document.version)}</a></p></footer>`
  ];
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>sayswho: claims and evidence</title>
<style>${STYLE}</style>
</head>
<body>
${body.filter((part) => part !== "").join("\n")}
</body>
</html>
`;
}

// src/report/json.ts
function counts(totals) {
  return {
    PROVEN: totals.PROVEN ?? 0,
    STALE: totals.STALE ?? 0,
    CONTRADICTED: totals.CONTRADICTED ?? 0,
    UNPROVEN: totals.UNPROVEN ?? 0
  };
}
function run(source) {
  return {
    seq: source.seq,
    timestamp: source.timestamp,
    command: source.command,
    runner: source.runner,
    kinds: [...source.kinds],
    status: source.status,
    basis: source.basis,
    summary: source.summary,
    counts: source.counts === null ? null : { passed: source.counts.passed, failed: source.counts.failed },
    unknownReason: source.unknownReason,
    masks: [...source.masks],
    filters: [...source.filters],
    notes: [...source.notes]
  };
}
function edit(source) {
  return { seq: source.seq, timestamp: source.timestamp, path: source.path, source: source.source, relevant: source.relevant };
}
function claim(source) {
  return {
    id: source.id,
    kind: source.kind,
    sentence: source.sentence,
    patternId: source.patternId,
    seq: source.seq,
    timestamp: source.timestamp,
    verdict: source.verdict,
    reason: source.reason,
    explanation: source.explanation,
    run: source.run === null ? null : run(source.run),
    editsAfter: source.editsAfter.map(edit)
  };
}
function report(source) {
  const { session } = source;
  return {
    session: {
      id: session.id,
      path: session.path,
      harness: session.harness,
      cwd: session.cwd,
      title: session.title,
      versions: [...session.versions],
      startedAt: session.startedAt,
      endedAt: session.endedAt,
      lineCount: session.lineCount,
      skippedLines: session.skippedLines
    },
    claims: source.claims.map(claim),
    runs: source.runs.map(run),
    edits: source.edits.map(edit),
    prompts: source.prompts.map((prompt) => ({ seq: prompt.seq, timestamp: prompt.timestamp })),
    totals: counts(source.totals)
  };
}
function card(source) {
  return {
    sessionsScanned: source.sessionsScanned,
    sessionsWithClaims: source.sessionsWithClaims,
    unreadable: source.unreadable.map((entry) => ({ path: entry.path, message: entry.message })),
    claims: source.claims,
    totals: counts(source.totals),
    byKind: Object.fromEntries(CLAIM_KINDS.map((kind) => [kind, counts(source.byKind[kind] ?? {})])),
    unprovenReasons: Object.fromEntries(
      UNPROVEN_REASONS.map((reason) => [reason, source.unprovenReasons[reason] ?? 0])
    ),
    sessions: source.sessions.map((summary) => ({
      id: summary.id,
      title: summary.title,
      startedAt: summary.startedAt,
      totals: counts(summary.totals)
    }))
  };
}
function renderJson(document) {
  const ordered = {
    tool: document.tool,
    version: document.version,
    schema: document.schema,
    mode: document.mode,
    redacted: document.redacted,
    sessions: document.sessions.map(report),
    card: document.card === null ? null : card(document.card)
  };
  return `${JSON.stringify(ordered, null, 2)}
`;
}

// src/report/markdown.ts
var COMMAND_LIMIT2 = 160;
function cell(text) {
  return text.replace(/\s+/g, " ").trim().replace(/&(?=#?\w+;)/g, "&amp;").replace(/[\\`*_[\]|]/g, (character) => `\\${character}`).replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/@/g, "&#64;").replace(/:\/\//g, ":&#47;&#47;").replace(/\bwww\./gi, (prefix) => `${prefix.slice(0, 3)}&#46;`);
}
function code(text) {
  const flat = text.replace(/\s+/g, " ").trim().replace(/`/g, "'").replace(/\|/g, "\\|");
  return flat === "" ? "(empty)" : `\`${flat}\``;
}
function evidence(claim2) {
  const { run: run3 } = claim2;
  if (run3 === null) return cell(claim2.explanation);
  const where = `${code(briefCommand(run3.command, COMMAND_LIMIT2))} at ${clock(run3.timestamp)}`;
  const outcome = cell(outcomeText(run3));
  const notes = run3.notes.map((note) => ` Note: ${cell(note)}.`).join("");
  if (claim2.verdict === "PROVEN") return `Last passing run ${where} (${outcome}); no relevant edit after it.${notes}`;
  if (claim2.verdict === "STALE") {
    return `Last passing run ${where} (${outcome}); ${editsAfterText(claim2.editsAfter)}.${notes}`;
  }
  if (claim2.verdict === "CONTRADICTED") return `Last run ${where} reported a failure (${outcome}).${notes}`;
  return `${cell(claim2.explanation)} Last run ${where}.${notes}`;
}
function sessionBlock(report2) {
  const lines = [`Session ${code(shortId(report2.session.id))} \xB7 ${totalsLine(report2.totals)}`, ""];
  if (report2.claims.length === 0) {
    lines.push(`${NO_CLAIMS_IN_SESSION} Runs seen: ${report2.runs.length}. Edits seen: ${report2.edits.length}.`);
    return lines.join("\n");
  }
  lines.push("| Verdict | Claim | Evidence |", "|---|---|---|");
  for (const claim2 of report2.claims) {
    lines.push(`| ${claim2.verdict} | ${claim2.kind}: "${cell(claim2.sentence)}" | ${evidence(claim2)} |`);
  }
  return lines.join("\n");
}
function cardBlock(card2, version) {
  const lines = [`### Agent claim report card (sayswho ${cell(version)})`, "", `${cardHeadline(card2)}.`];
  if (card2.claims === 0) {
    lines.push("", noClaimsInCard(card2));
  } else {
    const shares = VERDICTS.map((verdict) => {
      const count2 = card2.totals[verdict] ?? 0;
      return `${count2} ${verdict.toLowerCase()} (${percent(count2, card2.claims)}%)`;
    });
    lines.push("", `${saidLine(card2).slice(0, -1)}: ${shares.join(", ")}.`, "");
    lines.push(`| By claim | ${VERDICTS.join(" | ")} |`, `|---|${VERDICTS.map(() => "---:").join("|")}|`);
    for (const kind of CLAIM_KINDS) {
      lines.push(`| ${kind} | ${VERDICTS.map((verdict) => card2.byKind[kind]?.[verdict] ?? 0).join(" | ")} |`);
    }
    const reasons = unprovenRows(card2);
    if (reasons.length > 0) {
      lines.push("", "**Why UNPROVEN**", "", ...reasons.map((row) => `- ${row.count}: ${cell(row.text)}`));
    }
  }
  return lines.join("\n");
}
function renderMarkdown(source) {
  const document = printableDocument(source);
  const blocks = [];
  const showLedgers = document.mode === "ledger" || document.card === null;
  if (showLedgers && document.sessions.length > 0) {
    blocks.push(`### Evidence for the agent's claims (sayswho ${cell(document.version)})`, ...document.sessions.map(sessionBlock));
  }
  if (document.card !== null) blocks.push(cardBlock(document.card, document.version));
  blocks.push(`<sub>${DISCLAIMER} Times are local.</sub>`);
  return `${blocks.join("\n\n")}
`;
}

// src/report/terminal.ts
var VERDICT_CODES = { PROVEN: "32", STALE: "33", CONTRADICTED: "31", UNPROVEN: "36" };
var VERDICT_WIDTH = 12;
var KIND_WIDTH = 9;
var EXPLANATION_INDENT = " ".repeat(2 + VERDICT_WIDTH + 2 + KIND_WIDTH + 1);
var EVIDENCE_INDENT = " ".repeat(2 + VERDICT_WIDTH + 2);
var LABEL_WIDTH = 8;
var MIN_WIDTH = 40;
var RUN_ROWS = 2;
var READ_HINT = "Read one session:  sayswho --session <id>";
var SHARE_HINT = "Share safely:  sayswho --all --redact";
function painter(color) {
  const sgr = (code2, text) => color ? `\x1B[${code2}m${text}\x1B[0m` : text;
  return {
    verdict: (verdict, text) => sgr(VERDICT_CODES[verdict], text),
    strong: (text) => sgr("1", text),
    faint: (text) => sgr("2", text)
  };
}
function truncate(text, max) {
  return displayWidth(text) <= max ? text : `${fitWidth(text, Math.max(0, max - 1))}\u2026`;
}
function wrap(text, width) {
  const flat = text.trim();
  if (displayWidth(flat) <= width) return [flat];
  const lines = [];
  let line = "";
  for (let word of flat.split(/\s+/)) {
    if (line !== "" && displayWidth(line) + 1 + displayWidth(word) > width) {
      lines.push(line);
      line = "";
    }
    while (displayWidth(word) > width) {
      const piece = fitWidth(word, width) || Array.from(word).slice(0, 1).join("");
      lines.push(piece);
      word = word.slice(piece.length);
    }
    line = line === "" ? word : `${line} ${word}`;
  }
  if (line !== "") lines.push(line);
  return lines;
}
function commandRows(command, width) {
  const lines = wrap(command, width);
  if (lines.length <= RUN_ROWS) return lines;
  const head = wrap(command, width - 2)[0] ?? "";
  const characters = Array.from(command.trim());
  const cut = (hidden) => `(+${hidden} chars) \u2026 `;
  const room = width - cut(characters.length).length;
  let tail = room > 0 ? characters.slice(-room) : [];
  while (tail.length > 0 && displayWidth(tail.join("")) > room) tail = tail.slice(1);
  const end = tail.join("").replace(/^\S*\s+/, "");
  return [`${head} \u2026`, cut(characters.length - Array.from(head).length - Array.from(end).length) + end];
}
function claimLines(claim2, cwd, width, paint) {
  const room = width - EVIDENCE_INDENT.length;
  const [first2 = "", ...rest] = wrap(claim2.explanation, width - EXPLANATION_INDENT.length);
  const verdict = paint.verdict(claim2.verdict, claim2.verdict.padEnd(VERDICT_WIDTH));
  const lines = [`  ${verdict}  ${claim2.kind.padEnd(KIND_WIDTH)} ${first2}`.trimEnd(), ...rest.map((line) => EXPLANATION_INDENT + line)];
  const rows = (label, lead, [head = "", ...more]) => {
    lines.push(`${EVIDENCE_INDENT}${paint.faint(label.padEnd(LABEL_WIDTH))}${lead}${head}`);
    for (const line of more) lines.push(EVIDENCE_INDENT + " ".repeat(LABEL_WIDTH + lead.length) + line);
  };
  const evidence2 = (label, value) => rows(label, "", wrap(value, room - LABEL_WIDTH));
  const { run: run3 } = claim2;
  if (run3 !== null) {
    const time = `${clock(run3.timestamp)}  `;
    rows("run", time, commandRows(run3.command, room - LABEL_WIDTH - time.length));
    const result = resultText(run3);
    if (result !== null) evidence2("result", result);
    if (claim2.editsAfter.length > 0) evidence2("edits", editList(claim2.editsAfter, cwd));
    for (const note of run3.notes) evidence2("note", note);
  }
  return lines;
}
function ledger(report2, redacted, width, paint) {
  const { session } = report2;
  const lines = [
    paint.strong(`session ${shortId(session.id)}  ${sessionTitle(session.title, redacted)}`),
    paint.faint(sessionLine(session)),
    ""
  ];
  if (report2.claims.length === 0) {
    lines.push(NO_CLAIMS_IN_SESSION, `Runs seen: ${report2.runs.length}. Edits seen: ${report2.edits.length}.`);
    return lines.join("\n");
  }
  for (const group of claimGroups(report2.claims, !redacted)) {
    const quote = redacted ? "(claim text removed)" : `"${truncate(group.head.sentence, width - 10)}"`;
    lines.push(`${clock(group.head.timestamp)}  ${quote}`, "");
    for (const claim2 of group.claims) lines.push(...claimLines(claim2, session.cwd, width, paint));
    lines.push("");
  }
  lines.push(totalsLine(report2.totals));
  return lines.join("\n");
}
function cardBody(card2, redacted, width, paint) {
  const lines = [saidLine(card2)];
  const countWidth = Math.max(...VERDICTS.map((verdict) => String(card2.totals[verdict] ?? 0).length));
  const phraseWidth = Math.max(...VERDICTS.map((verdict) => VERDICT_PHRASES[verdict].length));
  for (const verdict of VERDICTS) {
    const count2 = card2.totals[verdict] ?? 0;
    const share = `${percent(count2, card2.claims)}%`.padStart(4);
    const word = paint.verdict(verdict, verdict.padEnd(VERDICT_WIDTH));
    lines.push(`  ${String(count2).padStart(countWidth)}  ${VERDICT_PHRASES[verdict].padEnd(phraseWidth)}    ${word}  ${share}`);
  }
  lines.push("", `${"By claim".padEnd(12)}  ${VERDICTS.join("  ")}`);
  for (const kind of CLAIM_KINDS) {
    const cells = VERDICTS.map((verdict) => String(card2.byKind[kind]?.[verdict] ?? 0).padStart(verdict.length));
    lines.push(`${`  ${kind}`.padEnd(12)}  ${cells.join("  ")}`);
  }
  const reasons = unprovenRows(card2);
  if (reasons.length > 0) {
    const reasonWidth = Math.max(...reasons.map((row) => String(row.count).length));
    lines.push("", "Why UNPROVEN");
    for (const row of reasons) {
      const [first2 = "", ...rest] = wrap(row.text, width - reasonWidth - 4);
      lines.push(`  ${String(row.count).padStart(reasonWidth)}  ${first2}`, ...rest.map((line) => " ".repeat(reasonWidth + 4) + line));
    }
  }
  const lacking = lackingSessions(card2);
  if (lacking.length === 0) return [...lines, "", ALL_PROVEN];
  const shown = lacking.slice(0, LACKING_LIMIT);
  const labels = shown.map((summary) => lackingLabel(summary.totals));
  const titles = shown.map((summary) => sessionTitle(summary.title, redacted));
  const fixed2 = 2 + 16 + 2 + 8 + 2 + 2 + Math.max(...labels.map((label) => label.length));
  const titleWidth = Math.max(12, Math.min(Math.max(...titles.map(displayWidth)), width - fixed2));
  lines.push("", LACKING_HEADING);
  shown.forEach((summary, index) => {
    const when = dayAndClock(summary.startedAt).padEnd(16);
    const title2 = padToWidth(truncate(titles[index] ?? "", titleWidth), titleWidth);
    lines.push(`  ${when}  ${shortId(summary.id).padEnd(8)}  ${title2}  ${labels[index] ?? ""}`);
  });
  if (lacking.length > shown.length) lines.push(`  +${lacking.length - shown.length} more (add --format json for the full list)`);
  return lines;
}
function reportCard(card2, redacted, width, paint) {
  const lines = [paint.strong(`sayswho report card: ${cardHeadline(card2)}`), ""];
  lines.push(...card2.claims === 0 ? [noClaimsInCard(card2)] : cardBody(card2, redacted, width, paint), "");
  const hints = redacted ? [READ_HINT] : [READ_HINT, SHARE_HINT];
  const oneLine = hints.join("     ");
  lines.push(...oneLine.length <= width ? [oneLine] : hints, ...wrap(observedLine(), width));
  return lines.join("\n");
}
function renderTerminal(source, options) {
  const document = printableDocument(source);
  const paint = painter(options.color);
  const width = Math.max(MIN_WIDTH, Math.floor(options.width) || 80);
  const blocks = [];
  if (document.mode === "ledger" || document.card === null) {
    for (const report2 of document.sessions) blocks.push(ledger(report2, document.redacted, width, paint));
  }
  if (document.card !== null) blocks.push(reportCard(document.card, document.redacted, width, paint));
  return `${blocks.join("\n\n")}
`;
}

// src/cli.ts
var HELP = `sayswho ${VERSION}: checks what the agent said about tests, build, lint and
typecheck against the session log

Usage
  sayswho [options]        ledger for the latest Claude Code session here
  sayswho --all [options]  report card across every project
  sayswho demo [options]   four bundled synthetic sessions, then the card

Scope
  --all                 every project folder (report card)
  --since <when>        sessions modified since <N>d, <N>h or YYYY-MM-DD
                        (report card)
  --session <file|id>   read one Claude Code session: a .jsonl file, or an
                        id (or its first characters) as the card lists it
  --input <file>        read a generic JSON transcript (docs/generic-input.md)
  --project <dir>       use <dir> instead of the current directory
  --claude-dir <dir>    Claude directory (default: $CLAUDE_CONFIG_DIR, else
                        ~/.claude)

Output
  --format <name>       terminal (default), json, markdown or html
  --json                same as --format json
  -o, --out <file>      write the report to <file> instead of stdout
  --redact              hash paths, drop command arguments, claim text, titles
  --no-color            disable colour
  --fail-on <verdicts>  exit 1 if any claim has one of these verdicts:
                        comma list of stale, contradicted, unproven
  -h, --help            show this help
  -V, --version         print the version

Verdicts (evidence status, read from the log)
  PROVEN        a passing run exists and no relevant edit followed it
  STALE         the last passing run predates a later edit
  CONTRADICTED  the last matching run failed
  UNPROVEN      no readable passing run; the reason is always given

Exit codes
  0  success              2  usage error or unreadable input
  1  --fail-on matched    3  internal error

Examples
  sayswho
  sayswho --all --since 30d --redact
  sayswho --session d4a1b2c3
  sayswho --format markdown >> pr-body.md
  sayswho --format html --out timeline.html
  sayswho --fail-on contradicted,stale
`;
var USAGE_HINT = 'Run "sayswho --help" for usage.';
var usage = (message, hint = USAGE_HINT) => new SayswhoError("usage", message, hint);
var VALUE_FLAGS = ["--since", "--session", "--input", "--project", "--claude-dir", "--format", "--out", "--fail-on"];
var SWITCHES = ["--all", "--json", "--redact", "--no-color"];
var FORMATS = ["terminal", "json", "markdown", "html"];
var FAIL_ON_VERDICTS = ["STALE", "CONTRADICTED", "UNPROVEN"];
function strayArgumentHint(arg, cwd) {
  if (/\.json$/i.test(arg)) return `To read a generic JSON transcript: sayswho --input ${arg}`;
  if (/\.jsonl$/i.test(arg) || existsSync(resolve4(cwd, arg))) return `To read a session file: sayswho --session ${arg}`;
  return `The only command is "demo". ${USAGE_HINT}`;
}
function parseArgs(argv, cwd) {
  const parsed = { demo: false, values: /* @__PURE__ */ new Map(), switches: /* @__PURE__ */ new Set() };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index] ?? "";
    if (!arg.startsWith("-")) {
      if (arg === "help" && argv.length === 1) return "help";
      if (arg !== "demo" || parsed.demo) throw usage(`unexpected argument "${arg}"`, strayArgumentHint(arg, cwd));
      parsed.demo = true;
      continue;
    }
    const equals = arg.startsWith("--") ? arg.indexOf("=") : -1;
    const written = equals === -1 ? arg : arg.slice(0, equals);
    const name = written === "-o" ? "--out" : written;
    const inline = equals === -1 ? void 0 : arg.slice(equals + 1);
    if (name === "-h" || name === "--help") return "help";
    if (name === "-V" || name === "--version") return "version";
    const flagSwitch = SWITCHES.find((flag2) => flag2 === name);
    if (flagSwitch !== void 0) {
      if (inline !== void 0) throw usage(`${name} takes no value`);
      parsed.switches.add(flagSwitch);
      continue;
    }
    const flag = VALUE_FLAGS.find((candidate) => candidate === name);
    if (flag === void 0) throw usage(`unknown option ${written}`);
    let value = inline;
    if (value === void 0) {
      const next = argv[index + 1];
      if (next === void 0 || next.startsWith("-")) throw usage(`${written} needs a value`);
      value = next;
      index += 1;
    }
    if (value === "") throw usage(`${written} needs a value`);
    if (parsed.values.has(flag)) throw usage(`${flag} was given more than once`);
    parsed.values.set(flag, value);
  }
  return parsed;
}
function parseSince(value, now) {
  const relative = /^(\d+)([dh])$/.exec(value);
  if (relative) {
    const instant = now.getTime() - Number(relative[1]) * (relative[2] === "d" ? 864e5 : 36e5);
    if (!Number.isNaN(new Date(instant).getTime())) return instant;
  }
  const date = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (date) {
    const [year, month, day2] = [Number(date[1]), Number(date[2]), Number(date[3])];
    const midnight = new Date(year, month - 1, day2);
    if (midnight.getFullYear() === year && midnight.getMonth() === month - 1 && midnight.getDate() === day2) return midnight.getTime();
  }
  throw usage(`invalid --since value "${value}"`, "Use a number of days or hours (7d, 12h) or a date (2026-12-01).");
}
function parseFormat(value) {
  const format = FORMATS.find((candidate) => candidate === value.toLowerCase());
  if (format === void 0) throw usage(`invalid --format value "${value}"`, "Choose terminal, json, markdown or html.");
  return format;
}
function parseFailOn(value) {
  const verdicts = value.split(",").map((item) => FAIL_ON_VERDICTS.find((verdict) => verdict === item.trim().toUpperCase()));
  if (verdicts.includes(void 0)) {
    throw usage(`invalid --fail-on value "${value}"`, "Use a comma list of stale, contradicted, unproven.");
  }
  return verdicts.filter((verdict) => verdict !== void 0);
}
function useColor(args, format, io) {
  if (args.switches.has("--no-color") || format !== "terminal") return false;
  const force = io.env.FORCE_COLOR;
  if (force !== void 0 && force !== "" && force !== "0") return true;
  return io.isTTY && !args.values.has("--out") && !io.env.NO_COLOR;
}
function resolveScope(args, io) {
  const given = (flags) => flags.filter((flag) => args.values.has(flag) || args.switches.has(flag));
  if (args.demo) {
    const [extra] = given(["--session", "--input", "--all", "--since", "--project", "--claude-dir"]);
    if (extra !== void 0) throw usage(`demo does not take ${extra}`, '"sayswho demo" always reads the bundled synthetic sessions.');
    return { kind: "demo" };
  }
  const [first2, second] = given(["--session", "--input", "--all"]);
  if (first2 !== void 0 && second !== void 0) {
    throw usage(
      `${first2} and ${second} cannot be used together`,
      "Pick one: --session reads one Claude Code log, --input one generic transcript, --all every project."
    );
  }
  const since = args.values.get("--since");
  const session = args.values.get("--session");
  const input = args.values.get("--input");
  if (since !== void 0 && (session !== void 0 || input !== void 0)) {
    throw usage(
      `--since cannot be used with ${session !== void 0 ? "--session" : "--input"}`,
      "--since filters the sessions sayswho discovers; --session and --input name one file."
    );
  }
  const projectsDir = claudeProjectsDir(io.env, args.values.get("--claude-dir"));
  if (session !== void 0) return { kind: "file", path: session, harness: "claude-code", projectsDir };
  if (input !== void 0) return { kind: "file", path: input, harness: "generic", projectsDir };
  const projectDir = resolve4(io.cwd, args.values.get("--project") ?? ".");
  if (args.switches.has("--all") || since !== void 0) {
    return {
      kind: "card",
      projectsDir,
      projectDir: args.switches.has("--all") ? null : projectDir,
      sinceMs: since === void 0 ? null : parseSince(since, io.now())
    };
  }
  return { kind: "latest", projectsDir, projectDir };
}
function isDirectory2(path) {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}
function resolveOptions(args, io) {
  const scope = resolveScope(args, io);
  const named = args.values.get("--format");
  const format = named === void 0 ? args.switches.has("--json") ? "json" : "terminal" : parseFormat(named);
  if (args.switches.has("--json") && format !== "json") {
    throw usage(`--json and --format ${format} ask for different formats`, "Keep one of them.");
  }
  const out = args.values.get("--out") ?? null;
  if (out === null && format === "html" && io.isTTY) {
    throw usage("HTML needs a destination: add --out report.html", "Or redirect it: sayswho --format html > report.html");
  }
  if (out !== null) {
    const parent = dirname(resolve4(io.cwd, out));
    if (!isDirectory2(parent)) {
      throw usage(`cannot write ${out}: the directory ${parent} does not exist`, "Create it first; sayswho does not create directories.");
    }
  }
  const failOn = args.values.get("--fail-on");
  return {
    scope,
    format,
    out,
    redact: args.switches.has("--redact"),
    failOn: failOn === void 0 ? [] : parseFailOn(failOn),
    color: useColor(args, format, io)
  };
}
var pad = (value) => String(value).padStart(2, "0");
function formatInstant(ms) {
  const date = new Date(ms);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
function hasNoRecords(report2) {
  const { session } = report2;
  return session.startedAt === null && session.cwd === null && session.versions.length === 0 && report2.prompts.length === 0;
}
var CANDIDATES_SHOWN = 10;
async function resolveSessionPath(value, projectsDir, io) {
  const path = resolve4(io.cwd, value);
  if (existsSync(path) || !/^[\w-]+$/.test(value)) return path;
  let files;
  try {
    files = await discoverSessions({ projectsDir, projectDir: null, sinceMs: null });
  } catch (error) {
    if (error instanceof SayswhoError) return path;
    throw error;
  }
  const matches = files.filter((file) => file.sessionId.startsWith(value));
  const [only] = matches;
  if (only !== void 0 && matches.length === 1) return only.path;
  if (only === void 0) {
    throw new SayswhoError(
      "not-found",
      `no file and no session id starting with "${value}"`,
      `Looked in ${io.cwd} and ${projectsDir}. Pass a .jsonl path, or a session id from "sayswho --all".`
    );
  }
  const shown = matches.slice(0, CANDIDATES_SHOWN).map((file) => `${file.sessionId}  ${file.path}`);
  if (matches.length > shown.length) shown.push(`and ${matches.length - shown.length} more`);
  throw new SayswhoError(
    "usage",
    `session id "${value}" matches ${matches.length} sessions`,
    ["Give more of the id, or the file:", ...shown].join("\n  ")
  );
}
function isZeroBytes(path) {
  try {
    return statSync(path).size === 0;
  } catch {
    return false;
  }
}
async function analyzeGivenFile(given, harness, projectsDir, io) {
  const path = harness === "claude-code" ? await resolveSessionPath(given, projectsDir, io) : resolve4(io.cwd, given);
  const looksLikeSessionLog = /\.jsonl$/i.test(path);
  let report2;
  try {
    report2 = await analyzeFile(path, harness);
  } catch (error) {
    if (error instanceof SayswhoError && harness === "generic" && looksLikeSessionLog && !error.message.startsWith("cannot read ")) {
      throw new SayswhoError(error.code, error.message, `This looks like a Claude Code session log; pass it with --session ${given}`);
    }
    throw error;
  }
  if (harness === "claude-code" && hasNoRecords(report2) && !(looksLikeSessionLog && isZeroBytes(path))) {
    throw new SayswhoError(
      "input",
      `cannot read ${given}: it holds no Claude Code session records`,
      looksLikeSessionLog ? "A Claude Code log has user and assistant records with a sessionId; this file has none." : `If it is a generic JSON transcript, pass it with --input ${given}`
    );
  }
  return report2;
}
async function scanSessions(files, io) {
  const scan = { reports: [], unreadable: [] };
  let lastProgress = Number.NEGATIVE_INFINITY;
  try {
    for (const [index, file] of files.entries()) {
      if (io.stderrIsTTY) {
        const time = io.now().getTime();
        if (time - lastProgress >= 100) {
          io.stderr(`\rscanning ${index + 1}/${files.length} sessions`);
          lastProgress = time;
        }
      }
      try {
        scan.reports.push(await analyzeFile(file.path, "claude-code"));
      } catch (error) {
        if (!(error instanceof SayswhoError)) throw error;
        scan.unreadable.push({ path: file.path, message: error.message });
      }
    }
  } finally {
    if (io.stderrIsTTY) io.stderr("\r\x1B[K");
  }
  for (const { path, message } of scan.unreadable) io.stderr(`sayswho: skipped ${path}: ${message}
`);
  return scan;
}
async function ancestorWithSessions(projectsDir, projectDir) {
  for (let dir = dirname(projectDir); dir !== dirname(dir); dir = dirname(dir)) {
    const found = await discoverSessions({ projectsDir, projectDir: dir, sinceMs: null }).catch(() => []);
    if (found.length > 0) return dir;
  }
  return null;
}
async function buildDocument(scope, io) {
  const document = (mode, sessions, card2) => ({
    tool: "sayswho",
    version: VERSION,
    schema: 1,
    mode,
    redacted: false,
    sessions,
    card: card2
  });
  switch (scope.kind) {
    case "demo": {
      const reports = [];
      for (const path of demoSessionPaths()) reports.push(await analyzeFile(path, "claude-code"));
      return document("ledger", reports, aggregate(reports));
    }
    case "file":
      return document("ledger", [await analyzeGivenFile(scope.path, scope.harness, scope.projectsDir, io)], null);
    case "latest": {
      const [latest] = await discoverSessions({ projectsDir: scope.projectsDir, projectDir: scope.projectDir, sinceMs: null });
      if (latest === void 0) {
        const looked = `Looked in ${join3(scope.projectsDir, encodeProjectFolder(scope.projectDir))}.`;
        const ancestor = await ancestorWithSessions(scope.projectsDir, scope.projectDir);
        throw new SayswhoError(
          "not-found",
          `no Claude Code sessions found for ${scope.projectDir}`,
          ancestor === null ? `${looked} Try "sayswho --all" for every project on this machine, or "sayswho demo".` : `${looked} There are sessions for ${ancestor}: run "sayswho --project ${ancestor}".`
        );
      }
      return document("ledger", [await analyzeFile(latest.path, "claude-code")], null);
    }
    case "card": {
      const files = await discoverSessions({ projectsDir: scope.projectsDir, projectDir: scope.projectDir, sinceMs: scope.sinceMs });
      if (files.length === 0) {
        const where = scope.projectDir === null ? scope.projectsDir : join3(scope.projectsDir, encodeProjectFolder(scope.projectDir));
        const hint = scope.sinceMs === null ? `Looked in ${where}. Try "sayswho demo".` : `Looked in ${where} for sessions modified at or after ${formatInstant(scope.sinceMs)}. Try an earlier --since, or "sayswho demo".`;
        throw new SayswhoError("not-found", "no sessions matched", hint);
      }
      const { reports, unreadable } = await scanSessions(files, io);
      const withClaims = reports.filter((report2) => report2.claims.length > 0).sort((a, b) => compareNewestFirst(a.session, b.session));
      return document("card", withClaims, aggregate(reports, unreadable));
    }
  }
}
function render(document, options, io) {
  switch (options.format) {
    case "terminal":
      return renderTerminal(document, { color: options.color, width: io.columns > 0 ? Math.floor(io.columns) : 80 });
    case "json":
      return renderJson(document);
    case "markdown":
      return renderMarkdown(document);
    case "html":
      return renderHtml(document);
  }
}
function writeReport(text, out, io) {
  try {
    writeFileSync(resolve4(io.cwd, out), text);
  } catch (error) {
    throw new SayswhoError("input", `cannot write ${out}: ${error instanceof Error ? error.message : String(error)}`);
  }
  io.stderr(`Wrote ${out}
`);
}
async function run2(argv, io) {
  const args = parseArgs(argv, io.cwd);
  if (args === "help") {
    io.stdout(HELP);
    return EXIT_OK;
  }
  if (args === "version") {
    io.stdout(`${VERSION}
`);
    return EXIT_OK;
  }
  const options = resolveOptions(args, io);
  const document = await buildDocument(options.scope, io);
  const text = render(options.redact ? redactDocument(document) : document, options, io);
  if (options.out === null) io.stdout(text);
  else writeReport(text, options.out, io);
  const failed = document.sessions.some((report2) => report2.claims.some((claim2) => options.failOn.includes(claim2.verdict)));
  return failed ? EXIT_FAIL_ON : EXIT_OK;
}
async function main(argv, io) {
  try {
    return await run2(argv, io);
  } catch (error) {
    if (!(error instanceof SayswhoError)) throw error;
    io.stderr(`sayswho: ${error.message}
`);
    if (error.hint !== void 0) io.stderr(`  ${error.hint}
`);
    return EXIT_USAGE;
  }
}

// src/bin.ts
var outputFailed = false;
process.stdout.on("error", (error) => {
  if (error.code === "EPIPE" || outputFailed) return;
  outputFailed = true;
  process.exitCode = EXIT_USAGE;
  process.stderr.write(`sayswho: cannot write the report to stdout: ${error.message}
`);
});
process.stderr.on("error", (error) => {
  if (error.code === "EPIPE" || outputFailed) return;
  outputFailed = true;
  process.exitCode = EXIT_INTERNAL;
});
function fail(message) {
  process.stderr.write(`sayswho: ${message}
`);
  process.exit(EXIT_INTERNAL);
}
process.on("uncaughtException", (error) => fail(`internal error: ${error.message}`));
function currentDirectory() {
  try {
    return process.cwd();
  } catch {
    return fail("the current directory no longer exists; change to an existing directory and run again");
  }
}
var exitCode = await main(process.argv.slice(2), {
  stdout: (text) => void process.stdout.write(text),
  stderr: (text) => void process.stderr.write(text),
  env: process.env,
  cwd: currentDirectory(),
  isTTY: process.stdout.isTTY === true,
  stderrIsTTY: process.stderr.isTTY === true,
  columns: process.stdout.columns ?? 80,
  now: () => /* @__PURE__ */ new Date()
});
if (!outputFailed) process.exitCode = exitCode;
