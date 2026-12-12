# Recognised runners

A shell command counts as evidence when sayswho recognises the tool it runs. Before matching, wrappers are
removed (`VAR=value`, `time`, `nice`, `command`, `exec`, `sudo`, `env`, `timeout`, `xvfb-run`, `npx`, `bunx`,
`pnpm exec`, `pnpm dlx`, `yarn exec`, `yarn dlx`, `uv run`, `poetry run`, `pipenv run`, `python -m`) and a
leading directory is stripped from the program name, so `./node_modules/.bin/vitest` is `vitest`.

**Verified** means the output parser is tested against output captured from the real tool (the captures are
in `fixtures/runner-output/`). **Unverified** parsers are written from the tool's documented output format and
tested only against samples transcribed from that documentation; treat their results with more care and please
send a correction if you see one misread.

A project-local wrapper script (`scripts/verify.sh`, `./check`, `bash tools/ci.sh`, `just check`) is not a
runner, but its output is kept wherever it sits in the command line (`cd /repo && scripts/verify.sh | tail`):
a result line it prints after later edits makes the claim `UNPROVEN` (`unrecognised-later-run`), not `STALE`.

| Runner | Matches | Evidence for | Parser |
|---|---|---|---|
| vitest | `vitest` (not `vitest bench`, `vitest init`) | tests | verified (5.1.2) |
| jest | `jest` | tests | unverified |
| node --test | `node` with a `--test` argument | tests | verified (Node 24) |
| pytest | `pytest`, `py.test` | tests | verified (9.0.2) |
| unittest | `python -m unittest` | tests | verified (Python 3.12) |
| go test | `go test` | tests | verified (Go 1.22) |
| cargo test | `cargo test`, `cargo nextest` | tests | unverified |
| bun test | `bun test` | tests | unverified |
| tsc | `tsc`, `vue-tsc` | typecheck, and build when `--noEmit` is absent | verified (6.0.3) |
| mypy | `mypy` | typecheck | verified |
| pyright | `pyright`, `basedpyright` | typecheck | verified (1.1.408) |
| eslint | `eslint` | lint | verified (10.17.0) |
| ruff | `ruff check`, `ruff .`, `ruff format --check` | lint | verified (0.15.4) |
| biome | `biome check`, `biome lint`, `biome ci` | lint | unverified |
| go vet | `go vet`, `golangci-lint run` | lint | `go vet` verified, `golangci-lint` unverified |
| cargo build | `cargo build`, `cargo check` | build | unverified |
| go build | `go build` | build | unverified |
| vite build | `vite build` | build | unverified |
| package script | `npm test`, `npm run <script>`, `pnpm <script>`, `yarn <script>`, `bun run <script>` | by script name | through the parsers above |
| make | `make [targets]` | by target name; no target means build | through the parsers above |

## Package scripts and make targets

The script or target name is split into words at `:`, `-`, `_`, `.` and `/`:

| Words in the name | Evidence for |
|---|---|
| `test`, `tests`, `spec`, `specs`, `unit`, `e2e`, `coverage`, `cov`, `vitest`, `jest`, `pytest` | tests |
| `build`, `compile`, `bundle`, `dist` | build |
| `lint`, `eslint`, `ruff`, `biome`, `clippy`, `vet`, `stylecheck` | lint |
| `typecheck`, `tsc`, `types`, `typings`, `mypy`, `pyright`, or both `type` and `check` | typecheck |

A name can give several kinds (`lint:types`). A catch-all name made only of `check`, `ci`, `verify`,
`validate`, `all`, `precommit`, `prepush`, `qa`, `preflight`, `checks` gives no kind by itself: the kinds come
from whichever tool summaries appear in its output. Any other script (`npm run dev`) is not a runner.
Package-manager built-ins such as `install`, `add` and `publish` are never treated as scripts.

## How a result is read

The result line a tool prints is the primary evidence; the exit status is used only when nothing hides it.

| Runner | Passed when the output has | Failed when the output has |
|---|---|---|
| vitest | a `Tests  N passed (N)` line with no `failed` | `N failed` on the `Tests` or `Test Files` line, or an `Errors` line |
| jest | `Tests: … N passed, N total` with no `failed` | `N failed` on that line |
| node --test | `pass N` with N > 0, `fail 0` and no cancelled tests | `fail N` or `cancelled N` above zero |
| pytest | a final summary with `passed` and neither `failed` nor `error` | `failed` or `error` in the final summary |
| unittest | `Ran N tests` followed by `OK` | `FAILED (` after `Ran N tests` |
| go test | an `ok  <package>` line and no `FAIL` line, with the output not filtered | a `FAIL` or `--- FAIL:` line |
| cargo test | every `test result:` line says `ok`, with the output not filtered | a `FAILED` result or `error: test failed` |
| bun test | `N pass` and `0 fail` | `N fail` above zero |
| tsc | nothing (it is silent on success) | an `error TSnnnn:` line |
| mypy | `Success: no issues found` | `Found N errors` |
| pyright | `0 errors, …` | a non-zero error count |
| eslint | a summary with 0 errors (warnings only); otherwise nothing | a summary with errors |
| ruff | `All checks passed!` | `Found N errors` |
| biome | `Checked N files … No fixes applied.` | `Found N errors.` |
| go vet, go build | nothing | a `file.go:line:` diagnostic |
| cargo build | `Finished` | `error:` or `could not compile` |
| vite build | `✓ built in …` | `error during build`, `Build failed` |

A tests run that reports zero tests is not a pass (`no-tests-ran`).

When there is no result line, the exit status decides, but only if the shell reported the runner's own status.
A pipe without `set -o pipefail`, `|| …`, `; …` and `&` hide it, and the run is then `unknown`. Tools that are
silent on success (`tsc`, `eslint`, `go vet`, `go build`) can therefore only be read as passed when they run
unpiped. See [verdicts.md](verdicts.md) for what `unknown` leads to.

## Asking for a runner

Open a "Runner request" issue with the command line and a sample of the tool's passing and failing output with
project names replaced. A parser is marked verified only once its fixtures come from the real tool.
