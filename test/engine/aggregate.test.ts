import { describe, expect, test } from 'vitest';
import { aggregate } from '../../src/aggregate.js';
import { CLAIM_KINDS, UNPROVEN_REASONS, VERDICTS } from '../../src/types.js';
import type { ClaimKind, JudgedClaim, ReasonCode, SessionReport, Verdict } from '../../src/types.js';

function claim(kind: ClaimKind, verdict: Verdict, reason: ReasonCode): JudgedClaim {
  return {
    id: `s:1:0`,
    kind,
    sentence: `${kind} are clean.`,
    patternId: `${kind}.scripted`,
    seq: 1,
    timestamp: null,
    verdict,
    reason,
    explanation: '',
    run: null,
    editsAfter: [],
  };
}

function report(id: string, startedAt: string | null, claims: JudgedClaim[]): SessionReport {
  const totals = { PROVEN: 0, STALE: 0, CONTRADICTED: 0, UNPROVEN: 0 };
  for (const item of claims) totals[item.verdict] += 1;
  return {
    session: {
      id,
      path: `/home/dev/.claude/projects/-home-dev-acme-api/${id}.jsonl`,
      harness: 'claude-code',
      cwd: '/home/dev/acme-api',
      title: `Session ${id}`,
      versions: ['2.1.341'],
      startedAt,
      endedAt: startedAt,
      lineCount: 10,
      skippedLines: 0,
    },
    claims,
    runs: [],
    edits: [],
    prompts: [],
    totals,
  };
}

describe('aggregate', () => {
  test('no sessions: every table is present and zero-filled', () => {
    const card = aggregate([]);
    expect(card).toMatchObject({ sessionsScanned: 0, sessionsWithClaims: 0, unreadable: [], claims: 0, sessions: [] });
    expect(card.totals).toEqual({ PROVEN: 0, STALE: 0, CONTRADICTED: 0, UNPROVEN: 0 });
    expect(Object.keys(card.byKind)).toEqual([...CLAIM_KINDS]);
    for (const kind of CLAIM_KINDS) expect(card.byKind[kind]).toEqual({ PROVEN: 0, STALE: 0, CONTRADICTED: 0, UNPROVEN: 0 });
    expect(Object.keys(card.unprovenReasons)).toEqual([...UNPROVEN_REASONS]);
    expect(Object.values(card.unprovenReasons)).toEqual(UNPROVEN_REASONS.map(() => 0));
    expect(Object.keys(card.totals)).toEqual([...VERDICTS]);
  });

  test('key order follows the ReportCard declaration', () => {
    expect(Object.keys(aggregate([]))).toEqual([
      'sessionsScanned',
      'sessionsWithClaims',
      'unreadable',
      'claims',
      'totals',
      'byKind',
      'unprovenReasons',
      'sessions',
    ]);
  });

  test('counts verdicts by kind and unproven claims by reason', () => {
    const card = aggregate(
      [
        report('a', '2026-12-12T09:02:00.000Z', [claim('tests', 'PROVEN', 'passing-run-after-last-edit')]),
        report('b', '2026-12-12T09:14:00.000Z', [
          claim('tests', 'STALE', 'edits-after-passing-run'),
          claim('lint', 'UNPROVEN', 'no-matching-run'),
        ]),
        report('c', '2026-12-12T09:30:00.000Z', [
          claim('build', 'PROVEN', 'passing-run-after-last-edit'),
          claim('tests', 'CONTRADICTED', 'last-run-failed'),
        ]),
        report('d', '2026-12-12T09:40:00.000Z', [
          claim('typecheck', 'UNPROVEN', 'status-masked'),
          claim('lint', 'UNPROVEN', 'status-masked'),
        ]),
        report('e', '2026-12-12T09:50:00.000Z', []),
      ],
      [{ path: '/home/dev/.claude/projects/-home-dev-acme-api/f.jsonl', message: 'cannot read f.jsonl: EACCES' }],
    );
    expect(card.sessionsScanned).toBe(6);
    expect(card.sessionsWithClaims).toBe(4);
    expect(card.claims).toBe(7);
    expect(card.totals).toEqual({ PROVEN: 2, STALE: 1, CONTRADICTED: 1, UNPROVEN: 3 });
    expect(card.byKind).toEqual({
      tests: { PROVEN: 1, STALE: 1, CONTRADICTED: 1, UNPROVEN: 0 },
      build: { PROVEN: 1, STALE: 0, CONTRADICTED: 0, UNPROVEN: 0 },
      lint: { PROVEN: 0, STALE: 0, CONTRADICTED: 0, UNPROVEN: 2 },
      typecheck: { PROVEN: 0, STALE: 0, CONTRADICTED: 0, UNPROVEN: 1 },
    });
    expect(card.unprovenReasons['status-masked']).toBe(2);
    expect(card.unprovenReasons['no-matching-run']).toBe(1);
    expect(Object.values(card.unprovenReasons).reduce((sum, count) => sum + count, 0)).toBe(card.totals.UNPROVEN);
    expect(card.unreadable).toEqual([{ path: '/home/dev/.claude/projects/-home-dev-acme-api/f.jsonl', message: 'cannot read f.jsonl: EACCES' }]);
  });

  test('sessions: only those with claims, newest first, no start time last, then by id', () => {
    const one = [claim('tests', 'PROVEN', 'passing-run-after-last-edit')];
    const card = aggregate([
      report('old', '2026-12-10T08:00:00.000Z', one),
      report('untimed-b', null, one),
      report('silent', '2026-12-13T08:00:00.000Z', []),
      report('new', '2026-12-12T08:00:00Z', one),
      report('untimed-a', null, one),
      report('twin-b', '2026-12-11T08:00:00.000Z', one),
      report('twin-a', '2026-12-11T08:00:00.000Z', one),
    ]);
    expect(card.sessions.map((item) => item.id)).toEqual(['new', 'twin-a', 'twin-b', 'old', 'untimed-a', 'untimed-b']);
    expect(card.sessions[0]).toEqual({
      id: 'new',
      title: 'Session new',
      startedAt: '2026-12-12T08:00:00Z',
      totals: { PROVEN: 1, STALE: 0, CONTRADICTED: 0, UNPROVEN: 0 },
    });
  });

  test('does not mutate or alias its inputs', () => {
    const input = report('a', '2026-12-12T09:02:00.000Z', [claim('tests', 'PROVEN', 'passing-run-after-last-edit')]);
    const unreadable = [{ path: '/x.jsonl', message: 'cannot read' }];
    const card = aggregate([input], unreadable);
    card.sessions[0]!.totals.PROVEN = 99;
    card.unreadable.pop();
    expect(input.totals.PROVEN).toBe(1);
    expect(unreadable).toHaveLength(1);
  });
});
