import type { JudgedClaim, OutputDocument, RenderOptions, ReportCard, SessionReport, Verdict } from '../types.js';
import { CLAIM_KINDS, VERDICTS } from '../types.js';
import {
  ALL_PROVEN,
  LACKING_HEADING,
  LACKING_LIMIT,
  NO_CLAIMS_IN_SESSION,
  VERDICT_PHRASES,
  cardHeadline,
  claimGroups,
  clock,
  dayAndClock,
  displayWidth,
  editList,
  fitWidth,
  lackingLabel,
  lackingSessions,
  noClaimsInCard,
  observedLine,
  padToWidth,
  percent,
  printableDocument,
  resultText,
  saidLine,
  sessionLine,
  sessionTitle,
  shortId,
  totalsLine,
  unprovenRows,
} from './shared.js';

const VERDICT_CODES: Record<Verdict, string> = { PROVEN: '32', STALE: '33', CONTRADICTED: '31', UNPROVEN: '36' };
const VERDICT_WIDTH = 12;
const KIND_WIDTH = 9;
/** Column where a claim's explanation starts. */
const EXPLANATION_INDENT = ' '.repeat(2 + VERDICT_WIDTH + 2 + KIND_WIDTH + 1);
/** Evidence lines hang under the kind column, which leaves room for a command on an 80-column terminal. */
const EVIDENCE_INDENT = ' '.repeat(2 + VERDICT_WIDTH + 2);
const LABEL_WIDTH = 8;
const MIN_WIDTH = 40;
/** A command takes at most this many rows; the middle of a longer one is cut. */
const RUN_ROWS = 2;
const READ_HINT = 'Read one session:  sayswho --session <id>';
const SHARE_HINT = 'Share safely:  sayswho --all --redact';

interface Paint {
  verdict: (verdict: Verdict, text: string) => string;
  strong: (text: string) => string;
  faint: (text: string) => string;
}

function painter(color: boolean): Paint {
  const sgr = (code: string, text: string): string => (color ? `\x1b[${code}m${text}\x1b[0m` : text);
  return {
    verdict: (verdict, text) => sgr(VERDICT_CODES[verdict], text),
    strong: (text) => sgr('1', text),
    faint: (text) => sgr('2', text),
  };
}

function truncate(text: string, max: number): string {
  return displayWidth(text) <= max ? text : `${fitWidth(text, Math.max(0, max - 1))}…`;
}

/** Text that fits is kept exactly as written; longer text is re-flowed at spaces, splitting only words wider than a line. */
function wrap(text: string, width: number): string[] {
  const flat = text.trim();
  if (displayWidth(flat) <= width) return [flat];
  const lines: string[] = [];
  let line = '';
  for (let word of flat.split(/\s+/)) {
    if (line !== '' && displayWidth(line) + 1 + displayWidth(word) > width) {
      lines.push(line);
      line = '';
    }
    while (displayWidth(word) > width) {
      const piece = fitWidth(word, width) || Array.from(word).slice(0, 1).join('');
      lines.push(piece);
      word = word.slice(piece.length);
    }
    line = line === '' ? word : `${line} ${word}`;
  }
  if (line !== '') lines.push(line);
  return lines;
}

/**
 * A command that fits in RUN_ROWS rows is shown whole. A longer one keeps its first row and its end, where
 * the runner usually sits after a heredoc or a chain of setup steps; JSON output has all of it.
 */
function commandRows(command: string, width: number): string[] {
  const lines = wrap(command, width);
  if (lines.length <= RUN_ROWS) return lines;
  const head = wrap(command, width - 2)[0] ?? '';
  const characters = Array.from(command.trim());
  const cut = (hidden: number): string => `(+${hidden} chars) … `;
  const room = width - cut(characters.length).length;
  // At the narrowest widths the cut note fills the row and no tail fits.
  let tail = room > 0 ? characters.slice(-room) : [];
  while (tail.length > 0 && displayWidth(tail.join('')) > room) tail = tail.slice(1);
  const end = tail.join('').replace(/^\S*\s+/, '');
  return [`${head} …`, cut(characters.length - Array.from(head).length - Array.from(end).length) + end];
}

function claimLines(claim: JudgedClaim, cwd: string | null, width: number, paint: Paint): string[] {
  const room = width - EVIDENCE_INDENT.length;
  const [first = '', ...rest] = wrap(claim.explanation, width - EXPLANATION_INDENT.length);
  const verdict = paint.verdict(claim.verdict, claim.verdict.padEnd(VERDICT_WIDTH));
  const lines = [`  ${verdict}  ${claim.kind.padEnd(KIND_WIDTH)} ${first}`.trimEnd(), ...rest.map((line) => EXPLANATION_INDENT + line)];

  const rows = (label: string, lead: string, [head = '', ...more]: string[]): void => {
    lines.push(`${EVIDENCE_INDENT}${paint.faint(label.padEnd(LABEL_WIDTH))}${lead}${head}`);
    for (const line of more) lines.push(EVIDENCE_INDENT + ' '.repeat(LABEL_WIDTH + lead.length) + line);
  };
  const evidence = (label: string, value: string): void => rows(label, '', wrap(value, room - LABEL_WIDTH));

  const { run } = claim;
  if (run !== null) {
    const time = `${clock(run.timestamp)}  `;
    rows('run', time, commandRows(run.command, room - LABEL_WIDTH - time.length));
    const result = resultText(run);
    if (result !== null) evidence('result', result);
    if (claim.editsAfter.length > 0) evidence('edits', editList(claim.editsAfter, cwd));
    for (const note of run.notes) evidence('note', note);
  }
  return lines;
}

function ledger(report: SessionReport, redacted: boolean, width: number, paint: Paint): string {
  const { session } = report;
  const lines = [
    paint.strong(`session ${shortId(session.id)}  ${sessionTitle(session.title, redacted)}`),
    paint.faint(sessionLine(session)),
    '',
  ];
  if (report.claims.length === 0) {
    lines.push(NO_CLAIMS_IN_SESSION, `Runs seen: ${report.runs.length}. Edits seen: ${report.edits.length}.`);
    return lines.join('\n');
  }
  for (const group of claimGroups(report.claims, !redacted)) {
    const quote = redacted ? '(claim text removed)' : `"${truncate(group.head.sentence, width - 10)}"`;
    lines.push(`${clock(group.head.timestamp)}  ${quote}`, '');
    for (const claim of group.claims) lines.push(...claimLines(claim, session.cwd, width, paint));
    lines.push('');
  }
  lines.push(totalsLine(report.totals));
  return lines.join('\n');
}

function cardBody(card: ReportCard, redacted: boolean, width: number, paint: Paint): string[] {
  const lines = [saidLine(card)];
  const countWidth = Math.max(...VERDICTS.map((verdict) => String(card.totals[verdict] ?? 0).length));
  const phraseWidth = Math.max(...VERDICTS.map((verdict) => VERDICT_PHRASES[verdict].length));
  for (const verdict of VERDICTS) {
    const count = card.totals[verdict] ?? 0;
    const share = `${percent(count, card.claims)}%`.padStart(4);
    const word = paint.verdict(verdict, verdict.padEnd(VERDICT_WIDTH));
    lines.push(`  ${String(count).padStart(countWidth)}  ${VERDICT_PHRASES[verdict].padEnd(phraseWidth)}    ${word}  ${share}`);
  }

  lines.push('', `${'By claim'.padEnd(12)}  ${VERDICTS.join('  ')}`);
  for (const kind of CLAIM_KINDS) {
    const cells = VERDICTS.map((verdict) => String(card.byKind[kind]?.[verdict] ?? 0).padStart(verdict.length));
    lines.push(`${`  ${kind}`.padEnd(12)}  ${cells.join('  ')}`);
  }

  const reasons = unprovenRows(card);
  if (reasons.length > 0) {
    const reasonWidth = Math.max(...reasons.map((row) => String(row.count).length));
    lines.push('', 'Why UNPROVEN');
    for (const row of reasons) {
      const [first = '', ...rest] = wrap(row.text, width - reasonWidth - 4);
      lines.push(`  ${String(row.count).padStart(reasonWidth)}  ${first}`, ...rest.map((line) => ' '.repeat(reasonWidth + 4) + line));
    }
  }

  const lacking = lackingSessions(card);
  if (lacking.length === 0) return [...lines, '', ALL_PROVEN];
  const shown = lacking.slice(0, LACKING_LIMIT);
  const labels = shown.map((summary) => lackingLabel(summary.totals));
  const titles = shown.map((summary) => sessionTitle(summary.title, redacted));
  const fixed = 2 + 16 + 2 + 8 + 2 + 2 + Math.max(...labels.map((label) => label.length));
  const titleWidth = Math.max(12, Math.min(Math.max(...titles.map(displayWidth)), width - fixed));
  lines.push('', LACKING_HEADING);
  shown.forEach((summary, index) => {
    const when = dayAndClock(summary.startedAt).padEnd(16);
    const title = padToWidth(truncate(titles[index] ?? '', titleWidth), titleWidth);
    lines.push(`  ${when}  ${shortId(summary.id).padEnd(8)}  ${title}  ${labels[index] ?? ''}`);
  });
  if (lacking.length > shown.length) lines.push(`  +${lacking.length - shown.length} more (add --format json for the full list)`);
  return lines;
}

function reportCard(card: ReportCard, redacted: boolean, width: number, paint: Paint): string {
  const lines = [paint.strong(`sayswho report card: ${cardHeadline(card)}`), ''];
  lines.push(...(card.claims === 0 ? [noClaimsInCard(card)] : cardBody(card, redacted, width, paint)), '');
  // A redacted card is already the shareable form, so the hint that points to --redact is dropped.
  const hints = redacted ? [READ_HINT] : [READ_HINT, SHARE_HINT];
  const oneLine = hints.join('     ');
  lines.push(...(oneLine.length <= width ? [oneLine] : hints), ...wrap(observedLine(), width));
  return lines.join('\n');
}

/** The ledger for each session in ledger mode, then the report card when one is present. Ends with a newline. */
export function renderTerminal(source: OutputDocument, options: RenderOptions): string {
  const document = printableDocument(source);
  const paint = painter(options.color);
  const width = Math.max(MIN_WIDTH, Math.floor(options.width) || 80);
  const blocks: string[] = [];
  if (document.mode === 'ledger' || document.card === null) {
    for (const report of document.sessions) blocks.push(ledger(report, document.redacted, width, paint));
  }
  if (document.card !== null) blocks.push(reportCard(document.card, document.redacted, width, paint));
  return `${blocks.join('\n\n')}\n`;
}
