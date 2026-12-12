import { describe, expect, it } from 'vitest';
import { analyzeCommand, isRunnerCommand } from '../../src/evidence/command.js';
import { kindsForName, RUNNERS } from '../../src/evidence/registry.js';
import { RUNNER_IDS } from '../../src/types.js';

const one = (command: string) => {
  const { invocations } = analyzeCommand(command);
  expect(invocations, command).toHaveLength(1);
  return invocations[0]!;
};

describe('RUNNERS', () => {
  it('has exactly one spec per RUNNER_IDS entry, in order', () => {
    expect(RUNNERS).toHaveLength(20);
    expect(RUNNERS.map((spec) => spec.id)).toEqual([...RUNNER_IDS]);
  });

  it('marks parsers without captured output as unverified', () => {
    const unverified = RUNNERS.filter((spec) => !spec.verified).map((spec) => spec.id);
    expect(unverified).toEqual(['jest', 'cargo-test', 'bun-test', 'biome', 'cargo-build', 'go-build', 'vite-build']);
  });
});

describe('registry matching', () => {
  it.each([
    ['vitest run', 'vitest', ['tests']],
    ['jest --ci', 'jest', ['tests']],
    ['node --test test/', 'node-test', ['tests']],
    ['pytest -q', 'pytest', ['tests']],
    ['py.test tests', 'pytest', ['tests']],
    ['python -m unittest discover', 'unittest', ['tests']],
    ['go test ./...', 'go-test', ['tests']],
    ['cargo test', 'cargo-test', ['tests']],
    ['cargo nextest run', 'cargo-test', ['tests']],
    ['bun test', 'bun-test', ['tests']],
    ['tsc --noEmit', 'tsc', ['typecheck']],
    ['tsc -p .', 'tsc', ['typecheck', 'build']],
    ['vue-tsc --noEmit', 'tsc', ['typecheck']],
    ['mypy src', 'mypy', ['typecheck']],
    ['pyright', 'pyright', ['typecheck']],
    ['basedpyright src', 'pyright', ['typecheck']],
    ['eslint .', 'eslint', ['lint']],
    ['ruff check .', 'ruff', ['lint']],
    ['ruff .', 'ruff', ['lint']],
    ['ruff format --check .', 'ruff', ['lint']],
    ['biome ci', 'biome', ['lint']],
    ['go vet ./...', 'go-lint', ['lint']],
    ['golangci-lint run', 'go-lint', ['lint']],
    ['cargo build --release', 'cargo-build', ['build']],
    ['cargo check', 'cargo-build', ['build']],
    ['go build ./...', 'go-build', ['build']],
    ['vite build', 'vite-build', ['build']],
    ['npm test', 'script', ['tests']],
    ['npm t', 'script', ['tests']],
    ['npm run build', 'script', ['build']],
    ['npm run-script lint', 'script', ['lint']],
    ['npm --prefix web run test:unit', 'script', ['tests']],
    ['pnpm typecheck', 'script', ['typecheck']],
    ['pnpm run lint', 'script', ['lint']],
    ['yarn test', 'script', ['tests']],
    ['yarn build', 'script', ['build']],
    ['bun run test', 'script', ['tests']],
    ['make', 'make', ['build']],
    ['make -C api -j 4 test lint', 'make', ['tests', 'lint']],
    ['make CFLAGS=-O2 build', 'make', ['build']],
  ])('%s -> %s %j', (command, runner, kinds) => {
    const invocation = one(command);
    expect(invocation.runner).toBe(runner);
    expect(invocation.kinds).toEqual(kinds);
    expect(invocation.kindsFromOutput).toBe(false);
  });

  it.each([
    'vitest bench',
    'vitest init',
    'node server.js',
    'ruff format .',
    'biome format',
    'go run .',
    'cargo run',
    'vite',
    'npm install',
    'npm run dev',
    'npm start',
    'pnpm install',
    'yarn add left-pad',
    'make clean',
    'tsc --version',
    'echo "npm test"',
    'grep -r vitest src',
    'git commit -m "tests pass"',
    'cat <<EOF\nnpm test\nEOF',
    '# npm test',
    'echo $(npm test)',
    '',
  ])('%j is not a runner invocation', (command) => {
    expect(analyzeCommand(command).invocations).toEqual([]);
    expect(isRunnerCommand(command)).toBe(false);
  });

  it('takes kinds from the output for umbrella names', () => {
    expect(one('npm run check')).toMatchObject({ runner: 'script', kinds: [], kindsFromOutput: true });
    expect(one('make ci')).toMatchObject({ runner: 'make', kinds: [], kindsFromOutput: true });
  });

  it('maps script and target names to kinds', () => {
    expect(kindsForName('test:unit')?.kinds).toEqual(['tests']);
    expect(kindsForName('type-check')?.kinds).toEqual(['typecheck']);
    expect(kindsForName('lint_and_test')?.kinds).toEqual(['tests', 'lint']);
    expect(kindsForName('build.prod')?.kinds).toEqual(['build']);
    expect(kindsForName('ci/verify')).toEqual({ kinds: [], fromOutput: true });
    expect(kindsForName('dev')).toBeNull();
    expect(kindsForName('format:check')).toBeNull();
  });
});

describe('wrapper stripping', () => {
  it.each([
    ['CI=1 FORCE_COLOR=0 vitest run', 'vitest'],
    ['time npm test', 'script'],
    ['time -p npm test', 'script'],
    ['npx -p typescript tsc --noEmit', 'tsc'],
    ['env -u CI npm test', 'script'],
    ['nice -n 10 pytest', 'pytest'],
    ['command pytest', 'pytest'],
    ['exec vitest run', 'vitest'],
    ['sudo -E make test', 'make'],
    ['env NODE_ENV=test npx jest', 'jest'],
    ['timeout 120 npx vitest run', 'vitest'],
    ['timeout -k 5 --signal=KILL 2m pytest -x', 'pytest'],
    ['xvfb-run -a npm test', 'script'],
    ['npx --yes vitest run', 'vitest'],
    ['npx --no-install tsc --noEmit', 'tsc'],
    ['bunx eslint .', 'eslint'],
    ['pnpm exec vitest run', 'vitest'],
    ['pnpm dlx eslint .', 'eslint'],
    ['yarn exec jest', 'jest'],
    ['yarn dlx vitest run', 'vitest'],
    ['uv run pytest', 'pytest'],
    ['poetry run mypy .', 'mypy'],
    ['pipenv run pytest', 'pytest'],
    ['python -m pytest', 'pytest'],
    ['python3 -m unittest', 'unittest'],
    ['py -m mypy src', 'mypy'],
    ['./node_modules/.bin/vitest run', 'vitest'],
    ['.venv/bin/python -m pytest -q', 'pytest'],
    ['npx @biomejs/biome check .', 'biome'],
    ['if npm test; then echo ok; fi', 'script'],
  ])('%s -> %s', (command, runner) => {
    expect(one(command).runner).toBe(runner);
  });
});

describe('segmentation, masks and filters', () => {
  it('finds the runner behind cd && and keeps the segment as written', () => {
    const invocation = one('cd packages/api && npx vitest run 2>&1 | tail -5');
    expect(invocation).toMatchObject({
      runner: 'vitest',
      segment: 'npx vitest run 2>&1',
      masks: ['pipe'],
      filters: ['tail'],
      outputRedirected: false,
    });
  });

  it.each([
    ['npm test', [], []],
    ['npm test && echo done', [], []],
    ['cd api && npm test', [], []],
    ['npm test | tail -5', ['pipe'], ['tail']],
    ['npm test 2>&1 | grep -E "pass|fail" | head -3', ['pipe'], ['grep', 'head']],
    ['npm test | rg fail', ['pipe'], ['grep']],
    ['npm test | tee out.log', ['pipe'], ['other']],
    ['npm test | constructor', ['pipe'], ['other']],
    ['npm test |& tail -2', ['pipe'], ['tail']],
    ['npm test || true', ['or-fallback'], []],
    ['npm test || echo "failed"', ['or-fallback'], []],
    ['npm test; echo $?', ['semicolon'], []],
    ['npm test\necho done', ['semicolon'], []],
    ['npm test;', [], []],
    ['npm test &', ['background'], []],
    ['npm test | tail -5; echo done', ['pipe', 'semicolon'], ['tail']],
    ['npm test && echo ok', [], []],
    ['npm test && echo ok; echo done', ['semicolon'], []],
    ['npm test && git status --short | head -3; echo done', ['semicolon'], []],
    ['npm test && echo ok || echo failed', ['or-fallback'], []],
    ['npm test && echo ok &', ['background'], []],
    ['npm test && (cd web; ls)', [], []],
    ['npm test && (cd web; ls); echo done', ['semicolon'], []],
    ['(npm test && echo ok); echo done', ['semicolon'], []],
    ['(npm test && echo ok; echo done)', ['semicolon'], []],
    ['npm test 2>&1 | tail -5 || true', ['pipe', 'or-fallback'], ['tail']],
    ['set -o pipefail; npm test | tail -5', [], ['tail']],
    ['set -euo pipefail && npm test | tail -5', [], ['tail']],
    ['(cd api && npm test) | tail -5', ['pipe'], ['tail']],
    ['{ npm test; } 2>&1 | tail -5', ['pipe'], ['tail']],
    ['npm test \\\n  --silent | tail -5', ['pipe'], ['tail']],
  ])('%j -> masks %j filters %j', (command, masks, filters) => {
    const invocation = one(command);
    expect(invocation.masks).toEqual(masks);
    expect(invocation.filters).toEqual(filters);
  });

  it('does not split inside quotes, substitutions or comments', () => {
    expect(one('npm test -- --grep "a | b && c; d"').masks).toEqual([]);
    expect(one("pytest -k 'slow or fast' # | tail").masks).toEqual([]);
    expect(one('pytest "$(git diff --name-only | head -1)"').masks).toEqual([]);
    expect(one('pytest `ls tests | head -1`').masks).toEqual([]);
  });

  it('reports each invocation of a compound command', () => {
    const { invocations } = analyzeCommand('npm run lint && npm run typecheck && npm test 2>&1 | tail -3');
    expect(invocations.map((i) => [i.kinds, i.masks])).toEqual([
      [['lint'], []],
      [['typecheck'], []],
      [['tests'], ['pipe']],
    ]);
  });

  it.each([
    ['npm test > out.txt', true],
    ['npm test >> out.txt 2>&1', true],
    ['npm test 1> out.txt', true],
    ['npm test &> /dev/null', true],
    ['npm test > /dev/null', true],
    ['npm test 2>&1 | tail -5 > out.txt', true],
    ['(npm test) > out.txt', true],
    ['npm test 2> err.txt', false],
    ['npm test 2>&1', false],
    ['npm test 2>/dev/null', false],
    ['npm test >&2', false],
    ['npm test | tee out.txt', false],
  ])('%s -> outputRedirected %s', (command, expected) => {
    expect(one(command).outputRedirected).toBe(expected);
  });
});

describe('writes', () => {
  it.each([
    ["sed -i 's/0.2/0.21/' src/tax.py", ['src/tax.py']],
    ["sed -i.bak -e 's/a/b/' -e 's/c/d/' a.ts b.ts", ['a.ts', 'b.ts']],
    ["sed -i '' 's/a/b/' mac.ts", ['mac.ts']],
    ["sed --in-place 's/a/b/' x.py", ['x.py']],
    ["sed -n '1,5p' src/tax.py", []],
    ["perl -pi -e 's/a/b/' lib/a.pm lib/b.pm", ['lib/a.pm', 'lib/b.pm']],
    ["perl -i.bak -pe 's/a/b/' c.pl", ['c.pl']],
    ["perl -ne 'print' c.pl", []],
    ['echo hi | tee -a notes.log other.log', ['notes.log', 'other.log']],
    ['echo "export const a = 1" > src/a.ts', ['src/a.ts']],
    ['cat part >> "src/my file.ts"', ['src/my file.ts']],
    ['npm test > /dev/null 2>&1', []],
    ['npm test 2> err.log', []],
    ['echo x >&2', []],
    ['cat <<EOF > src/gen.ts\nexport const a = 1 > 0;\nEOF', ['src/gen.ts']],
    ['echo a > x.ts; echo b > x.ts', ['x.ts']],
    ['cat src/a.ts', []],
    ['node scripts/probe.mjs > "$OUT/steps.json"', []],
    ['echo x > ${TMPDIR}/a.ts; echo y | tee "$(mktemp)" src/b.ts', ['src/b.ts']],
  ])('%j -> %j', (command, writes) => {
    expect(analyzeCommand(command).writes).toEqual(writes);
  });
});

describe('robustness', () => {
  it.each(['"unterminated', "it's", '$(', '((', '))', '| | |', '>', '<<', '\\', '{', '}', '`', '&&&&', ';;;', 'constructor run x', 'npm test | constructor', '__proto__ toString'])(
    'never throws on %j',
    (command) => {
      expect(() => analyzeCommand(command)).not.toThrow();
      expect(() => isRunnerCommand(command)).not.toThrow();
    },
  );
});

describe('commands that run no checks', () => {
  it.each([
    'pytest --collect-only -q',
    'pytest --co',
    'pytest --version',
    'pytest --fixtures',
    'python -m pytest --markers',
    'cargo test --no-run',
    'cargo nextest list',
    'npx vitest list',
    'npx vitest --version',
    'npx jest --listTests',
    'npx jest --showConfig',
    'go test -list . ./...',
    'go test -c ./pkg',
    'eslint --version',
    'eslint --print-config src/a.ts',
    'ruff check --show-settings',
    'mypy --help',
    'make --version',
    'node scripts/gen.js --test',
    'node -e "run()" --test',
  ])('%s is not evidence', (command) => {
    expect(analyzeCommand(command).invocations).toEqual([]);
  });

  it.each(['node --test', 'node --import tsx --test test/a.test.ts', 'node --test-reporter spec --test', 'cargo nextest run'])(
    '%s still is',
    (command) => {
      expect(one(command).kinds).toEqual(['tests']);
    },
  );
});

describe('commands that change the working tree', () => {
  it.each([
    ['git checkout -- src/a.ts', ['.']],
    ['git checkout main', ['.']],
    ['git restore src/a.ts', ['.']],
    ['git stash', ['.']],
    ['git stash pop', ['.']],
    ['git -C packages/a stash apply', ['.']],
    ['git apply fix.patch', ['.']],
    ['git reset --hard HEAD~1', ['.']],
    ['git pull --rebase', ['.']],
    ['git cherry-pick abc123', ['.']],
    ['git rm src/old.ts', ['src/old.ts']],
    ['mv src/a.ts src/b.ts', ['src/a.ts', 'src/b.ts']],
    ['rm -f src/a.ts', ['src/a.ts']],
    ['cp /tmp/new.ts src/a.ts', ['src/a.ts']],
    ['npx prettier --write src', ['src']],
    ['npx eslint --fix .', ['.']],
    ['ruff check --fix .', ['.']],
    ['ruff format', ['.']],
    ['npm install lodash', ['package.json']],
    ['pnpm add -D vitest', ['package.json']],
    ['yarn remove lodash', ['package.json']],
  ])('%s writes %j', (command, writes) => {
    expect(analyzeCommand(command).writes).toEqual(writes);
  });

  it.each([
    'git status',
    'git diff',
    'git checkout -b feature',
    'git switch -c feature',
    'git stash list',
    'git stash show -p',
    'git apply --check fix.patch',
    'git reset HEAD~1',
    'git restore --staged src/a.ts',
    'git rm --cached src/a.ts',
    'git clean -n',
    'git commit -m "fix"',
    'rm -rf dist',
    'rm -rf node_modules/',
    'npx prettier --check src',
    'npx eslint .',
    'ruff check .',
    'ruff format --check',
    'npm install',
    'npm ci',
  ])('%s writes nothing', (command) => {
    expect(analyzeCommand(command).writes).toEqual([]);
  });
});
