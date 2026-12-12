# Captured runner output

Every file here is the combined stdout and stderr of a real tool run in a throwaway project
(a few tiny source files with deliberate failures). The parsers in
`src/evidence/parsers.ts` are tested against these files. The project directory was replaced by
`/home/dev/acme-api`; nothing else was edited. Timings differ from run to run.

## Tool versions

- vitest: vitest/5.1.2 linux-x64 node-v24.22.0
- node: v24.22.0
- tsc: Version 6.0.3
- eslint: v10.17.0
- pytest: pytest 9.0.2
- python (unittest): Python 3.12.3
- ruff: ruff 0.15.4
- mypy: mypy 1.19.1 (compiled: yes)
- pyright: pyright 1.1.408
- go (go test, go vet): go1.22.2 linux/amd64

## Commands

Exit is the shell status of the whole command line, so it is 0 for every `| tail -5` case.

| File | Directory | Command | Exit |
|---|---|---|---|
| `vitest/pass.txt` | `js` | `vitest run test/v-ok.test.ts` | 0 |
| `vitest/fail.txt` | `js` | `vitest run` | 1 |
| `vitest/pass-tail.txt` | `js` | `vitest run test/v-ok.test.ts 2>&1 \| tail -5` | 0 |
| `vitest/fail-tail.txt` | `js` | `vitest run 2>&1 \| tail -5` | 0 |
| `node-test/pass.txt` | `js` | `node --test test/ok.test.mjs` | 0 |
| `node-test/fail.txt` | `js` | `node --test test/ok.test.mjs test/bad.test.mjs` | 1 |
| `node-test/pass-tail.txt` | `js` | `node --test test/ok.test.mjs 2>&1 \| tail -5` | 0 |
| `node-test/fail-tail.txt` | `js` | `node --test test/ok.test.mjs test/bad.test.mjs 2>&1 \| tail -5` | 0 |
| `tsc/pass.txt` | `js` | `tsc --noEmit ok.ts` | 0 |
| `tsc/fail.txt` | `js` | `tsc --noEmit bad.ts` | 2 |
| `tsc/pass-tail.txt` | `js` | `tsc --noEmit ok.ts 2>&1 \| tail -5` | 0 |
| `tsc/fail-tail.txt` | `js` | `tsc --noEmit bad.ts 2>&1 \| tail -5` | 0 |
| `tsc/fail-pretty.txt` | `js` | `tsc --noEmit --pretty bad.ts` | 2 |
| `eslint/pass.txt` | `js` | `eslint lint-ok.js` | 0 |
| `eslint/fail.txt` | `js` | `eslint lint-bad.js` | 1 |
| `eslint/pass-tail.txt` | `js` | `eslint lint-ok.js 2>&1 \| tail -5` | 0 |
| `eslint/fail-tail.txt` | `js` | `eslint lint-bad.js 2>&1 \| tail -5` | 0 |
| `pytest/pass.txt` | `py` | `python3 -m pytest -q test_ok.py` | 0 |
| `pytest/fail.txt` | `py` | `python3 -m pytest test_ok.py test_bad.py` | 1 |
| `pytest/pass-tail.txt` | `py` | `python3 -m pytest -q test_ok.py 2>&1 \| tail -5` | 0 |
| `pytest/fail-tail.txt` | `py` | `python3 -m pytest test_ok.py test_bad.py 2>&1 \| tail -5` | 0 |
| `pytest/pass-verbose.txt` | `py` | `python3 -m pytest -v test_ok.py` | 0 |
| `pytest/no-tests.txt` | `py` | `python3 -m pytest -q lint_ok.py` | 5 |
| `unittest/pass.txt` | `py` | `python3 -m unittest ut_ok` | 0 |
| `unittest/fail.txt` | `py` | `python3 -m unittest ut_ok ut_bad` | 1 |
| `unittest/pass-tail.txt` | `py` | `python3 -m unittest ut_ok 2>&1 \| tail -5` | 0 |
| `unittest/fail-tail.txt` | `py` | `python3 -m unittest ut_ok ut_bad 2>&1 \| tail -5` | 0 |
| `ruff/pass.txt` | `py` | `ruff check lint_ok.py` | 0 |
| `ruff/fail.txt` | `py` | `ruff check lint_bad.py` | 1 |
| `ruff/pass-tail.txt` | `py` | `ruff check lint_ok.py 2>&1 \| tail -5` | 0 |
| `ruff/fail-tail.txt` | `py` | `ruff check lint_bad.py 2>&1 \| tail -5` | 0 |
| `ruff/fix-all.txt` | scratch dir with `a.py` (two unused imports) | `ruff check --fix --no-cache --isolated .` | 0 |
| `ruff/fix-some.txt` | scratch dir with `a.py` (two unused imports, one undefined name) | `ruff check --fix --no-cache --isolated .` | 1 |
| `mypy/pass.txt` | `py` | `mypy lint_ok.py` | 0 |
| `mypy/fail.txt` | `py` | `mypy type_bad.py` | 1 |
| `mypy/pass-tail.txt` | `py` | `mypy lint_ok.py 2>&1 \| tail -5` | 0 |
| `mypy/fail-tail.txt` | `py` | `mypy type_bad.py 2>&1 \| tail -5` | 0 |
| `pyright/pass.txt` | `py` | `pyright lint_ok.py` | 0 |
| `pyright/fail.txt` | `py` | `pyright type_bad.py` | 1 |
| `pyright/pass-tail.txt` | `py` | `pyright lint_ok.py 2>&1 \| tail -5` | 0 |
| `pyright/fail-tail.txt` | `py` | `pyright type_bad.py 2>&1 \| tail -5` | 0 |
| `go-test/pass.txt` | `go-ok` | `go test ./...` | 0 |
| `go-test/fail.txt` | `go-ok` | `cd ../go-bad && go test ./...` | 1 |
| `go-test/pass-tail.txt` | `go-ok` | `go test ./... 2>&1 \| tail -5` | 0 |
| `go-test/fail-tail.txt` | `go-ok` | `cd ../go-bad && go test ./... 2>&1 \| tail -5` | 0 |
| `go-test/pass-verbose.txt` | `go-ok` | `go test -v ./...` | 0 |
| `go-lint/pass.txt` | `go-ok` | `go vet ./...` | 0 |
| `go-lint/fail.txt` | `go-ok` | `cd ../go-vet-bad && go vet ./...` | 1 |
| `go-lint/pass-tail.txt` | `go-ok` | `go vet ./... 2>&1 \| tail -5` | 0 |
| `go-lint/fail-tail.txt` | `go-ok` | `cd ../go-vet-bad && go vet ./... 2>&1 \| tail -5` | 0 |

## Documented samples (not captured)

jest, cargo test, bun test, biome, cargo build, go build, vite build and golangci-lint are not
installed on the capture machine. Their parsers are tested against samples written from each
tool's documented output format (inline in `test/evidence/parsers.test.ts`) and their registry
entries carry `verified: false`.
