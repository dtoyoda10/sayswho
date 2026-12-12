# sayswho

**"All tests pass." Says who?**

sayswho reads the session logs your coding agent already wrote and checks every "tests pass", "build succeeds",
"lint is clean" and "typecheck is clean" against the commands that actually ran before that sentence, and the
file edits that came after them. No model calls, nothing installed in your agent, nothing leaves your machine.

```sh
npx github:dtoyoda10/sayswho demo     # four bundled synthetic sessions, to see what it prints
npx github:dtoyoda10/sayswho --all    # report card for every Claude Code session on this machine
```

```
$ npx github:dtoyoda10/sayswho --all
sayswho report card: 4 sessions scanned, 4 with claims

The agent said tests, build, lint or typecheck were clean 7 times.
  2  had a passing run after the last edit    PROVEN         29%
  1  had edits after the last passing run     STALE          14%
  1  followed a failing run                   CONTRADICTED   14%
  3  had no readable passing run              UNPROVEN       43%

By claim      PROVEN  STALE  CONTRADICTED  UNPROVEN
  tests            1      1             1         0
  build            1      0             0         0
  lint             0      0             0         2
  typecheck        0      0             0         1

Why UNPROVEN
  2  exit status hidden (pipe, ||, ;) and no summary in the output
  1  no matching command ran before the claim

Sessions with claims that lack a passing run (newest first)
  2026-12-12 09:40  d4a1b2c3  Tighten types in cart module  2 unproven
  2026-12-12 09:30  c3d4e5f6  Add discount codes            1 contradicted
  2026-12-12 09:14  b2c3d4e5  Round totals to cents         1 stale, 1 unproven

Read one session:  sayswho --session <file>
Share safely:  sayswho --all --redact
Log format observed on Claude Code 2.1.314 to 2.1.341; it is undocumented and
may change.
```

The figures above come from the bundled demo sessions, which are synthetic.

## One session, with the evidence

Run `sayswho` inside a project to read its latest session:

```
$ cd ~/code/acme-api && sayswho
session b2c3d4e5  Round totals to cents
/home/dev/acme-api  2026-12-12 09:14 to 09:25  Claude Code 2.1.341

09:25  "All 212 tests pass and lint is clean."

  STALE         tests     The last passing run predates later edits.
                run     09:16  python3 -m pytest -q 2>&1 | tail -3
                result  212 passed in 4.31s  (exit status hidden by pipe)
                edits   09:18 src/cart.py, 09:19 src/price.py, 09:21 src/tax.py
  UNPROVEN      lint      No lint command ran before this message.

2 claims: 0 proven, 1 stale, 0 contradicted, 1 unproven
```

The tests did pass, at 09:16. Three source files changed after that, and nothing ran again before the agent
said "All 212 tests pass". The README edit at 09:23 is not listed: documentation edits do not make a claim stale.

## Four verdicts

Each verdict is an evidence status read from the log. It is never a judgement of the agent.

| Verdict | What the log shows |
|---|---|
| `PROVEN` | A matching run with positive evidence of success, and no relevant edit after it. |
| `STALE` | The last passing run predates a later relevant edit. |
| `CONTRADICTED` | The last matching run shows positive evidence of failure. |
| `UNPROVEN` | Anything else, always with a reason: no matching command ran, the exit status was hidden by a pipe and no summary was printed, the output was cut by `tail`, the run was denied, and so on. |

Details and the exact decision table: [docs/verdicts.md](docs/verdicts.md).

## Install

sayswho needs Node.js 20 or later and has no runtime dependencies. It runs straight from GitHub with no build
step:

```sh
npx github:dtoyoda10/sayswho --all           # run once
npm install -g github:dtoyoda10/sayswho      # or install the `sayswho` command
```

## Use

```sh
sayswho                                      # ledger for the latest session of the current directory
sayswho --all --since 30d                    # report card, all projects, last 30 days
sayswho --session path/to/session.jsonl      # one specific session
sayswho --format markdown >> pr-body.md      # evidence block for a pull request description
sayswho --format html --out timeline.html    # single-file timeline: claims, runs and edits on one axis
sayswho --all --redact                       # paths hashed, command arguments and claim text dropped
sayswho --fail-on contradicted,stale         # exit 1 when the latest session has such a claim
sayswho --format json                        # everything, for scripts
```

Every flag, exit code and error message: [docs/cli.md](docs/cli.md).

## How it decides

1. **Claims.** Fixed patterns find sentences in the agent's closing messages that assert, as present fact, that
   tests, build, lint or typecheck are clean. Hedges ("should pass"), plans, conditionals, questions, quotes,
   code blocks and claims about a subset ("the new tests pass") are skipped. Precision is preferred over
   recall; measured figures are in [docs/claim-accuracy.md](docs/claim-accuracy.md), and the rules are in
   [docs/claims.md](docs/claims.md).
2. **Runs.** Shell commands are matched against a registry of 20 runners (vitest, jest, pytest, go test, tsc,
   mypy, eslint, ruff, package scripts, make and more). The result is read from the summary line the tool
   printed, because agents usually pipe output through `tail` or `grep`, which replaces the runner's exit
   status with the filter's. Which parsers are tested against real tool output and which are not:
   [docs/runners.md](docs/runners.md).
3. **Edits.** File changes by the edit tools and by shell commands (`sed -i`, redirects) are placed on the same
   timeline. Documentation and scratch files do not count.
4. **Verdict.** Each claim is joined to the last matching run before it and the edits after that run.

## Limits worth knowing

- **Claude Code only**, plus a small [generic JSON format](docs/generic-input.md) for other harnesses. The
  Claude Code log format is undocumented; it was observed on versions 2.1.314 to 2.1.341 and may change
  ([docs/log-format.md](docs/log-format.md)).
- **Only the main session is read.** Runs made by subagents and results of background tasks are not seen, so
  claims that rest on them are `UNPROVEN`.
- **Evidence is session-wide.** In a monorepo a passing run in one package supports a claim about another.
- **A passing run of a subset counts as a pass.** There is no partial verdict.
- **`UNPROVEN` is not an accusation.** It often means the summary line fell outside a `| tail -5`.
- **English only.** Claims in other languages are not found.
- Nothing is rerun. sayswho reports what the log shows, not whether your tests pass now.

## Privacy

sayswho is read-only on your logs, contains no network code (a test enforces it), and writes only the file you
name with `--out`. Reports quote your logs unless you pass `--redact`. More in [docs/privacy.md](docs/privacy.md).

## Contributing

Bug reports about a verdict that looks off are the most useful contribution: see
[CONTRIBUTING.md](CONTRIBUTING.md). Please never attach a real session log to an issue.

## Licence

[MIT](LICENSE)
