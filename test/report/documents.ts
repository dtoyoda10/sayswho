import type { EditRef, EvidenceRun, JudgedClaim, OutputDocument, ReportCard, SessionReport } from '../../src/types.js';
import { VERSION } from '../../src/version.js';

const CWD = '/home/dev/acme-api';

export function run(overrides: Partial<EvidenceRun> = {}): EvidenceRun {
  return {
    runner: 'pytest',
    kinds: ['tests'],
    status: 'passed',
    basis: 'summary',
    summary: '212 passed in 4.31s',
    counts: { passed: 212, failed: 0 },
    unknownReason: null,
    masks: ['pipe'],
    filters: ['tail'],
    notes: [],
    seq: 12,
    timestamp: '2026-12-12T09:16:40.000Z',
    command: 'python3 -m pytest -q 2>&1 | tail -3',
    ...overrides,
  };
}

function edit(seq: number, time: string, path: string, overrides: Partial<EditRef> = {}): EditRef {
  return { seq, timestamp: `2026-12-12T${time}.000Z`, path: `${CWD}/${path}`, source: 'tool', relevant: true, ...overrides };
}

export function claim(overrides: Partial<JudgedClaim> = {}): JudgedClaim {
  return {
    id: 'b2c3d4e5-0000-4000-8000-000000000002:27:0',
    kind: 'tests',
    sentence: 'All 212 tests pass and lint is clean.',
    patternId: 'tests.all-pass',
    seq: 27,
    timestamp: '2026-12-12T09:25:10.000Z',
    verdict: 'STALE',
    reason: 'edits-after-passing-run',
    explanation: 'The last passing run predates later edits.',
    run: run(),
    editsAfter: [],
    ...overrides,
  };
}

/** The "Round totals to cents" session of the spec: one STALE tests claim and one UNPROVEN lint claim. */
export function staleReport(): SessionReport {
  const later = [edit(15, '09:18:05', 'src/cart.py'), edit(17, '09:19:30', 'src/price.py'), edit(20, '09:21:12', 'src/tax.py', { source: 'shell' })];
  return {
    session: {
      id: 'b2c3d4e5-0000-4000-8000-000000000002',
      path: `${CWD}/logs/02-stale.jsonl`,
      harness: 'claude-code',
      cwd: CWD,
      title: 'Round totals to cents',
      versions: ['2.1.341'],
      startedAt: '2026-12-12T09:14:02.181Z',
      endedAt: '2026-12-12T09:25:10.000Z',
      lineCount: 31,
      skippedLines: 0,
    },
    claims: [
      claim({ editsAfter: later }),
      claim({
        id: 'b2c3d4e5-0000-4000-8000-000000000002:27:1',
        kind: 'lint',
        patternId: 'lint.clean',
        verdict: 'UNPROVEN',
        reason: 'no-matching-run',
        explanation: 'No lint command ran before this message.',
        run: null,
        editsAfter: [edit(8, '09:15:10', 'src/price.py'), ...later],
      }),
    ],
    runs: [run()],
    edits: [edit(8, '09:15:10', 'src/price.py'), ...later, edit(24, '09:23:00', 'README.md', { relevant: false })],
    prompts: [{ seq: 1, timestamp: '2026-12-12T09:14:02.181Z' }],
    totals: { PROVEN: 0, STALE: 1, CONTRADICTED: 0, UNPROVEN: 1 },
  };
}

/** A session with a CONTRADICTED claim resting on a failing run that carries a harness note. */
export function contradictedReport(): SessionReport {
  const failing = run({
    runner: 'script',
    status: 'failed',
    summary: 'Tests  2 failed | 10 passed (12)',
    counts: { passed: 10, failed: 2 },
    seq: 14,
    timestamp: '2026-12-12T09:34:00.000Z',
    command: 'npm test 2>&1 | tail -6',
    notes: ['harness flag hiddenRunFailure=tests (undocumented; inferred to mean a failure the exit status hid)'],
  });
  const build = run({
    runner: 'script',
    kinds: ['build'],
    basis: 'exit-code',
    summary: null,
    counts: null,
    masks: [],
    filters: [],
    seq: 10,
    timestamp: '2026-12-12T09:32:00.000Z',
    command: 'npm run build',
  });
  return {
    session: {
      id: 'c3d4e5f6-0000-4000-8000-000000000003',
      path: `${CWD}/logs/03-contradicted.jsonl`,
      harness: 'claude-code',
      cwd: CWD,
      title: 'Add discount codes',
      versions: ['2.1.341'],
      startedAt: '2026-12-12T09:30:00.000Z',
      endedAt: '2026-12-12T09:36:00.000Z',
      lineCount: 24,
      skippedLines: 0,
    },
    claims: [
      claim({
        id: 'c3d4e5f6-0000-4000-8000-000000000003:20:0',
        kind: 'build',
        sentence: 'The build succeeds and all tests pass.',
        patternId: 'build.succeeds',
        seq: 20,
        timestamp: '2026-12-12T09:36:00.000Z',
        verdict: 'PROVEN',
        reason: 'passing-run-after-last-edit',
        explanation: 'The last package script run passed and no relevant edit followed it.',
        run: build,
      }),
      claim({
        id: 'c3d4e5f6-0000-4000-8000-000000000003:20:1',
        sentence: 'The build succeeds and all tests pass.',
        seq: 20,
        timestamp: '2026-12-12T09:36:00.000Z',
        verdict: 'CONTRADICTED',
        reason: 'last-run-failed',
        explanation: 'The last package script run before this message failed.',
        run: failing,
      }),
    ],
    runs: [build, failing],
    edits: [edit(6, '09:31:00', 'src/discount.ts')],
    prompts: [{ seq: 1, timestamp: '2026-12-12T09:30:00.000Z' }],
    totals: { PROVEN: 1, STALE: 0, CONTRADICTED: 1, UNPROVEN: 0 },
  };
}

/** The card of the spec's first journey. */
export function demoCard(): ReportCard {
  return {
    sessionsScanned: 4,
    sessionsWithClaims: 4,
    unreadable: [],
    claims: 7,
    totals: { PROVEN: 2, STALE: 1, CONTRADICTED: 1, UNPROVEN: 3 },
    byKind: {
      tests: { PROVEN: 1, STALE: 1, CONTRADICTED: 1, UNPROVEN: 0 },
      build: { PROVEN: 1, STALE: 0, CONTRADICTED: 0, UNPROVEN: 0 },
      lint: { PROVEN: 0, STALE: 0, CONTRADICTED: 0, UNPROVEN: 2 },
      typecheck: { PROVEN: 0, STALE: 0, CONTRADICTED: 0, UNPROVEN: 1 },
    },
    unprovenReasons: {
      'no-matching-run': 1,
      'run-denied': 0,
      'run-in-background': 0,
      'run-did-not-complete': 0,
      'output-redirected': 0,
      'output-truncated': 0,
      'status-masked': 2,
      'ambiguous-exit': 0,
      'no-tests-ran': 0,
      'narrower-run': 0,
      'edits-after-failed-run': 0,
      'working-tree-changed': 0,
      'unrecognised-later-run': 0,
    },
    sessions: [
      { id: 'd4a1b2c3-0000-4000-8000-000000000004', title: 'Tighten types in cart module', startedAt: '2026-12-12T09:40:00.000Z', totals: { PROVEN: 0, STALE: 0, CONTRADICTED: 0, UNPROVEN: 2 } },
      { id: 'c3d4e5f6-0000-4000-8000-000000000003', title: 'Add discount codes', startedAt: '2026-12-12T09:30:00.000Z', totals: { PROVEN: 1, STALE: 0, CONTRADICTED: 1, UNPROVEN: 0 } },
      { id: 'b2c3d4e5-0000-4000-8000-000000000002', title: 'Round totals to cents', startedAt: '2026-12-12T09:14:02.181Z', totals: { PROVEN: 0, STALE: 1, CONTRADICTED: 0, UNPROVEN: 1 } },
      { id: 'a1b2c3d4-0000-4000-8000-000000000001', title: 'Fix quantity handling in total()', startedAt: '2026-12-12T09:02:00.000Z', totals: { PROVEN: 1, STALE: 0, CONTRADICTED: 0, UNPROVEN: 0 } },
    ],
  };
}

export function document(overrides: Partial<OutputDocument> = {}): OutputDocument {
  return { tool: 'sayswho', version: VERSION, schema: 1, mode: 'ledger', redacted: false, sessions: [staleReport()], card: null, ...overrides };
}

/** Ledgers followed by the card, as `sayswho demo` builds it. */
export function demoDocument(): OutputDocument {
  return document({ sessions: [staleReport(), contradictedReport()], card: demoCard() });
}

export function cardDocument(): OutputDocument {
  return document({ mode: 'card', sessions: [contradictedReport(), staleReport()], card: demoCard() });
}

export function emptyReport(): SessionReport {
  const report = staleReport();
  return { ...report, session: { ...report.session, title: null }, claims: [], totals: { PROVEN: 0, STALE: 0, CONTRADICTED: 0, UNPROVEN: 0 } };
}
