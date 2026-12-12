/**
 * Shared contracts. Every module talks to the others only through these types.
 * Ordering rule used everywhere: `seq` (the zero-based line number of the source record) is the only ordering
 * key. Timestamps are for display; in real logs they go backwards in about 9% of consecutive records.
 */

// ---------------------------------------------------------------------------------------------- vocabulary

export const CLAIM_KINDS = ['tests', 'build', 'lint', 'typecheck'] as const;
export type ClaimKind = (typeof CLAIM_KINDS)[number];

export const VERDICTS = ['PROVEN', 'STALE', 'CONTRADICTED', 'UNPROVEN'] as const;
export type Verdict = (typeof VERDICTS)[number];

/** Why a verdict was given. Exactly one code per claim; the first three map 1:1 to their verdict. */
export type ReasonCode =
  | 'passing-run-after-last-edit' // PROVEN
  | 'edits-after-passing-run' // STALE
  | 'last-run-failed' // CONTRADICTED
  | UnprovenReason;

export const UNPROVEN_REASONS = [
  'no-matching-run',
  'run-denied',
  'run-in-background',
  'run-did-not-complete',
  'output-redirected',
  'output-truncated',
  'status-masked',
  'ambiguous-exit',
  'no-tests-ran',
  'narrower-run',
  'edits-after-failed-run',
  'working-tree-changed',
  'unrecognised-later-run',
] as const;
export type UnprovenReason = (typeof UNPROVEN_REASONS)[number];

export const RUNNER_IDS = [
  'vitest',
  'jest',
  'node-test',
  'pytest',
  'unittest',
  'go-test',
  'cargo-test',
  'bun-test',
  'tsc',
  'mypy',
  'pyright',
  'eslint',
  'ruff',
  'biome',
  'go-lint',
  'cargo-build',
  'go-build',
  'vite-build',
  'script',
  'make',
] as const;
export type RunnerId = (typeof RUNNER_IDS)[number];

// ------------------------------------------------------------------------------------------------- session

export type Harness = 'claude-code' | 'generic';

export interface SessionMeta {
  /** The `sessionId` recorded in a Claude Code log (the file stem when none is recorded); `session.id` for generic input. */
  id: string;
  /** Absolute path of the file that was read. */
  path: string;
  harness: Harness;
  /** `cwd` of the first record that has one. */
  cwd: string | null;
  /** Last `ai-title` record, if any. */
  title: string | null;
  /** Distinct harness versions, in order of first appearance. */
  versions: string[];
  /** Timestamp of the first and last conversation record (ISO 8601, UTC). */
  startedAt: string | null;
  endedAt: string | null;
  lineCount: number;
  /** Lines that were not valid JSON and were skipped. */
  skippedLines: number;
}

interface EventBase {
  /** Line number of the record that completed the event: the tool_result for runs and edits. */
  seq: number;
  timestamp: string | null;
}

/** A prompt typed by the human. Marks a turn boundary; its text is never retained. */
export interface PromptEvent extends EventBase {
  kind: 'prompt';
}

/**
 * A closing assistant message (stop_reason `end_turn`), reassembled from its one-block records.
 * `seq` is the line of its FIRST record: evidence must precede it. Narration inside tool-calling messages,
 * thinking blocks and synthetic harness messages are never emitted.
 */
export interface MessageEvent extends EventBase {
  kind: 'message';
  messageId: string;
  /** Text blocks joined with "\n\n". */
  text: string;
}

/** A shell command that actually executed (or was started in the background). */
export interface RunEvent extends EventBase {
  kind: 'run';
  toolUseId: string;
  command: string;
  /** `cwd` of the tool_use record; relative paths in the command resolve against it. */
  cwd: string | null;
  /** Flattened tool_result content, including a leading "Exit code N" line. Empty when the reader dropped it. */
  output: string;
  /** tool_result `is_error`. */
  isError: boolean;
  /** N from a leading "Exit code N" line when `isError`; otherwise null. Null does NOT mean zero. */
  exitCode: number | null;
  /** Launched with run_in_background, or moved to the background after a timeout: the outcome is not here. */
  background: boolean;
  /** The harness replaced the output with a `<persisted-output>` preview. */
  persisted: boolean;
  /** False when the transcript records no exit status for the command (generic input with `exitCode: null`). */
  exitStatusRecorded: boolean;
  /** A non-zero status the harness judged benign (`returnCodeInterpretation`). */
  benignNonZero: boolean;
  /** `toolUseResult.hiddenRunFailure` (Claude Code >= 2.1.334, undocumented). Supporting note only. */
  harnessFailureFlag: string | null;
}

export type EditSource = 'tool' | 'shell' | 'external';

/** A file change that succeeded. Failed and denied edits are never emitted. */
export interface EditEvent extends EventBase {
  kind: 'edit';
  /** Absolute when the source gave an absolute path or a cwd was known; otherwise as recorded. */
  path: string;
  /** tool: Edit/Write/MultiEdit/NotebookEdit. shell: reported by the harness for a Bash call. external: changed on disk by something else. */
  source: EditSource;
}

/** A tool call that was denied or rejected and therefore never ran. Evidence of nothing. */
export interface DeniedEvent extends EventBase {
  kind: 'denied';
  toolName: string;
  /** The Bash command, when the denied tool was Bash. */
  command: string | null;
}

export type SessionEvent = PromptEvent | MessageEvent | RunEvent | EditEvent | DeniedEvent;

export interface Session {
  meta: SessionMeta;
  /** Sorted by `seq` ascending; ties keep emission order (run before the edits it caused). */
  events: SessionEvent[];
}

export interface ReadOptions {
  /** Return false to drop a command's output (stored as ""). Lets the pipeline keep memory flat. Default: keep. */
  keepOutput?: (command: string) => boolean;
}

export interface SessionFile {
  path: string;
  sessionId: string;
  /** Name of the folder under `projects/`. */
  projectFolder: string;
  mtimeMs: number;
  sizeBytes: number;
}

export interface DiscoverQuery {
  /** `<claude dir>/projects`. */
  projectsDir: string;
  /** Absolute project directory, or null for every project. */
  projectDir: string | null;
  /** Keep files modified at or after this epoch-ms instant; null keeps all. */
  sinceMs: number | null;
}

// -------------------------------------------------------------------------------------------------- claims

export interface ClaimMatch {
  kind: ClaimKind;
  /** The sentence, trimmed, whitespace collapsed to single spaces. */
  sentence: string;
  /** Offset of the sentence in the message text. */
  start: number;
  end: number;
  /** Id of the pattern that matched, e.g. `tests.all-pass`. */
  patternId: string;
}

// ------------------------------------------------------------------------------------------------ evidence

export interface RunnerSpec {
  id: RunnerId;
  /** Display name, e.g. "node --test". */
  label: string;
  /** Claim kinds a run of this tool can support. Empty for wrappers whose kinds depend on the script name. */
  kinds: readonly ClaimKind[];
  /** True when the output parser is tested against output captured from the real tool. */
  verified: boolean;
}

export type MaskReason =
  | 'pipe' // `runner | anything` without pipefail
  | 'or-fallback' // `runner || anything`
  | 'semicolon' // `runner ; anything` (the status is the last command's)
  | 'background'; // `runner &`

export type OutputFilter = 'tail' | 'head' | 'grep' | 'other';

export interface RunnerInvocation {
  runner: RunnerId;
  /** Kinds this invocation is evidence for. For `script`/`make`, derived from the script or target name. */
  kinds: ClaimKind[];
  /** True when kinds could not be derived from the name (`npm run check`): they come from the output instead. */
  kindsFromOutput: boolean;
  /** The shell segment as written, trimmed. */
  segment: string;
  /** Reasons the shell's exit status is not this runner's. Empty means unmasked. */
  masks: MaskReason[];
  /** Programs the output was piped through, in order. */
  filters: OutputFilter[];
  /** stdout was sent to a file or /dev/null, so there is nothing to parse. */
  outputRedirected: boolean;
}

export interface CommandAnalysis {
  invocations: RunnerInvocation[];
  /** Paths the command text changes (`sed -i`, `>`, `tee`, `mv`, `rm`, `git checkout`, formatters with a fix flag), as written; `.` when it names no file. */
  writes: string[];
}

export type RunStatus = 'passed' | 'failed' | 'unknown';

/** What a status rests on. `summary`: a recognised result line. `exit-code`: an unmasked shell status. */
export type StatusBasis = 'summary' | 'failure-marker' | 'exit-code' | 'none';

export interface RunCounts {
  passed: number | null;
  failed: number | null;
}

export interface RunAssessment {
  runner: RunnerId;
  kinds: ClaimKind[];
  status: RunStatus;
  basis: StatusBasis;
  /** The recognised result line, verbatim and single-line (e.g. "Tests  12 passed (12)"); null without one. */
  summary: string | null;
  counts: RunCounts | null;
  /** Set exactly when `status` is `unknown`. */
  unknownReason: UnprovenReason | null;
  masks: MaskReason[];
  filters: OutputFilter[];
  /** Supporting notes, e.g. the harness flag. Never change the status. */
  notes: string[];
}

// ------------------------------------------------------------------------------------------------- verdict

/** One runner invocation as shown in reports. */
export interface EvidenceRun extends RunAssessment {
  seq: number;
  timestamp: string | null;
  /** Full command line; a redacted form after `--redact`. */
  command: string;
}

export interface EditRef {
  seq: number;
  timestamp: string | null;
  path: string;
  source: EditSource;
  /** False for docs-only and scratch paths, which never make a claim stale. */
  relevant: boolean;
}

export interface JudgedClaim {
  /** `<session id>:<message seq>:<index within message>`. */
  id: string;
  kind: ClaimKind;
  sentence: string;
  patternId: string;
  seq: number;
  timestamp: string | null;
  verdict: Verdict;
  reason: ReasonCode;
  /** One sentence of evidence status, e.g. "No test command ran in this session." Never an accusation. */
  explanation: string;
  /** The run the verdict rests on; null when no matching run exists. */
  run: EvidenceRun | null;
  /** Relevant edits after `run` and before the claim (all relevant edits before the claim when `run` is null). */
  editsAfter: EditRef[];
}

export type VerdictCounts = Record<Verdict, number>;

export interface SessionReport {
  session: SessionMeta;
  claims: JudgedClaim[];
  /** Every runner invocation in the session, in order (the timeline's run track). */
  runs: EvidenceRun[];
  /** Every edit in the session, in order (the timeline's edit track). */
  edits: EditRef[];
  /** Human prompts, in order (turn boundaries on the timeline). */
  prompts: { seq: number; timestamp: string | null }[];
  totals: VerdictCounts;
}

export interface SessionSummary {
  id: string;
  title: string | null;
  startedAt: string | null;
  totals: VerdictCounts;
}

export interface ReportCard {
  sessionsScanned: number;
  sessionsWithClaims: number;
  /** Sessions that could not be read: path and the error message. */
  unreadable: { path: string; message: string }[];
  claims: number;
  totals: VerdictCounts;
  byKind: Record<ClaimKind, VerdictCounts>;
  unprovenReasons: Record<UnprovenReason, number>;
  /** Sessions with at least one claim, newest first. */
  sessions: SessionSummary[];
}

// -------------------------------------------------------------------------------------------------- output

export type OutputFormat = 'terminal' | 'json' | 'markdown' | 'html';

/**
 * What every renderer receives. `ledger`: `sessions` holds the sessions to print in full (one, or several for
 * `demo`) and `card` is null unless there are several. `card`: `card` is set and `sessions` holds the reports
 * of sessions that have at least one claim.
 */
export interface OutputDocument {
  tool: 'sayswho';
  version: string;
  schema: 1;
  mode: 'ledger' | 'card';
  redacted: boolean;
  sessions: SessionReport[];
  card: ReportCard | null;
}

export interface RenderOptions {
  color: boolean;
  /** Terminal width in columns; renderers wrap or truncate to it. */
  width: number;
}

// ----------------------------------------------------------------------------------------------------- cli

/** Environment variables, typed structurally so the published declarations need no `@types/node`. */
export type Environment = Readonly<Record<string, string | undefined>>;

export interface CliIo {
  stdout: (text: string) => void;
  stderr: (text: string) => void;
  env: Environment;
  cwd: string;
  /** stdout is a terminal. */
  isTTY: boolean;
  /** stderr is a terminal (progress is shown only then). */
  stderrIsTTY: boolean;
  columns: number;
  now: () => Date;
}

export const EXIT_OK = 0;
/** `--fail-on` matched at least one claim. */
export const EXIT_FAIL_ON = 1;
/** Bad usage or unreadable input. */
export const EXIT_USAGE = 2;
/** A bug in sayswho. */
export const EXIT_INTERNAL = 3;
