import type { EditRef, EvidenceRun, JudgedClaim, OutputDocument, ReportCard, SessionReport, Verdict } from '../types.js';
import { CLAIM_KINDS, VERDICTS } from '../types.js';
import {
  ALL_PROVEN,
  DISCLAIMER,
  LACKING_HEADING,
  LACKING_LIMIT,
  NO_CLAIMS_IN_SESSION,
  VERDICT_PHRASES,
  briefCommand,
  cardHeadline,
  claimCount,
  clip,
  clock,
  dayAndClock,
  documentTotals,
  editList,
  lackingLabel,
  lackingSessions,
  noClaimsInCard,
  observedLine,
  percent,
  plural,
  printableDocument,
  relativePath,
  resultText,
  saidLine,
  sessionLine,
  sessionTitle,
  shortId,
  totalsLine,
  unprovenRows,
} from './shared.js';

const PROJECT_URL = 'https://github.com/dtoyoda10/sayswho';

const STYLE = `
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

const ENTITIES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

function esc(text: string): string {
  return text.replace(/[&<>"']/g, (character) => ENTITIES[character] ?? character);
}

function verdictWord(verdict: Verdict): string {
  return `<span class="verdict v-${verdict}">${verdict}</span>`;
}

// ------------------------------------------------------------------------------------------------ timeline

const GUTTER = 58;
const MAX_STEP = 26;
const MIN_STEP = 12;
/** A claim badge and a mark that carries a count are wider than a bare mark. */
const WIDE_SLOT = 26;
/** The page body is at most 1100 px wide; the whole axis fits in it, so the claims are never off-screen. */
const MAX_WIDTH = 1040;
const TRACK_Y = { claims: 30, runs: 64, edits: 98 } as const;
const HEIGHT = 124;
const TITLE_LIMIT = 300;
const COMMAND_LIMIT = 200;
/** The ledger shows more of a command than a tooltip does; JSON has all of it. */
const LEDGER_COMMAND_LIMIT = 400;

type Mark =
  | { type: 'prompt'; seq: number; timestamp: string | null }
  | { type: 'run'; seq: number; runs: EvidenceRun[] }
  | { type: 'edit'; seq: number; edits: EditRef[] }
  | { type: 'claim'; seq: number; claim: JudgedClaim };

const MARK_ORDER: Record<Mark['type'], number> = { prompt: 0, run: 1, edit: 2, claim: 3 };

function eventCount(mark: Mark): number {
  if (mark.type === 'run') return mark.runs.length;
  return mark.type === 'edit' ? mark.edits.length : 1;
}

/** Consecutive edits, and consecutive repeats of one command with one outcome, share a mark that carries a count. */
function collapse(marks: Mark[]): Mark[] {
  const collapsed: Mark[] = [];
  for (const mark of marks) {
    const last = collapsed[collapsed.length - 1];
    if (mark.type === 'edit' && last?.type === 'edit' && last.edits[0]?.relevant === mark.edits[0]?.relevant) {
      last.edits.push(...mark.edits);
    } else if (
      mark.type === 'run' &&
      last?.type === 'run' &&
      last.runs[0]?.command === mark.runs[0]?.command &&
      last.runs[0]?.status === mark.runs[0]?.status
    ) {
      last.runs.push(...mark.runs);
    } else {
      collapsed.push(mark);
    }
  }
  return collapsed;
}

function slot(mark: Mark, step: number): number {
  return mark.type === 'claim' || eventCount(mark) > 1 ? Math.max(step, WIDE_SLOT) : step;
}

/**
 * A short session gets one mark per event. A longer one has its repeats collapsed and its step narrowed
 * until it fits; when even that is too wide, the oldest marks are left out, since the runs and edits just
 * before a claim are the ones its verdict rests on.
 */
function fit(events: Mark[]): { shown: Mark[]; step: number } {
  const budget = MAX_WIDTH - GUTTER - 12;
  const needed = (list: Mark[], step: number): number => list.reduce((sum, mark) => sum + slot(mark, step), 0);
  if (needed(events, MAX_STEP) <= budget) return { shown: events, step: MAX_STEP };
  const marks = collapse(events);
  for (let step = MAX_STEP; step > MIN_STEP; step -= 2) {
    if (needed(marks, step) <= budget) return { shown: marks, step };
  }
  let first = 0;
  let used = needed(marks, MIN_STEP);
  while (used > budget && first < marks.length - 1) {
    used -= slot(marks[first] as Mark, MIN_STEP);
    first++;
  }
  return { shown: marks.slice(first), step: MIN_STEP };
}

function title(text: string): string {
  return `<title>${esc(clip(text, TITLE_LIMIT))}</title>`;
}

function countLabel(count: number, x: number, y: number): string {
  return count > 1 ? `<text class="count" x="${x}" y="${y + 19}">${count}</text>` : '';
}

function clockSpan(first: string | null, last: string | null): string {
  const from = clock(first);
  const to = clock(last);
  return from === to ? from : `${from} to ${to}`;
}

function runMark(runs: EvidenceRun[], x: number): string {
  const y = TRACK_Y.runs;
  const first = runs[0] as EvidenceRun;
  const last = runs[runs.length - 1] as EvidenceRun;
  const result = resultText(last);
  const what = runs.length === 1 ? `run ${last.status}` : `${runs.length} runs, each ${last.status}`;
  const text =
    `${clockSpan(first.timestamp, last.timestamp)} ${what}: ${briefCommand(last.command, COMMAND_LIMIT)}` +
    (result === null ? '' : ` (${result})`);
  const shape =
    last.status === 'failed'
      ? `<path class="run failed" d="M${x - 5} ${y - 5}L${x + 5} ${y + 5}M${x - 5} ${y + 5}L${x + 5} ${y - 5}"/>`
      : `<circle class="run ${last.status === 'passed' ? 'passed' : 'unknown'}" cx="${x}" cy="${y}" r="6"/>`;
  return `<g>${title(text)}${shape}${countLabel(runs.length, x, y)}</g>`;
}

function editMark(edits: EditRef[], cwd: string | null, x: number): string {
  const first = edits[0] as EditRef;
  const last = edits[edits.length - 1] as EditRef;
  const counted = first.relevant ? '' : ', docs or scratch path: not counted as a later edit';
  const paths = [...new Set(edits.map((edit) => relativePath(edit.path, cwd)))];
  const names = paths.length > 3 ? `${paths.slice(0, 3).join(', ')}, +${paths.length - 3} more` : paths.join(', ');
  const what = edits.length === 1 ? `edit ${names} (${first.source}${counted})` : `${plural(edits.length, 'edit')}: ${names}${counted}`;
  const shape = `<rect class="edit ${first.relevant ? 'relevant' : 'other'}" x="${x - 5}" y="${TRACK_Y.edits - 5}" width="10" height="10"/>`;
  return `<g>${title(`${clockSpan(first.timestamp, last.timestamp)} ${what}`)}${shape}${countLabel(edits.length, x, TRACK_Y.edits)}</g>`;
}

function claimMark(claim: JudgedClaim, x: number): string {
  const y = TRACK_Y.claims;
  const text = `${clock(claim.timestamp)} ${claim.verdict} ${claim.kind}: "${claim.sentence}" ${claim.explanation}`;
  return (
    `<g>${title(text)}` +
    `<rect class="claim v-${claim.verdict}" x="${x - 9}" y="${y - 9}" width="18" height="18" rx="4"/>` +
    `<text class="letter" x="${x}" y="${y + 4}">${claim.verdict.charAt(0)}</text></g>`
  );
}

/**
 * Claims, runs and edits on one axis. x follows log order, not the clock, so a burst of events never
 * overlaps; repeats are collapsed and the step shrinks so that a long session still fits the page.
 */
function timeline(report: SessionReport): string {
  const events: Mark[] = [
    ...report.prompts.map((prompt): Mark => ({ type: 'prompt', seq: prompt.seq, timestamp: prompt.timestamp })),
    ...report.runs.map((run): Mark => ({ type: 'run', seq: run.seq, runs: [run] })),
    ...report.edits.map((edit): Mark => ({ type: 'edit', seq: edit.seq, edits: [edit] })),
    ...report.claims.map((claim): Mark => ({ type: 'claim', seq: claim.seq, claim })),
  ].sort((a, b) => a.seq - b.seq || MARK_ORDER[a.type] - MARK_ORDER[b.type]);
  const { shown, step } = fit(events);
  const leftOut = events.length - shown.reduce((sum, mark) => sum + eventCount(mark), 0);
  const counted = shown.some((mark) => eventCount(mark) > 1);

  const width = GUTTER + Math.max(shown.reduce((sum, mark) => sum + slot(mark, step), 0), MAX_STEP) + 12;
  const parts = (['claims', 'runs', 'edits'] as const).map(
    (track) =>
      `<text x="6" y="${TRACK_Y[track] + 4}">${track}</text>` +
      `<line class="track" x1="${GUTTER - 8}" y1="${TRACK_Y[track]}" x2="${width - 6}" y2="${TRACK_Y[track]}"/>`,
  );
  let left = GUTTER;
  for (const mark of shown) {
    const x = left + slot(mark, step) / 2;
    left += slot(mark, step);
    if (mark.type === 'prompt') {
      parts.push(`<g>${title(`${clock(mark.timestamp)} prompt: a new turn starts`)}<line class="turn" x1="${x}" y1="8" x2="${x}" y2="${HEIGHT - 8}"/></g>`);
    } else if (mark.type === 'run') parts.push(runMark(mark.runs, x));
    else if (mark.type === 'edit') parts.push(editMark(mark.edits, report.session.cwd, x));
    else parts.push(claimMark(mark.claim, x));
  }
  return (
    `<div class="scroll"><svg role="img" aria-label="Timeline of claims, runs and edits in log order" ` +
    `width="${width}" height="${HEIGHT}" viewBox="0 0 ${width} ${HEIGHT}">${parts.join('')}</svg></div>` +
    '<p class="legend">Log order, left to right. Claims: P proven, S stale, C contradicted, U unproven. ' +
    'Runs: filled circle passed, cross failed, hollow circle no readable result. ' +
    'Edits: filled square counted, hollow square docs or scratch path. Dashed line: a prompt.' +
    (counted ? ' A number under a mark counts consecutive edits, or repeats of one command with one outcome.' : '') +
    (leftOut > 0 ? ` The first ${plural(leftOut, 'event')} of this session did not fit and are not drawn.` : '') +
    '</p>'
  );
}

// -------------------------------------------------------------------------------------------------- ledger

function evidenceCell(claim: JudgedClaim, cwd: string | null): string {
  const lines = [esc(claim.explanation)];
  const { run } = claim;
  if (run !== null) {
    lines.push(`<div class="ev"><b>run</b> ${clock(run.timestamp)} <code>${esc(briefCommand(run.command, LEDGER_COMMAND_LIMIT))}</code></div>`);
    const result = resultText(run);
    if (result !== null) lines.push(`<div class="ev"><b>result</b> ${esc(result)}</div>`);
    if (claim.editsAfter.length > 0) lines.push(`<div class="ev"><b>edits</b> ${esc(editList(claim.editsAfter, cwd))}</div>`);
    for (const note of run.notes) lines.push(`<div class="ev"><b>note</b> ${esc(note)}</div>`);
  }
  return lines.join('');
}

function sessionSection(report: SessionReport, redacted: boolean): string {
  const { session } = report;
  const rows = report.claims.map(
    (claim) =>
      `<tr><td>${clock(claim.timestamp)}</td><td>${verdictWord(claim.verdict)}</td>` +
      `<td>${claim.kind}: &quot;${esc(claim.sentence)}&quot;</td><td>${evidenceCell(claim, session.cwd)}</td></tr>`,
  );
  const ledger =
    rows.length === 0
      ? `<p>${NO_CLAIMS_IN_SESSION} Runs seen: ${report.runs.length}. Edits seen: ${report.edits.length}.</p>`
      : `<table><thead><tr><th>Time</th><th>Verdict</th><th>Claim</th><th>Evidence</th></tr></thead><tbody>${rows.join('')}</tbody></table>`;
  return (
    `<section class="session"><h2>session ${esc(shortId(session.id))} ${esc(sessionTitle(session.title, redacted))}</h2>` +
    `<p class="muted">${esc(sessionLine(session))}</p><p>${esc(totalsLine(report.totals))}</p>` +
    `${timeline(report)}${ledger}</section>`
  );
}

// ---------------------------------------------------------------------------------------------------- card

function cardSection(card: ReportCard, redacted: boolean): string {
  const parts = [`<section class="card"><h2>Report card</h2><p class="muted">${esc(cardHeadline(card))}</p>`];
  if (card.claims === 0) return `${parts.join('')}<p>${esc(noClaimsInCard(card))}</p></section>`;

  parts.push(`<p>${esc(saidLine(card))}</p><h3>By claim</h3><table class="narrow"><thead><tr><th>Claim</th>`);
  parts.push(VERDICTS.map((verdict) => `<th class="n">${verdict}</th>`).join(''), '</tr></thead><tbody>');
  for (const kind of CLAIM_KINDS) {
    const cells = VERDICTS.map((verdict) => `<td class="n">${card.byKind[kind]?.[verdict] ?? 0}</td>`).join('');
    parts.push(`<tr><td>${kind}</td>${cells}</tr>`);
  }
  parts.push('</tbody></table>');

  const reasons = unprovenRows(card);
  if (reasons.length > 0) {
    const rows = reasons.map((row) => `<tr><td class="n">${row.count}</td><td>${esc(row.text)}</td></tr>`).join('');
    parts.push(`<h3>Why UNPROVEN</h3><table class="narrow"><tbody>${rows}</tbody></table>`);
  }

  const lacking = lackingSessions(card);
  if (lacking.length === 0) return `${parts.join('')}<p>${ALL_PROVEN}</p></section>`;
  const rows = lacking.slice(0, LACKING_LIMIT).map(
    (summary) =>
      `<tr><td>${dayAndClock(summary.startedAt)}</td><td><code>${esc(shortId(summary.id))}</code></td>` +
      `<td>${esc(sessionTitle(summary.title, redacted))}</td><td>${esc(lackingLabel(summary.totals))}</td></tr>`,
  );
  parts.push(`<h3>${LACKING_HEADING}</h3><table class="narrow"><tbody>${rows.join('')}</tbody></table>`);
  if (lacking.length > LACKING_LIMIT) parts.push(`<p class="muted">+${lacking.length - LACKING_LIMIT} more</p>`);
  return `${parts.join('')}</section>`;
}

/** One self-contained page: inline CSS, inline SVG, no script and nothing loaded from anywhere. */
export function renderHtml(source: OutputDocument): string {
  const document = printableDocument(source);
  const totals = documentTotals(document);
  const claims = claimCount(totals);
  const items = VERDICTS.map((verdict) => {
    const count = totals[verdict] ?? 0;
    return `<li>${verdictWord(verdict)} <b>${count}</b> ${VERDICT_PHRASES[verdict]} (${percent(count, claims)}%)</li>`;
  });
  const body = [
    `<header><h1>sayswho: what the log shows for the agent's claims</h1>` +
      `<p>${esc(totalsLine(totals))}${document.redacted ? ' · redacted' : ''}</p><ul class="totals">${items.join('')}</ul></header>`,
    document.card === null ? '' : cardSection(document.card, document.redacted),
    ...document.sessions.map((report) => sessionSection(report, document.redacted)),
    `<footer><p>${DISCLAIMER} Times are local. ${esc(observedLine())}</p>` +
      `<p><a href="${PROJECT_URL}">sayswho ${esc(document.version)}</a></p></footer>`,
  ];
  return (
    '<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">\n' +
    `<title>sayswho: claims and evidence</title>\n<style>${STYLE}</style>\n</head>\n<body>\n` +
    `${body.filter((part) => part !== '').join('\n')}\n</body>\n</html>\n`
  );
}
