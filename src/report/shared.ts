import type {
  EditRef,
  EvidenceRun,
  JudgedClaim,
  MaskReason,
  OutputDocument,
  ReportCard,
  SessionMeta,
  SessionSummary,
  UnprovenReason,
  Verdict,
  VerdictCounts,
} from '../types.js';
import { UNPROVEN_REASONS, VERDICTS } from '../types.js';
import { OBSERVED_CLAUDE_CODE_VERSIONS } from '../version.js';

export const NO_CLAIMS_IN_SESSION = 'No claims about tests, build, lint or typecheck in this session.';
export const DISCLAIMER = 'Evidence status from the session log, not a judgement of the agent.';
export const LACKING_HEADING = 'Sessions with claims that lack a passing run (newest first)';
export const ALL_PROVEN = 'Every claim had a passing run after the last edit.';
/** The card lists at most this many sessions; the rest are counted. */
export const LACKING_LIMIT = 10;

export const VERDICT_PHRASES: Record<Verdict, string> = {
  PROVEN: 'had a passing run after the last edit',
  STALE: 'had edits after the last passing run',
  CONTRADICTED: 'followed a failing run',
  UNPROVEN: 'had no readable passing run',
};

const REASON_PHRASES: Record<UnprovenReason, string> = {
  'no-matching-run': 'no recognised command ran before the claim',
  'run-denied': 'the command was requested but denied, so it never ran',
  'run-in-background': 'the run went to the background; its result is not in the log',
  'run-did-not-complete': 'the run did not complete',
  'output-redirected': 'output went to a file; nothing to read in the log',
  'output-truncated': 'output cut by a filter (tail, head, grep) before any result line',
  'status-masked': 'exit status hidden (pipe, ||, ;) and no summary in the output',
  'ambiguous-exit': 'the command failed and the log does not say which part of it failed',
  'no-tests-ran': 'the run reported no tests',
  'narrower-run': 'the passing run covered less than the claim',
  'edits-after-failed-run': 'the last run failed, edits followed, and no later run can be read',
  'working-tree-changed': 'git or a fixer changed the working tree after the passing run',
  'unrecognised-later-run': 'a later command sayswho does not know printed a result',
};

const MASK_WORDS: Record<MaskReason, string> = {
  pipe: 'pipe',
  'or-fallback': '||',
  semicolon: ';',
  background: 'background',
};

function parse(timestamp: string | null): Date | null {
  if (timestamp === null) return null;
  const date = new Date(timestamp);
  return Number.isNaN(date.getTime()) ? null : date;
}

const two = (value: number): string => String(value).padStart(2, '0');

function day(date: Date): string {
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

/** Local `HH:MM`, or `--:--` when the log has no usable timestamp. */
export function clock(timestamp: string | null): string {
  const date = parse(timestamp);
  return date === null ? '--:--' : `${two(date.getHours())}:${two(date.getMinutes())}`;
}

/** Local `YYYY-MM-DD HH:MM`, or `--:--`. */
export function dayAndClock(timestamp: string | null): string {
  const date = parse(timestamp);
  return date === null ? '--:--' : `${day(date)} ${clock(timestamp)}`;
}

/** `2026-12-12 09:14 to 09:25`; the end repeats the date only when it falls on another day. */
export function span(startedAt: string | null, endedAt: string | null): string {
  const start = parse(startedAt);
  const end = parse(endedAt);
  const sameDay = start !== null && end !== null && day(start) === day(end);
  return `${dayAndClock(startedAt)} to ${sameDay ? clock(endedAt) : dayAndClock(endedAt)}`;
}

export function shortId(id: string): string {
  return id.slice(0, 8);
}

export function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? '' : 's'}`;
}

export function claimCount(totals: VerdictCounts): number {
  return VERDICTS.reduce((sum, verdict) => sum + (totals[verdict] ?? 0), 0);
}

export function totalsLine(totals: VerdictCounts): string {
  const counts = VERDICTS.map((verdict) => `${totals[verdict] ?? 0} ${verdict.toLowerCase()}`).join(', ');
  return `${plural(claimCount(totals), 'claim')}: ${counts}`;
}

export function percent(count: number, total: number): number {
  return total > 0 ? Math.round((100 * count) / total) : 0;
}

/** Totals for the page header: the card's when there is one, otherwise the sum over the sessions shown. */
export function documentTotals(document: OutputDocument): VerdictCounts {
  if (document.card !== null) return document.card.totals;
  const totals: VerdictCounts = { PROVEN: 0, STALE: 0, CONTRADICTED: 0, UNPROVEN: 0 };
  for (const report of document.sessions) {
    for (const verdict of VERDICTS) totals[verdict] += report.totals[verdict] ?? 0;
  }
  return totals;
}

const LINE_BREAKS = /\s*[\n\r\u2028\u2029]\s*/g;
// eslint-disable-next-line no-control-regex
const CONTROLS = /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g;

/**
 * Log text is untrusted and the agent writes most of it. An escape sequence in a command, a path, a sentence
 * or a test's output could move the cursor and redraw a verdict, so no control character reaches a report:
 * line breaks and tabs become a space, C0 controls and DEL their Unicode control picture, C1 and bidi
 * controls U+FFFD.
 */
export function printable(text: string): string {
  return text
    .replace(LINE_BREAKS, ' ')
    .replace(/\t/g, ' ')
    .replace(CONTROLS, (character) => {
      const code = character.charCodeAt(0);
      if (code < 0x20) return String.fromCharCode(0x2400 + code);
      return code === 0x7f ? '\u2421' : '\ufffd';
    });
}

function printableValue(value: unknown): unknown {
  if (typeof value === 'string') return printable(value);
  if (Array.isArray(value)) return value.map(printableValue);
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, printableValue(item)]));
  }
  return value;
}

/** The document with every string made printable. The text renderers start here; JSON escapes on its own. */
export function printableDocument(document: OutputDocument): OutputDocument {
  return printableValue(document) as OutputDocument;
}

const ZERO_WIDTH = /^[\p{Mn}\p{Me}\p{Cf}]$/u;
const WIDE =
  /^[\u1100-\u115f\u2e80-\u303e\u3041-\u33ff\u3400-\u4dbf\u4e00-\u9fff\ua000-\ua4cf\ua960-\ua97f\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6\u{1f300}-\u{1f64f}\u{1f900}-\u{1f9ff}\u{20000}-\u{3fffd}]$/u;

function characterWidth(character: string): number {
  if (ZERO_WIDTH.test(character)) return 0;
  return WIDE.test(character) ? 2 : 1;
}

/** Terminal columns the text takes: East Asian wide and fullwidth characters count two, combining marks none. */
export function displayWidth(text: string): number {
  let width = 0;
  for (const character of text) width += characterWidth(character);
  return width;
}

/** The longest prefix that fits in `columns`. */
export function fitWidth(text: string, columns: number): string {
  let width = 0;
  let prefix = '';
  for (const character of text) {
    width += characterWidth(character);
    if (width > columns) break;
    prefix += character;
  }
  return prefix;
}

export function padToWidth(text: string, columns: number): string {
  return text + ' '.repeat(Math.max(0, columns - displayWidth(text)));
}

export function clip(text: string, max: number): string {
  const characters = Array.from(text);
  return characters.length <= max ? text : `${characters.slice(0, Math.max(0, max - 1)).join('')}…`;
}

/**
 * A command short enough to read in a report. Real commands run to thousands of characters (heredocs, long
 * pipelines), so the middle is cut: the runner usually sits at the start or the end. JSON keeps the whole.
 */
export function briefCommand(command: string, max: number): string {
  const characters = Array.from(command.trim());
  if (characters.length <= max) return characters.join('');
  const marker = (hidden: number): string => ` … (+${hidden} chars) … `;
  const keep = Math.max(8, max - marker(characters.length).length);
  const head = Math.ceil(keep / 2);
  const tail = keep - head;
  const start = characters.slice(0, head).join('').trimEnd();
  const end = characters.slice(characters.length - tail).join('').trimStart();
  return `${start}${marker(characters.length - head - tail)}${end}`;
}

export function sessionTitle(title: string | null, redacted: boolean): string {
  return title ?? (redacted ? '(title removed)' : '(untitled)');
}

export function harnessLabel(session: SessionMeta): string {
  if (session.harness === 'generic') return 'generic transcript';
  return ['Claude Code', session.versions.join(', ')].filter((part) => part !== '').join(' ');
}

export function sessionLine(session: SessionMeta): string {
  return [session.cwd ?? '(directory not recorded)', span(session.startedAt, session.endedAt), harnessLabel(session)].join('  ');
}

/** What the run reported: its result line, or the bare exit status when that is all the log has. */
export function outcomeText(run: EvidenceRun): string {
  if (run.summary !== null) return run.summary;
  if (run.status === 'passed') return 'exit status 0';
  return run.status === 'failed' ? 'failed' : 'no result line';
}

export function maskText(run: EvidenceRun): string | null {
  if (run.masks.length === 0) return null;
  return `(exit status hidden by ${run.masks.map((mask) => MASK_WORDS[mask] ?? mask).join(', ')})`;
}

/** The `result` evidence line; null when the run has neither a result nor a masked status to report. */
export function resultText(run: EvidenceRun): string | null {
  const masks = maskText(run);
  if (run.summary === null && run.status === 'unknown' && masks === null) return null;
  return masks === null ? outcomeText(run) : `${outcomeText(run)}  ${masks}`;
}

export function relativePath(path: string, cwd: string | null): string {
  if (cwd === null || cwd === '') return path;
  const prefix = cwd.endsWith('/') ? cwd : `${cwd}/`;
  return path.startsWith(prefix) && path.length > prefix.length ? path.slice(prefix.length) : path;
}

/** `09:18 src/cart.py, 09:19 src/price.py, 09:21 src/tax.py, +2 more`. */
export function editList(edits: EditRef[], cwd: string | null): string {
  const shown = edits.slice(0, 3).map((edit) => `${clock(edit.timestamp)} ${relativePath(edit.path, cwd)}`);
  if (edits.length > shown.length) shown.push(`+${edits.length - shown.length} more`);
  return shown.join(', ');
}

/** `3 files edited after it (09:18 to 09:21)`. */
export function editsAfterText(edits: EditRef[]): string {
  const files = new Set(edits.map((edit) => edit.path)).size;
  const first = clock(edits[0]?.timestamp ?? null);
  const last = clock(edits[edits.length - 1]?.timestamp ?? null);
  return `${plural(files, 'file')} edited after it (${first === last ? first : `${first} to ${last}`})`;
}

export interface ClaimGroup {
  head: JudgedClaim;
  claims: JudgedClaim[];
}

/**
 * Consecutive claims of one closing message that quote the same sentence. With `bySentence` off (redacted
 * documents, where the sentence is a placeholder) a message is one group.
 */
export function claimGroups(claims: JudgedClaim[], bySentence: boolean): ClaimGroup[] {
  const groups: ClaimGroup[] = [];
  for (const claim of claims) {
    const last = groups[groups.length - 1];
    const same = last !== undefined && last.head.seq === claim.seq && (!bySentence || last.head.sentence === claim.sentence);
    if (same) last.claims.push(claim);
    else groups.push({ head: claim, claims: [claim] });
  }
  return groups;
}

/** UNPROVEN reasons that occurred, most frequent first; ties keep the declared order. */
export function unprovenRows(card: ReportCard): { count: number; text: string }[] {
  return UNPROVEN_REASONS.map((reason) => ({ count: card.unprovenReasons[reason] ?? 0, text: REASON_PHRASES[reason] }))
    .filter((row) => row.count > 0)
    .sort((a, b) => b.count - a.count);
}

export function lackingSessions(card: ReportCard): SessionSummary[] {
  return card.sessions.filter((session) => claimCount(session.totals) > (session.totals.PROVEN ?? 0));
}

/** `1 stale, 1 unproven`. */
export function lackingLabel(totals: VerdictCounts): string {
  return VERDICTS.filter((verdict) => verdict !== 'PROVEN' && (totals[verdict] ?? 0) > 0)
    .map((verdict) => `${totals[verdict]} ${verdict.toLowerCase()}`)
    .join(', ');
}

export function cardHeadline(card: ReportCard): string {
  const unreadable = card.unreadable.length > 0 ? `, ${card.unreadable.length} unreadable` : '';
  return `${plural(card.sessionsScanned, 'session')} scanned, ${card.sessionsWithClaims} with claims${unreadable}`;
}

export function saidLine(card: ReportCard): string {
  return `The agent said tests, build, lint or typecheck were clean ${plural(card.claims, 'time')}.`;
}

export function noClaimsInCard(card: ReportCard): string {
  return `No claims about tests, build, lint or typecheck in ${plural(card.sessionsScanned, 'session')}.`;
}

export function observedLine(): string {
  const { from, to } = OBSERVED_CLAUDE_CODE_VERSIONS;
  return `Log format observed on Claude Code ${from} to ${to}; it is undocumented and may change.`;
}
