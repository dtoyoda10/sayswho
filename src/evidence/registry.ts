import type { ClaimKind, RunnerId, RunnerSpec } from '../types.js';

/** One entry per RunnerId, in RUNNER_IDS order. */
export const RUNNERS: readonly RunnerSpec[] = [
  { id: 'vitest', label: 'vitest', kinds: ['tests'], verified: true },
  { id: 'jest', label: 'jest', kinds: ['tests'], verified: false },
  { id: 'node-test', label: 'node --test', kinds: ['tests'], verified: true },
  { id: 'pytest', label: 'pytest', kinds: ['tests'], verified: true },
  { id: 'unittest', label: 'unittest', kinds: ['tests'], verified: true },
  { id: 'go-test', label: 'go test', kinds: ['tests'], verified: true },
  { id: 'cargo-test', label: 'cargo test', kinds: ['tests'], verified: false },
  { id: 'bun-test', label: 'bun test', kinds: ['tests'], verified: false },
  { id: 'tsc', label: 'tsc', kinds: ['typecheck', 'build'], verified: true },
  { id: 'mypy', label: 'mypy', kinds: ['typecheck'], verified: true },
  { id: 'pyright', label: 'pyright', kinds: ['typecheck'], verified: true },
  { id: 'eslint', label: 'eslint', kinds: ['lint'], verified: true },
  { id: 'ruff', label: 'ruff', kinds: ['lint'], verified: true },
  { id: 'biome', label: 'biome', kinds: ['lint'], verified: false },
  // Verified for `go vet` only; the golangci-lint output shape is taken from its documentation.
  { id: 'go-lint', label: 'go vet', kinds: ['lint'], verified: true },
  { id: 'cargo-build', label: 'cargo build', kinds: ['build'], verified: false },
  { id: 'go-build', label: 'go build', kinds: ['build'], verified: false },
  { id: 'vite-build', label: 'vite build', kinds: ['build'], verified: false },
  // Wrappers: their kinds come from the script or target name, their result from the underlying tool's parser.
  { id: 'script', label: 'package script', kinds: [], verified: true },
  { id: 'make', label: 'make', kinds: [], verified: true },
];

const SPEC_BY_ID = new Map<RunnerId, RunnerSpec>(RUNNERS.map((spec) => [spec.id, spec]));

export function runnerKinds(id: RunnerId): readonly ClaimKind[] {
  return SPEC_BY_ID.get(id)?.kinds ?? [];
}

const KIND_WORDS: Record<ClaimKind, ReadonlySet<string>> = {
  tests: new Set(['test', 'tests', 'spec', 'specs', 'unit', 'e2e', 'coverage', 'cov', 'vitest', 'jest', 'pytest']),
  build: new Set(['build', 'compile', 'bundle', 'dist']),
  lint: new Set(['lint', 'eslint', 'ruff', 'biome', 'clippy', 'vet', 'stylecheck']),
  typecheck: new Set(['typecheck', 'tsc', 'types', 'typings', 'mypy', 'pyright']),
};

const UMBRELLA_WORDS = new Set([
  'check',
  'ci',
  'verify',
  'validate',
  'all',
  'precommit',
  'prepush',
  'qa',
  'preflight',
  'checks',
]);

export interface NameKinds {
  kinds: ClaimKind[];
  /** The name says "run the checks" without saying which: the output decides. */
  fromOutput: boolean;
}

/** Maps a package script or make target name to claim kinds; null when the name is not a check at all. */
export function kindsForName(name: string): NameKinds | null {
  const words = name
    .toLowerCase()
    .split(/[:\-_./]/)
    .filter((word) => word !== '');
  if (words.length === 0) return null;
  const kinds: ClaimKind[] = [];
  for (const kind of ['tests', 'build', 'lint', 'typecheck'] as const) {
    const named = words.some((word) => KIND_WORDS[kind].has(word));
    const typePlusCheck = kind === 'typecheck' && words.includes('type') && words.includes('check');
    if (named || typePlusCheck) kinds.push(kind);
  }
  if (kinds.length > 0) return { kinds, fromOutput: false };
  if (words.every((word) => UMBRELLA_WORDS.has(word))) return { kinds: [], fromOutput: true };
  return null;
}
