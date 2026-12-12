import type { JudgedClaim, OutputDocument, ReportCard, SessionReport } from '../types.js';
import { CLAIM_KINDS, VERDICTS } from '../types.js';
import {
  DISCLAIMER,
  NO_CLAIMS_IN_SESSION,
  briefCommand,
  cardHeadline,
  clock,
  editsAfterText,
  noClaimsInCard,
  outcomeText,
  percent,
  printableDocument,
  saidLine,
  shortId,
  totalsLine,
  unprovenRows,
} from './shared.js';

/** A table cell stays readable in a pull request description up to about two lines of command. */
const COMMAND_LIMIT = 160;

/**
 * Log text placed in a table cell: one line, with nothing left that Markdown or HTML would interpret. On
 * GitHub that includes `@name`, which would notify a user, and bare URLs, which would become links.
 */
function cell(text: string): string {
  return text
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/&(?=#?\w+;)/g, '&amp;')
    .replace(/[\\`*_[\]|]/g, (character) => `\\${character}`)
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/@/g, '&#64;')
    .replace(/:\/\//g, ':&#47;&#47;')
    .replace(/\bwww\./gi, (prefix) => `${prefix.slice(0, 3)}&#46;`);
}

/** Log text as a code span inside a table cell. A backtick would close the span, so it becomes a quote. */
function code(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim().replace(/`/g, "'").replace(/\|/g, '\\|');
  return flat === '' ? '(empty)' : `\`${flat}\``;
}

function evidence(claim: JudgedClaim): string {
  const { run } = claim;
  if (run === null) return cell(claim.explanation);
  const where = `${code(briefCommand(run.command, COMMAND_LIMIT))} at ${clock(run.timestamp)}`;
  const outcome = cell(outcomeText(run));
  const notes = run.notes.map((note) => ` Note: ${cell(note)}.`).join('');
  if (claim.verdict === 'PROVEN') return `Last passing run ${where} (${outcome}); no relevant edit after it.${notes}`;
  if (claim.verdict === 'STALE') {
    return `Last passing run ${where} (${outcome}); ${editsAfterText(claim.editsAfter)}.${notes}`;
  }
  if (claim.verdict === 'CONTRADICTED') return `Last run ${where} reported a failure (${outcome}).${notes}`;
  return `${cell(claim.explanation)} Last run ${where}.${notes}`;
}

function sessionBlock(report: SessionReport): string {
  const lines = [`Session ${code(shortId(report.session.id))} · ${totalsLine(report.totals)}`, ''];
  if (report.claims.length === 0) {
    lines.push(`${NO_CLAIMS_IN_SESSION} Runs seen: ${report.runs.length}. Edits seen: ${report.edits.length}.`);
    return lines.join('\n');
  }
  lines.push('| Verdict | Claim | Evidence |', '|---|---|---|');
  for (const claim of report.claims) {
    lines.push(`| ${claim.verdict} | ${claim.kind}: "${cell(claim.sentence)}" | ${evidence(claim)} |`);
  }
  return lines.join('\n');
}

function cardBlock(card: ReportCard, version: string): string {
  const lines = [`### Agent claim report card (sayswho ${cell(version)})`, '', `${cardHeadline(card)}.`];
  if (card.claims === 0) {
    lines.push('', noClaimsInCard(card));
  } else {
    const shares = VERDICTS.map((verdict) => {
      const count = card.totals[verdict] ?? 0;
      return `${count} ${verdict.toLowerCase()} (${percent(count, card.claims)}%)`;
    });
    lines.push('', `${saidLine(card).slice(0, -1)}: ${shares.join(', ')}.`, '');
    lines.push(`| By claim | ${VERDICTS.join(' | ')} |`, `|---|${VERDICTS.map(() => '---:').join('|')}|`);
    for (const kind of CLAIM_KINDS) {
      lines.push(`| ${kind} | ${VERDICTS.map((verdict) => card.byKind[kind]?.[verdict] ?? 0).join(' | ')} |`);
    }
    const reasons = unprovenRows(card);
    if (reasons.length > 0) {
      lines.push('', '**Why UNPROVEN**', '', ...reasons.map((row) => `- ${row.count}: ${cell(row.text)}`));
    }
  }
  return lines.join('\n');
}

/** A block for a pull request description: the evidence table per session in ledger mode, then the card. */
export function renderMarkdown(source: OutputDocument): string {
  const document = printableDocument(source);
  const blocks: string[] = [];
  const showLedgers = document.mode === 'ledger' || document.card === null;
  if (showLedgers && document.sessions.length > 0) {
    blocks.push(`### Evidence for the agent's claims (sayswho ${cell(document.version)})`, ...document.sessions.map(sessionBlock));
  }
  if (document.card !== null) blocks.push(cardBlock(document.card, document.version));
  blocks.push(`<sub>${DISCLAIMER} Times are local.</sub>`);
  return `${blocks.join('\n\n')}\n`;
}
