import type { EditRef, EvidenceRun, JudgedClaim, OutputDocument, ReportCard, SessionReport, Verdict } from '../types.js';
import { CLAIM_KINDS, VERDICTS } from '../types.js';
import {
  ALL_PROVEN,
  DISCLAIMER,
  LACKING_HEADING,
  LACKING_LIMIT,
  NO_CLAIMS_IN_SESSION,
  VERDICT_PHRASES,
  cardHeadline,
  claimCount,
  clock,
  dayAndClock,
  documentTotals,
  editList,
  lackingLabel,
  lackingSessions,
  noClaimsInCard,
  observedLine,
  percent,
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
svg text.letter{fill:var(--bg);font-weight:700;text-anchor:middle}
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
const STEP = 26;
const TRACK_Y = { claims: 30, runs: 64, edits: 98 } as const;
const HEIGHT = 120;

type Mark =
  | { type: 'prompt'; seq: number; timestamp: string | null }
  | { type: 'run'; seq: number; run: EvidenceRun }
  | { type: 'edit'; seq: number; edit: EditRef }
  | { type: 'claim'; seq: number; claim: JudgedClaim };

const MARK_ORDER: Record<Mark['type'], number> = { prompt: 0, run: 1, edit: 2, claim: 3 };

function runMark(run: EvidenceRun, x: number): string {
  const y = TRACK_Y.runs;
  const result = resultText(run);
  const title = `${clock(run.timestamp)} run ${run.status}: ${run.command}${result === null ? '' : ` (${result})`}`;
  const shape =
    run.status === 'failed'
      ? `<path class="run failed" d="M${x - 5} ${y - 5}L${x + 5} ${y + 5}M${x - 5} ${y + 5}L${x + 5} ${y - 5}"/>`
      : `<circle class="run ${run.status === 'passed' ? 'passed' : 'unknown'}" cx="${x}" cy="${y}" r="6"/>`;
  return `<g><title>${esc(title)}</title>${shape}</g>`;
}

function editMark(edit: EditRef, cwd: string | null, x: number): string {
  const counted = edit.relevant ? '' : ', docs or scratch path: not counted as a later edit';
  const title = `${clock(edit.timestamp)} edit ${relativePath(edit.path, cwd)} (${edit.source}${counted})`;
  const shape = `<rect class="edit ${edit.relevant ? 'relevant' : 'other'}" x="${x - 5}" y="${TRACK_Y.edits - 5}" width="10" height="10"/>`;
  return `<g><title>${esc(title)}</title>${shape}</g>`;
}

function claimMark(claim: JudgedClaim, x: number): string {
  const y = TRACK_Y.claims;
  const title = `${clock(claim.timestamp)} ${claim.verdict} ${claim.kind}: "${claim.sentence}" ${claim.explanation}`;
  return (
    `<g><title>${esc(title)}</title>` +
    `<rect class="claim v-${claim.verdict}" x="${x - 9}" y="${y - 9}" width="18" height="18" rx="4"/>` +
    `<text class="letter" x="${x}" y="${y + 4}">${claim.verdict.charAt(0)}</text></g>`
  );
}

/** Claims, runs and edits on one axis. x is the rank of the event, so a burst of events never overlaps. */
function timeline(report: SessionReport): string {
  const marks: Mark[] = [
    ...report.prompts.map((prompt): Mark => ({ type: 'prompt', seq: prompt.seq, timestamp: prompt.timestamp })),
    ...report.runs.map((run): Mark => ({ type: 'run', seq: run.seq, run })),
    ...report.edits.map((edit): Mark => ({ type: 'edit', seq: edit.seq, edit })),
    ...report.claims.map((claim): Mark => ({ type: 'claim', seq: claim.seq, claim })),
  ].sort((a, b) => a.seq - b.seq || MARK_ORDER[a.type] - MARK_ORDER[b.type]);

  const width = GUTTER + Math.max(marks.length, 1) * STEP + 12;
  const parts = (['claims', 'runs', 'edits'] as const).map(
    (track) =>
      `<text x="6" y="${TRACK_Y[track] + 4}">${track}</text>` +
      `<line class="track" x1="${GUTTER - 8}" y1="${TRACK_Y[track]}" x2="${width - 6}" y2="${TRACK_Y[track]}"/>`,
  );
  marks.forEach((mark, rank) => {
    const x = GUTTER + rank * STEP + STEP / 2;
    if (mark.type === 'prompt') {
      parts.push(`<g><title>${esc(`${clock(mark.timestamp)} prompt: a new turn starts`)}</title><line class="turn" x1="${x}" y1="8" x2="${x}" y2="${HEIGHT - 8}"/></g>`);
    } else if (mark.type === 'run') parts.push(runMark(mark.run, x));
    else if (mark.type === 'edit') parts.push(editMark(mark.edit, report.session.cwd, x));
    else parts.push(claimMark(mark.claim, x));
  });
  return (
    `<div class="scroll"><svg role="img" aria-label="Timeline of claims, runs and edits in log order" ` +
    `width="${width}" height="${HEIGHT}" viewBox="0 0 ${width} ${HEIGHT}">${parts.join('')}</svg></div>` +
    '<p class="legend">Log order, left to right. Claims: P proven, S stale, C contradicted, U unproven. ' +
    'Runs: filled circle passed, cross failed, hollow circle no readable result. ' +
    'Edits: filled square counted, hollow square docs or scratch path. Dashed line: a prompt.</p>'
  );
}

// -------------------------------------------------------------------------------------------------- ledger

function evidenceCell(claim: JudgedClaim, cwd: string | null): string {
  const lines = [esc(claim.explanation)];
  const { run } = claim;
  if (run !== null) {
    lines.push(`<div class="ev"><b>run</b> ${clock(run.timestamp)} <code>${esc(run.command)}</code></div>`);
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
export function renderHtml(document: OutputDocument): string {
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
