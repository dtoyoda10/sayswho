import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import { analyzeFile } from '../../src/pipeline.js';

/**
 * Synthetic reproductions (invented project acme-api) of the verdict errors found by the pre-release audit.
 * Each row is the verdict the log supports; before the fixes most of these came out STALE or CONTRADICTED.
 */
const CASES: [file: string, verdict: string, reason: string][] = [
  ['same-command-rerun-keeps-first-failure', 'PROVEN', 'passing-run-after-last-edit'],
  ['failed-script-then-fix-and-filtered-rerun', 'UNPROVEN', 'edits-after-failed-run'],
  ['same-command-edit-and-truncated-rerun', 'UNPROVEN', 'output-truncated'],
  ['own-edit-notice-after-run', 'PROVEN', 'passing-run-after-last-edit'],
  ['cd-to-scratch-then-rm-relative', 'PROVEN', 'passing-run-after-last-edit'],
  ['remove-build-output-dir', 'PROVEN', 'passing-run-after-last-edit'],
  ['git-switch-counts-as-edit', 'UNPROVEN', 'working-tree-changed'],
  ['python-interpreter-flag-before-m', 'PROVEN', 'passing-run-after-last-edit'],
  ['wrapper-script-run', 'UNPROVEN', 'unrecognised-later-run'],
  ['partial-run-proves-all-tests', 'UNPROVEN', 'narrower-run'],
  // Second pass over the verdicts that were still STALE.
  ['wrapper-script-after-cd', 'UNPROVEN', 'unrecognised-later-run'],
  ['variable-path-after-cd', 'PROVEN', 'passing-run-after-last-edit'],
  ['own-edit-notices-beyond-named', 'PROVEN', 'passing-run-after-last-edit'],
  ['remove-data-directory', 'UNPROVEN', 'working-tree-changed'],
  ['remove-egg-info-dir', 'PROVEN', 'passing-run-after-last-edit'],
  ['scratch-file-outside-project', 'PROVEN', 'passing-run-after-last-edit'],
  ['edit-in-other-checked-directory', 'STALE', 'edits-after-passing-run'],
  // Known misses, kept so that a change in either direction is noticed: both are UNPROVEN where PROVEN is right.
  ['and-chain-proves-earlier-exit', 'UNPROVEN', 'status-masked'],
  ['next-build-not-a-build', 'UNPROVEN', 'no-matching-run'],
];

test.each(CASES)('audit reproduction %s is %s (%s)', async (file, verdict, reason) => {
  const path = fileURLToPath(new URL(`../../fixtures/audit/${file}.jsonl`, import.meta.url));
  const report = await analyzeFile(path, 'claude-code');
  expect(report.claims.map((claim) => [claim.verdict, claim.reason])).toEqual([[verdict, reason]]);
});
