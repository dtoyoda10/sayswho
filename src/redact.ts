import { createHash } from 'node:crypto';
import type { EditRef, EvidenceRun, OutputDocument, RunnerId, SessionReport } from './types.js';

/** Display names of the runners, as in the registry table; the only part of a command that survives redaction. */
const RUNNER_LABELS: Record<RunnerId, string> = {
  vitest: 'vitest',
  jest: 'jest',
  'node-test': 'node --test',
  pytest: 'pytest',
  unittest: 'unittest',
  'go-test': 'go test',
  'cargo-test': 'cargo test',
  'bun-test': 'bun test',
  tsc: 'tsc',
  mypy: 'mypy',
  pyright: 'pyright',
  eslint: 'eslint',
  ruff: 'ruff',
  biome: 'biome',
  'go-lint': 'go vet',
  'cargo-build': 'cargo build',
  'go-build': 'go build',
  'vite-build': 'vite build',
  script: 'package script',
  make: 'make',
};

const REMOVED_MESSAGE = '[message removed]';

function digest(text: string): string {
  return createHash('sha256').update(text).digest('hex').slice(0, 8);
}

function redactPath(path: string): string {
  const extension = /\.[A-Za-z0-9]{1,8}$/.exec(path)?.[0] ?? '';
  return `path:${digest(path)}${extension}`;
}

// Claude Code names sessions with UUIDs, whose first 8 characters say nothing. A generic transcript picks its
// own id, which may be a project or ticket name, so anything that is not hex is hashed instead of cut.
function redactId(id: string): string {
  const head = id.slice(0, 8);
  return /^[0-9a-f]{8}$/i.test(head) ? head : digest(id);
}

/** The runner label plus the shape that hides its exit status: `pytest | tail`, `vitest || …`, `go test &`. */
function redactCommand(run: EvidenceRun): string {
  let shape = RUNNER_LABELS[run.runner] ?? 'command';
  for (const mask of run.masks) {
    if (mask === 'pipe') {
      const filters = run.filters.map((filter) => (filter === 'other' ? '…' : filter));
      shape += ` | ${filters.length > 0 ? filters.join(' | ') : '…'}`;
    } else if (mask === 'or-fallback') shape += ' || …';
    else if (mask === 'semicolon') shape += ' ; …';
    else shape += ' &';
  }
  return shape;
}

function redactSummary(run: EvidenceRun): string | null {
  const parts: string[] = [];
  if (typeof run.counts?.passed === 'number') parts.push(`${run.counts.passed} passed`);
  if (typeof run.counts?.failed === 'number') parts.push(`${run.counts.failed} failed`);
  if (parts.length > 0) return parts.join(', ');
  return run.status === 'unknown' ? null : run.status;
}

/** The harness note quotes a value from the log; every other note is a fixed string. */
function redactNote(note: string): string {
  return note.replace(/^(harness flag hiddenRunFailure)=.*( \(undocumented;)/s, '$1$2');
}

function redactRun(run: EvidenceRun): EvidenceRun {
  return {
    ...run,
    kinds: [...run.kinds],
    counts: run.counts === null ? null : { ...run.counts },
    masks: [...run.masks],
    filters: [...run.filters],
    notes: run.notes.map(redactNote),
    command: redactCommand(run),
    summary: redactSummary(run),
  };
}

function redactEdit(edit: EditRef): EditRef {
  return { ...edit, path: redactPath(edit.path) };
}

function redactReport(report: SessionReport): SessionReport {
  const id = redactId(report.session.id);
  const indexInMessage = new Map<number, number>();
  return {
    ...report,
    session: {
      ...report.session,
      id,
      path: redactPath(report.session.path),
      cwd: report.session.cwd === null ? null : redactPath(report.session.cwd),
      title: null,
      versions: [...report.session.versions],
    },
    claims: report.claims.map((claim) => {
      const index = indexInMessage.get(claim.seq) ?? 0;
      indexInMessage.set(claim.seq, index + 1);
      return {
        ...claim,
        id: `${id}:${claim.seq}:${index}`,
        sentence: `[${claim.kind} claim]`,
        run: claim.run === null ? null : redactRun(claim.run),
        editsAfter: claim.editsAfter.map(redactEdit),
      };
    }),
    runs: report.runs.map(redactRun),
    edits: report.edits.map(redactEdit),
    prompts: report.prompts.map((prompt) => ({ ...prompt })),
    totals: { ...report.totals },
  };
}

/** A copy that is safe to share: paths hashed, command arguments and claim text dropped, titles removed. */
export function redactDocument(document: OutputDocument): OutputDocument {
  // Hashing a hash would only change the placeholders, so a document that is already redacted is copied as is.
  if (document.redacted) return structuredClone(document);
  // Every object is rebuilt from its source instead of edited in place: the engine may hand the same run or
  // edit object to several claims, and editing a shared object would redact it more than once.
  const { card } = document;
  return {
    ...document,
    redacted: true,
    sessions: document.sessions.map(redactReport),
    card:
      card === null
        ? null
        : {
            ...structuredClone(card),
            // Read errors quote the path they failed on, so the message cannot be kept.
            unreadable: card.unreadable.map((entry) => ({ path: redactPath(entry.path), message: REMOVED_MESSAGE })),
            sessions: card.sessions.map((summary) => ({ ...summary, id: redactId(summary.id), title: null, totals: { ...summary.totals } })),
          },
  };
}
