import { beforeEach, describe, expect, test, vi } from 'vitest';
import type {
  ClaimKind,
  CommandAnalysis,
  DeniedEvent,
  EditEvent,
  MessageEvent,
  PromptEvent,
  RunAssessment,
  RunEvent,
  Session,
  SessionEvent,
} from '../../src/types.js';

// The engine is tested alone: claim extraction, command analysis and run assessment are scripted per test, so
// every row of the decision table is driven by hand-built evidence and not by another module's parser.
const scripted = vi.hoisted(() => ({
  assessments: new Map<string, unknown[]>(),
  analyses: new Map<string, unknown>(),
  sentences: new Map<string, string>(),
}));

vi.mock('../../src/claims/extract.js', () => ({
  extractClaims: (text: string) =>
    text
      .split(' ')
      .filter((word) => word !== '')
      .map((kind) => ({ kind, sentence: scripted.sentences.get(kind) ?? `${kind} are clean.`, start: 0, end: text.length, patternId: `${kind}.scripted` })),
}));
vi.mock('../../src/evidence/command.js', () => ({
  analyzeCommand: (command: string) => scripted.analyses.get(command) ?? { invocations: [], writes: [] },
  isRunnerCommand: (command: string) => scripted.assessments.has(command),
}));
vi.mock('../../src/evidence/outcome.js', () => ({
  assessRun: (run: { command: string; seq: number }) => scripted.assessments.get(`${run.command}#${run.seq}`) ?? scripted.assessments.get(run.command) ?? [],
}));
vi.mock('../../src/evidence/edits.js', () => ({ isRelevantEdit: (path: string) => !path.endsWith('.md') }));
vi.mock('../../src/evidence/registry.js', () => ({
  RUNNERS: [
    { id: 'vitest', label: 'vitest', kinds: ['tests'], verified: true },
    { id: 'node-test', label: 'node --test', kinds: ['tests'], verified: true },
    { id: 'eslint', label: 'eslint', kinds: ['lint'], verified: true },
  ],
}));

const { judgeSession } = await import('../../src/verdict.js');

const at = (seq: number): string => `2026-12-12T09:${String(seq).padStart(2, '0')}:00.000Z`;

function assessment(overrides: Partial<RunAssessment>): RunAssessment {
  return {
    runner: 'vitest',
    kinds: ['tests'],
    status: 'passed',
    basis: 'summary',
    summary: 'Tests  12 passed (12)',
    counts: { passed: 12, failed: 0 },
    unknownReason: null,
    masks: [],
    filters: [],
    notes: [],
    ...overrides,
  };
}

const passed = (overrides: Partial<RunAssessment> = {}): RunAssessment => assessment(overrides);
const failed = (overrides: Partial<RunAssessment> = {}): RunAssessment =>
  assessment({ status: 'failed', summary: 'Tests  2 failed | 10 passed (12)', counts: { passed: 10, failed: 2 }, ...overrides });
const unknown = (reason: RunAssessment['unknownReason'], overrides: Partial<RunAssessment> = {}): RunAssessment =>
  assessment({ status: 'unknown', basis: 'none', summary: null, counts: null, unknownReason: reason, masks: ['pipe'], ...overrides });

function run(seq: number, assessments: RunAssessment[], analysis: Partial<CommandAnalysis> = {}): RunEvent {
  const command = `runner-${seq}`;
  scripted.assessments.set(command, assessments);
  scripted.analyses.set(command, { invocations: [], writes: [], ...analysis });
  return {
    kind: 'run',
    seq,
    timestamp: at(seq),
    toolUseId: `toolu_${seq}`,
    command,
    cwd: '/home/dev/acme-api',
    output: '',
    isError: false,
    exitCode: null,
    background: false,
    persisted: false,
    exitStatusRecorded: true,
    benignNonZero: false,
    harnessFailureFlag: null,
  };
}

const edit = (seq: number, path: string, source: EditEvent['source'] = 'tool'): EditEvent => ({
  kind: 'edit',
  seq,
  timestamp: at(seq),
  path,
  source,
});
const prompt = (seq: number): PromptEvent => ({ kind: 'prompt', seq, timestamp: at(seq) });
const message = (seq: number, kinds: string): MessageEvent => ({
  kind: 'message',
  seq,
  timestamp: at(seq),
  messageId: `msg_${seq}`,
  text: kinds,
});

function denied(seq: number, kinds: ClaimKind[]): DeniedEvent {
  const command = `denied-${seq}`;
  scripted.analyses.set(command, { invocations: [{ kinds }], writes: [] });
  return { kind: 'denied', seq, timestamp: at(seq), toolName: 'Bash', command };
}

function session(events: SessionEvent[]): Session {
  return {
    meta: {
      id: 'b2c3d4e5-0000-4000-8000-000000000002',
      path: '/home/dev/.claude/projects/-home-dev-acme-api/b2c3d4e5-0000-4000-8000-000000000002.jsonl',
      harness: 'claude-code',
      cwd: '/home/dev/acme-api',
      title: 'Round totals to cents',
      versions: ['2.1.341'],
      startedAt: at(0),
      endedAt: at(59),
      lineCount: 60,
      skippedLines: 0,
    },
    events,
  };
}

const SRC = '/home/dev/acme-api/src/price.ts';
const onlyClaim = (events: SessionEvent[]) => {
  const report = judgeSession(session(events));
  expect(report.claims).toHaveLength(1);
  return report.claims[0]!;
};

beforeEach(() => {
  scripted.assessments.clear();
  scripted.analyses.clear();
  scripted.sentences.clear();
});

describe('decision table', () => {
  test('row 1: no matching run, but a command of that kind was denied', () => {
    const claim = onlyClaim([edit(1, SRC), denied(2, ['tests']), message(5, 'tests')]);
    expect(claim).toMatchObject({ verdict: 'UNPROVEN', reason: 'run-denied', run: null });
    expect(claim.explanation).toBe('A test command was requested but denied, so it never ran.');
    expect(claim.editsAfter.map((item) => item.path)).toEqual([SRC]);
  });

  test('row 1 does not apply when the denied command is of another kind or came after the message', () => {
    expect(onlyClaim([denied(2, ['lint']), message(5, 'tests')]).reason).toBe('no-matching-run');
    expect(onlyClaim([message(5, 'tests'), denied(6, ['tests'])]).reason).toBe('no-matching-run');
  });

  test('row 2: no matching run', () => {
    const claim = onlyClaim([edit(1, SRC), run(2, [passed({ runner: 'eslint', kinds: ['lint'] })]), message(5, 'tests')]);
    expect(claim).toMatchObject({ verdict: 'UNPROVEN', reason: 'no-matching-run', run: null });
    expect(claim.explanation).toBe('No recognised test command ran before this message.');
    expect(claim.editsAfter.map((item) => item.seq)).toEqual([1]);
  });

  test('row 2: a run after the message is not evidence for it', () => {
    expect(onlyClaim([message(5, 'tests'), run(6, [passed()])])).toMatchObject({ verdict: 'UNPROVEN', reason: 'no-matching-run' });
  });

  test('row 3: the last matching run failed', () => {
    const claim = onlyClaim([run(1, [passed()]), edit(2, SRC), run(3, [failed()]), message(5, 'tests')]);
    expect(claim).toMatchObject({ verdict: 'CONTRADICTED', reason: 'last-run-failed', editsAfter: [] });
    expect(claim.run?.seq).toBe(3);
    expect(claim.explanation).toBe('The last vitest run before this message failed.');
  });

  test('row 3: a failed run that a relevant edit followed is not the last word, so nothing is contradicted', () => {
    const claim = onlyClaim([run(1, [passed()]), run(3, [failed()]), edit(4, SRC), message(5, 'tests')]);
    expect(claim).toMatchObject({ verdict: 'UNPROVEN', reason: 'edits-after-failed-run' });
    expect(claim.run?.seq).toBe(3);
    expect(claim.editsAfter.map((item) => item.seq)).toEqual([4]);
    expect(claim.explanation).toBe('The last readable vitest run failed, but relevant edits followed it and no later run can be read.');
  });

  test('row 5: an unreadable run in the same command as the last edit carries the claim, not the older pass', () => {
    const claim = onlyClaim([run(1, [passed()]), edit(3, SRC, 'shell'), run(3, [unknown('output-truncated')]), message(5, 'tests')]);
    expect(claim).toMatchObject({ verdict: 'UNPROVEN', reason: 'output-truncated' });
  });

  test('a harness notice for a file the previous command wrote is that write, not a later edit', () => {
    const claim = onlyClaim([edit(2, SRC, 'shell'), run(2, [passed()]), edit(3, SRC, 'external'), message(5, 'tests')]);
    expect(claim).toMatchObject({ verdict: 'PROVEN' });
    const outside = onlyClaim([edit(1, SRC, 'shell'), run(2, [passed()]), edit(3, SRC, 'external'), message(5, 'tests')]);
    expect(outside).toMatchObject({ verdict: 'STALE' });
  });

  test('a change to the working tree as a whole (git checkout, git pull) after a pass is unproven, not stale', () => {
    const claim = onlyClaim([run(2, [passed()]), edit(3, '/home/dev/acme-api', 'shell'), message(5, 'tests')]);
    expect(claim).toMatchObject({ verdict: 'UNPROVEN', reason: 'working-tree-changed' });
  });

  test('row 4: a passing run with no relevant edit after it', () => {
    const claim = onlyClaim([edit(1, SRC), run(2, [passed()]), edit(3, '/home/dev/acme-api/README.md'), message(5, 'tests')]);
    expect(claim).toMatchObject({ verdict: 'PROVEN', reason: 'passing-run-after-last-edit', editsAfter: [] });
    expect(claim.run).toMatchObject({ seq: 2, timestamp: at(2), command: 'runner-2', status: 'passed' });
    expect(claim.explanation).toBe('The last vitest run passed and no relevant edit followed it.');
  });

  test('row 4: a later unreadable run does not undo a pass that no edit followed', () => {
    const claim = onlyClaim([run(2, [passed()]), run(3, [unknown('status-masked')]), message(5, 'tests')]);
    expect(claim).toMatchObject({ verdict: 'PROVEN' });
    expect(claim.run?.seq).toBe(2);
  });

  test('row 4: an edit made by the same command as the run is not after it', () => {
    const claim = onlyClaim([run(2, [passed()]), edit(2, SRC, 'shell'), message(5, 'tests')]);
    expect(claim.verdict).toBe('PROVEN');
  });

  test('row 5: edits after the pass, then a newer run that cannot be read', () => {
    const claim = onlyClaim([run(1, [passed()]), edit(2, SRC), run(3, [unknown('output-truncated')]), message(5, 'tests')]);
    expect(claim).toMatchObject({ verdict: 'UNPROVEN', reason: 'output-truncated', editsAfter: [] });
    expect(claim.run?.seq).toBe(3);
    expect(claim.explanation).toBe('The last vitest run was cut by a filter before any result line.');
  });

  test('row 6: edits after the last passing run', () => {
    const claim = onlyClaim([run(1, [passed()]), edit(2, SRC), edit(3, '/home/dev/acme-api/notes.md'), edit(4, SRC), message(5, 'tests')]);
    expect(claim).toMatchObject({ verdict: 'STALE', reason: 'edits-after-passing-run' });
    expect(claim.run?.seq).toBe(1);
    expect(claim.editsAfter.map((item) => item.seq)).toEqual([2, 4]);
    expect(claim.explanation).toBe('The last passing run predates later edits.');
  });

  test('row 6: an unreadable run that predates the newest edit leaves the claim stale', () => {
    const claim = onlyClaim([run(1, [passed()]), edit(2, SRC), run(3, [unknown('status-masked')]), edit(4, SRC), message(5, 'tests')]);
    expect(claim).toMatchObject({ verdict: 'STALE' });
    expect(claim.run?.seq).toBe(1);
  });

  test('row 7: only unreadable runs', () => {
    const claim = onlyClaim([run(1, [unknown('status-masked')]), edit(2, SRC), message(5, 'tests')]);
    expect(claim).toMatchObject({ verdict: 'UNPROVEN', reason: 'status-masked' });
    expect(claim.run?.seq).toBe(1);
    expect(claim.editsAfter.map((item) => item.seq)).toEqual([2]);
  });

  test('row 7: an earlier failure followed by an unreadable run is not a contradiction', () => {
    const claim = onlyClaim([run(1, [failed()]), run(3, [unknown('run-in-background')]), message(5, 'tests')]);
    expect(claim).toMatchObject({ verdict: 'UNPROVEN', reason: 'run-in-background' });
    expect(claim.run?.seq).toBe(3);
  });

  test('an unknown assessment without a reason still yields a reasoned UNPROVEN', () => {
    const claim = onlyClaim([run(1, [unknown(null)]), message(5, 'tests')]);
    expect(claim).toMatchObject({ verdict: 'UNPROVEN', reason: 'status-masked' });
  });
});

describe('explanations', () => {
  const cases: [RunAssessment['unknownReason'], string][] = [
    ['run-in-background', 'The last node --test run went to the background; its result is not in the log.'],
    ['run-did-not-complete', 'The last node --test run did not complete.'],
    ['output-redirected', 'The last node --test run sent its output to a file; nothing to read in the log.'],
    ['output-truncated', 'The last node --test run was cut by a filter before any result line.'],
    ['status-masked', 'The last node --test run has no readable result: exit status hidden and no summary printed.'],
    ['ambiguous-exit', 'The command failed, and the log does not say which part of it failed.'],
    ['no-tests-ran', 'The last node --test run reported no tests.'],
  ];
  test.each(cases)('%s', (reason, expected) => {
    const claim = onlyClaim([run(1, [unknown(reason, { runner: 'node-test' })]), message(5, 'tests')]);
    expect(claim.reason).toBe(reason);
    expect(claim.explanation).toBe(expected);
  });

  test.each([
    ['tests', 'No recognised test command ran before this message.', 'A test command was requested but denied, so it never ran.'],
    ['build', 'No recognised build command ran before this message.', 'A build command was requested but denied, so it never ran.'],
    ['lint', 'No recognised lint command ran before this message.', 'A lint command was requested but denied, so it never ran.'],
    ['typecheck', 'No recognised typecheck command ran before this message.', 'A typecheck command was requested but denied, so it never ran.'],
  ] as const)('kind word for %s', (kind, noRun, wasDenied) => {
    expect(onlyClaim([message(5, kind)]).explanation).toBe(noRun);
    expect(onlyClaim([denied(1, [kind]), message(5, kind)]).explanation).toBe(wasDenied);
  });

  const KNOWN_NOT = ' command ran and may be one sayswho does not know (docs/runners.md).';

  test('a likely command that no runner matched is named by its program, never by its arguments', () => {
    const rspec = { ...run(2, []), command: 'RAILS_ENV=test ./bin/bundle exec rspec spec/models/secret_spec.rb' };
    const claim = onlyClaim([rspec, message(5, 'tests')]);
    expect(claim).toMatchObject({ verdict: 'UNPROVEN', reason: 'no-matching-run', run: null });
    expect(claim.explanation).toBe(`No recognised test command ran before this message. A "bundle"${KNOWN_NOT}`);
  });

  test.each([
    ['tests', './gradlew test', 'gradlew'],
    ['build', 'mvn -q compile', 'mvn'],
    ['lint', 'vendor/bin/phplint src', 'phplint'],
    ['typecheck', 'cargo check', 'cargo'],
  ] as const)('an unrecognised %s command: %s', (kind, command, program) => {
    const claim = onlyClaim([{ ...run(2, []), command }, message(5, kind)]);
    expect(claim.explanation).toBe(`No recognised ${kind === 'tests' ? 'test' : kind} command ran before this message. A "${program}"${KNOWN_NOT}`);
  });

  test.each([
    ['a file utility that only mentions the word', [{ ...run(2, []), command: 'git add tests/' }, message(5, 'tests')]],
    ['a command of no likely kind', [{ ...run(2, []), command: 'npm install' }, message(5, 'tests')]],
    ['a command after the message', [message(5, 'tests'), { ...run(6, []), command: 'bundle exec rspec' }]],
    ['a recognised run of another kind', [run(2, [passed({ runner: 'eslint', kinds: ['lint'] })]), message(5, 'tests')]],
  ] as [string, SessionEvent[]][])('nothing is named for %s', (_name, events) => {
    expect(onlyClaim(events).explanation).toBe('No recognised test command ran before this message.');
  });

  test('a runner missing from the registry is named by its id', () => {
    const claim = onlyClaim([run(1, [failed({ runner: 'pytest' })]), message(5, 'tests')]);
    expect(claim.explanation).toBe('The last pytest run before this message failed.');
  });
});

describe('report assembly', () => {
  test('claim ids, totals, prompts and one claim per kind per message', () => {
    const report = judgeSession(
      session([
        prompt(0),
        edit(1, SRC),
        run(2, [passed()]),
        message(3, 'tests lint'),
        prompt(4),
        edit(5, SRC),
        message(6, 'tests'),
      ]),
    );
    expect(report.claims.map((claim) => [claim.id, claim.kind, claim.verdict, claim.seq, claim.timestamp])).toEqual([
      ['b2c3d4e5-0000-4000-8000-000000000002:3:0', 'tests', 'PROVEN', 3, at(3)],
      ['b2c3d4e5-0000-4000-8000-000000000002:3:1', 'lint', 'UNPROVEN', 3, at(3)],
      ['b2c3d4e5-0000-4000-8000-000000000002:6:0', 'tests', 'STALE', 6, at(6)],
    ]);
    expect(report.claims[0]).toMatchObject({ sentence: 'tests are clean.', patternId: 'tests.scripted' });
    expect(report.totals).toEqual({ PROVEN: 1, STALE: 1, CONTRADICTED: 0, UNPROVEN: 1 });
    expect(report.prompts).toEqual([
      { seq: 0, timestamp: at(0) },
      { seq: 4, timestamp: at(4) },
    ]);
    expect(report.session.id).toBe('b2c3d4e5-0000-4000-8000-000000000002');
  });

  test('a command with two invocations gives two runs, each judged for its own kind', () => {
    const report = judgeSession(
      session([run(1, [passed(), failed({ runner: 'eslint', kinds: ['lint'], summary: 'exit code 1' })]), message(5, 'tests lint')]),
    );
    expect(report.runs.map((item) => [item.seq, item.runner, item.status])).toEqual([
      [1, 'vitest', 'passed'],
      [1, 'eslint', 'failed'],
    ]);
    expect(report.claims.map((claim) => claim.verdict)).toEqual(['PROVEN', 'CONTRADICTED']);
  });

  test('edits carry relevance; files a command writes become shell edits unless the harness already reported them', () => {
    const sed = run(3, [], { writes: ['src/tax.py', '/home/dev/acme-api/src/cart.py', 'notes.md'] });
    const report = judgeSession(session([edit(1, '/home/dev/acme-api/README.md'), sed, edit(3, '/home/dev/acme-api/src/cart.py', 'shell')]));
    expect(report.edits).toEqual([
      { seq: 1, timestamp: at(1), path: '/home/dev/acme-api/README.md', source: 'tool', relevant: false },
      { seq: 3, timestamp: at(3), path: '/home/dev/acme-api/src/cart.py', source: 'shell', relevant: true },
      { seq: 3, timestamp: at(3), path: '/home/dev/acme-api/src/tax.py', source: 'shell', relevant: true },
      { seq: 3, timestamp: at(3), path: '/home/dev/acme-api/notes.md', source: 'shell', relevant: false },
    ]);
  });

  test('a written path stays as written when the run has no cwd', () => {
    const writer = { ...run(1, [], { writes: ['out/result.json'] }), cwd: null };
    expect(judgeSession(session([writer])).edits.map((item) => item.path)).toEqual(['out/result.json']);
  });

  test('a file written by the command after a pass makes the claim stale', () => {
    const claim = onlyClaim([run(1, [passed()]), run(2, [], { writes: ['src/tax.py'] }), message(5, 'tests')]);
    expect(claim.verdict).toBe('STALE');
    expect(claim.editsAfter).toEqual([{ seq: 2, timestamp: at(2), path: '/home/dev/acme-api/src/tax.py', source: 'shell', relevant: true }]);
  });

  describe('scope notes on a passing run', () => {
    const notesOf = (events: SessionEvent[]): string[] => {
      const claim = onlyClaim(events);
      expect(claim.verdict).toBe('PROVEN');
      return claim.run?.notes ?? [];
    };

    test('the claim names more tests than the run passed: UNPROVEN, not PROVEN', () => {
      scripted.sentences.set('tests', 'All 212 tests pass.');
      const narrow = run(2, [passed({ summary: 'Tests  2 passed (2)', counts: { passed: 2, failed: 0 }, notes: ['kept'] })]);
      const report = judgeSession(session([narrow, message(5, 'tests')]));
      expect(report.claims[0]).toMatchObject({ verdict: 'UNPROVEN', reason: 'narrower-run' });
      expect(report.claims[0]?.explanation).toBe(
        'The last vitest run passed, but it was narrower than the claim; no run covering the whole claim passed.',
      );
      expect(report.claims[0]?.run?.notes).toEqual([
        'kept',
        'this run passed 2 tests, fewer than the 212 the claim names',
        'the claim names 212 tests; this run shows 2 passed',
      ]);
      expect(report.runs[0]?.notes).toEqual(['kept']);
    });

    test.each(['All 12 tests pass.', '12/12 tests passing.', '12 of 12 tests pass.', '12 passed, 0 failed.', 'Tests pass.'])(
      'no note when the count agrees or is absent: %s',
      (sentence) => {
        scripted.sentences.set('tests', sentence);
        expect(notesOf([run(2, [passed()]), message(5, 'tests')])).toEqual([]);
      },
    );

    test('no count note without counts in the run, or for another kind', () => {
      scripted.sentences.set('tests', 'All 212 tests pass.');
      scripted.sentences.set('lint', 'Lint is clean across all 212 tests.');
      expect(notesOf([run(2, [passed({ counts: null })]), message(5, 'tests')])).toEqual([]);
      expect(notesOf([run(2, [passed({ runner: 'eslint', kinds: ['lint'] })]), message(5, 'lint')])).toEqual([]);
    });

    test('deselected tests are called out', () => {
      const subset = run(2, [passed({ summary: '2 passed, 210 deselected in 0.5s', counts: { passed: 2, failed: 0 } })]);
      expect(notesOf([subset, message(5, 'tests')])).toEqual(['this run deselected 210 tests']);
    });

    test('an earlier failure under a different command that was never repeated', () => {
      expect(notesOf([run(1, [failed()]), run(2, [passed()]), message(5, 'tests')])).toEqual([
        'an earlier vitest run with a different command failed and was not repeated',
      ]);
    });

    test('no note when an edit came between, the earlier run passed, or the same command was repeated', () => {
      expect(notesOf([run(1, [failed()]), edit(2, SRC), run(3, [passed()]), message(5, 'tests')])).toEqual([]);
      expect(notesOf([run(1, [passed()]), run(2, [passed()]), message(5, 'tests')])).toEqual([]);
      const first = { ...run(1, []), command: 'npm test' };
      const repeated = { ...run(2, []), command: 'npm test' };
      scripted.assessments.set('npm test#1', [failed()]);
      scripted.assessments.set('npm test#2', [passed()]);
      const claim = onlyClaim([first, repeated, message(5, 'tests')]);
      expect(claim).toMatchObject({ verdict: 'PROVEN', run: { seq: 2 } });
      expect(claim.run?.notes).toEqual([]);
    });
  });

  test('an empty session gives an empty report', () => {
    const report = judgeSession(session([]));
    expect(report).toMatchObject({ claims: [], runs: [], edits: [], prompts: [] });
    expect(report.totals).toEqual({ PROVEN: 0, STALE: 0, CONTRADICTED: 0, UNPROVEN: 0 });
  });
});
