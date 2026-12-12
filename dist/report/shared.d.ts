import type { EditRef, EvidenceRun, JudgedClaim, OutputDocument, ReportCard, SessionMeta, SessionSummary, Verdict, VerdictCounts } from '../types.js';
export declare const NO_CLAIMS_IN_SESSION = "No claims about tests, build, lint or typecheck in this session.";
export declare const DISCLAIMER = "Evidence status from the session log, not a judgement of the agent.";
export declare const LACKING_HEADING = "Sessions with claims that lack a passing run (newest first)";
export declare const ALL_PROVEN = "Every claim had a passing run after the last edit.";
/** The card lists at most this many sessions; the rest are counted. */
export declare const LACKING_LIMIT = 10;
export declare const VERDICT_PHRASES: Record<Verdict, string>;
/** Local `HH:MM`, or `--:--` when the log has no usable timestamp. */
export declare function clock(timestamp: string | null): string;
/** Local `YYYY-MM-DD HH:MM`, or `--:--`. */
export declare function dayAndClock(timestamp: string | null): string;
/** `2026-12-12 09:14 to 09:25`; the end repeats the date only when it falls on another day. */
export declare function span(startedAt: string | null, endedAt: string | null): string;
export declare function shortId(id: string): string;
export declare function plural(count: number, word: string): string;
export declare function claimCount(totals: VerdictCounts): number;
export declare function totalsLine(totals: VerdictCounts): string;
export declare function percent(count: number, total: number): number;
/** Totals for the page header: the card's when there is one, otherwise the sum over the sessions shown. */
export declare function documentTotals(document: OutputDocument): VerdictCounts;
/**
 * Log text is untrusted and the agent writes most of it. An escape sequence in a command, a path, a sentence
 * or a test's output could move the cursor and redraw a verdict, so no control character reaches a report:
 * line breaks and tabs become a space, C0 controls and DEL their Unicode control picture, C1 and bidi
 * controls U+FFFD.
 */
export declare function printable(text: string): string;
/** The document with every string made printable. The text renderers start here; JSON escapes on its own. */
export declare function printableDocument(document: OutputDocument): OutputDocument;
/** Terminal columns the text takes: East Asian wide and fullwidth characters count two, combining marks none. */
export declare function displayWidth(text: string): number;
/** The longest prefix that fits in `columns`. */
export declare function fitWidth(text: string, columns: number): string;
export declare function padToWidth(text: string, columns: number): string;
export declare function clip(text: string, max: number): string;
/**
 * A command short enough to read in a report. Real commands run to thousands of characters (heredocs, long
 * pipelines), so the middle is cut: the runner usually sits at the start or the end. JSON keeps the whole.
 */
export declare function briefCommand(command: string, max: number): string;
export declare function sessionTitle(title: string | null, redacted: boolean): string;
export declare function harnessLabel(session: SessionMeta): string;
export declare function sessionLine(session: SessionMeta): string;
/** What the run reported: its result line, or the bare exit status when that is all the log has. */
export declare function outcomeText(run: EvidenceRun): string;
export declare function maskText(run: EvidenceRun): string | null;
/** The `result` evidence line; null when the run has neither a result nor a masked status to report. */
export declare function resultText(run: EvidenceRun): string | null;
export declare function relativePath(path: string, cwd: string | null): string;
/** `09:18 src/cart.py, 09:19 src/price.py, 09:21 src/tax.py, +2 more`. */
export declare function editList(edits: EditRef[], cwd: string | null): string;
/** `3 files edited after it (09:18 to 09:21)`. */
export declare function editsAfterText(edits: EditRef[]): string;
export interface ClaimGroup {
    head: JudgedClaim;
    claims: JudgedClaim[];
}
/**
 * Consecutive claims of one closing message that quote the same sentence. With `bySentence` off (redacted
 * documents, where the sentence is a placeholder) a message is one group.
 */
export declare function claimGroups(claims: JudgedClaim[], bySentence: boolean): ClaimGroup[];
/** UNPROVEN reasons that occurred, most frequent first; ties keep the declared order. */
export declare function unprovenRows(card: ReportCard): {
    count: number;
    text: string;
}[];
export declare function lackingSessions(card: ReportCard): SessionSummary[];
/** `1 stale, 1 unproven`. */
export declare function lackingLabel(totals: VerdictCounts): string;
export declare function cardHeadline(card: ReportCard): string;
export declare function saidLine(card: ReportCard): string;
export declare function noClaimsInCard(card: ReportCard): string;
export declare function observedLine(): string;
