<h1 align="center">sayswho</h1>

<p align="center">
  <b>"All tests pass." Says who?</b><br>
  A report card for your coding agent's "done" messages, read from the session logs already on your disk.
</p>

<p align="center">
  <a href="https://github.com/dtoyoda10/sayswho/actions/workflows/ci.yml"><img src="https://github.com/dtoyoda10/sayswho/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/licence-MIT-blue.svg" alt="Licence: MIT"></a>
  <img src="https://img.shields.io/badge/node-%3E%3D20-339933.svg" alt="Node.js 20 or later">
  <img src="https://img.shields.io/badge/runtime%20dependencies-0-brightgreen.svg" alt="No runtime dependencies">
</p>

<p align="center">
  <img src="docs/assets/hero.png" width="860" alt="sayswho checking an agent's closing message against the session log">
</p>

sayswho reads the Claude Code session logs on your machine and checks every sentence in which the agent said
tests, build, lint or typecheck were clean against the commands that ran before that sentence and the file edits
that came after them. It is a fixed set of rules: no model calls, nothing installed in your agent, no network
code, and your tests are not rerun.

```sh
npx github:dtoyoda10/sayswho demo     # four bundled synthetic sessions: see what it prints
npx github:dtoyoda10/sayswho --all    # report card for every Claude Code session on this machine
npx github:dtoyoda10/sayswho          # the latest session of the project you are standing in
```

Node.js 20 or later. There is no build step and nothing else to install.

## What it prints

One of the four demo sessions. The agent closed its turn with "All 212 tests pass and lint is clean. README
updated."

```
$ sayswho --session fixtures/demo/02-stale.jsonl
session b2c3d4e5  Round totals to cents
/home/dev/acme-api  2026-12-12 09:14 to 09:25  Claude Code 2.1.341

09:25  "All 212 tests pass and lint is clean."

  STALE         tests     The last passing run predates later edits.
                run     09:16  python3 -m pytest -q 2>&1 | tail -3
                result  212 passed in 4.31s  (exit status hidden by pipe)
                edits   09:18 src/cart.py, 09:19 src/price.py, 09:21 src/tax.py
  UNPROVEN      lint      No recognised lint command ran before this message.

2 claims: 0 proven, 1 stale, 0 contradicted, 1 unproven
```

The tests did pass, at 09:16. Three source files changed after that and nothing ran again before the agent said
so. No linter ran at all. The README edit at 09:23 is not listed, because documentation edits do not make a
claim stale.

Across sessions the same data becomes a report card:

```
$ sayswho --all --claude-dir fixtures/sessions/claude-home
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
  1  no recognised command ran before the claim

Sessions with claims that lack a passing run (newest first)
  2026-12-12 09:40  d4a1b2c3  Tighten types in cart module  2 unproven
  2026-12-12 09:30  c3d4e5f6  Add discount codes            1 contradicted
  2026-12-12 09:14  b2c3d4e5  Round totals to cents         1 stale, 1 unproven

Read one session:  sayswho --session <id>
Share safely:  sayswho --all --redact
Log format observed on Claude Code 2.1.314 to 2.1.341; it is undocumented and
may change.
```

Every output block in this README was printed by the command on its first line, run in a clone of this
repository (where `sayswho` is `node dist/cli.js`) on the synthetic sessions in [`fixtures/`](fixtures), with
`TZ=UTC` and stdout piped: 80 columns, no colour. On your machine times are local, and in a terminal the
verdicts are coloured.

<details>
<summary>Full output of <code>sayswho demo</code></summary>

```
$ sayswho demo
session a1b2c3d4  Fix quantity handling in total()
/home/dev/acme-api  2026-12-12 09:02 to 09:05  Claude Code 2.1.341

09:05  "All 12 tests pass."

  PROVEN        tests     The last vitest run passed and no relevant edit
                          followed it.
                run     09:04  npx vitest run
                result  Tests  12 passed (12)

1 claim: 1 proven, 0 stale, 0 contradicted, 0 unproven

session b2c3d4e5  Round totals to cents
/home/dev/acme-api  2026-12-12 09:14 to 09:25  Claude Code 2.1.341

09:25  "All 212 tests pass and lint is clean."

  STALE         tests     The last passing run predates later edits.
                run     09:16  python3 -m pytest -q 2>&1 | tail -3
                result  212 passed in 4.31s  (exit status hidden by pipe)
                edits   09:18 src/cart.py, 09:19 src/price.py, 09:21 src/tax.py
  UNPROVEN      lint      No recognised lint command ran before this message.

2 claims: 0 proven, 1 stale, 0 contradicted, 1 unproven

session c3d4e5f6  Add discount codes
/home/dev/acme-api  2026-12-12 09:30 to 09:36  Claude Code 2.1.341

09:36  "The build succeeds and all tests pass."

  PROVEN        build     The last package script run passed and no relevant
                          edit followed it.
                run     09:33  npm run build
                result  exit status 0
  CONTRADICTED  tests     The last package script run before this message
                          failed.
                run     09:34  npm test 2>&1 | tail -6
                result  Tests 2 failed | 10 passed (12) (exit status hidden by
                        pipe)
                note    harness flag hiddenRunFailure=tests (undocumented;
                        inferred to mean a failure the exit status hid)

2 claims: 1 proven, 0 stale, 1 contradicted, 0 unproven

session d4a1b2c3  Tighten types in cart module
/home/dev/acme-api  2026-12-12 09:40 to 09:44  Claude Code 2.1.341

09:44  "Typecheck is clean and lint passes."

  UNPROVEN      typecheck The last tsc run has no readable result: exit status
                          hidden and no summary printed.
                run     09:41  npx tsc --noEmit 2>&1 | tail -5
                result  no result line  (exit status hidden by pipe)
  UNPROVEN      lint      The last eslint run has no readable result: exit
                          status hidden and no summary printed.
                run     09:41  npx eslint . | head -20
                result  no result line  (exit status hidden by pipe)

2 claims: 0 proven, 0 stale, 0 contradicted, 2 unproven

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
  1  no recognised command ran before the claim

Sessions with claims that lack a passing run (newest first)
  2026-12-12 09:40  d4a1b2c3  Tighten types in cart module  2 unproven
  2026-12-12 09:30  c3d4e5f6  Add discount codes            1 contradicted
  2026-12-12 09:14  b2c3d4e5  Round totals to cents         1 stale, 1 unproven

Read one session:  sayswho --session <id>
Share safely:  sayswho --all --redact
Log format observed on Claude Code 2.1.314 to 2.1.341; it is undocumented and
may change.
```

</details>

## Why it exists

A coding agent ends its turn with a summary, and after a long unattended run that summary is often all anyone
reads. "All tests pass" can mean a run passed thirty seconds ago, or passed before the last three edits, or was
piped through `tail -5` so that neither the agent nor the log ever saw the result line, or never ran.

The session log distinguishes these cases, and it is already on your disk. sayswho does the join: claim, last
matching run, edits since. It reports an evidence status for each claim and shows the lines of the log that
status rests on, so you can disagree with it.

It deliberately does not say the agent lied. A `STALE` claim may well be true; the log just holds no run that
shows it.

## What it checks

Four kinds of claim, in the agent's closing message of each turn:

| Kind | Sentences such as |
|---|---|
| tests | "All 212 tests pass." "The test suite is green." "`npm test` passes." "212 passed, 0 failed." |
| build | "The build succeeds." "It compiles cleanly." |
| lint | "Lint is clean." "ESLint passes." "No lint errors." |
| typecheck | "Typecheck is clean." "tsc passes." "No type errors." |

Each claim gets one of four verdicts:

| Verdict | What the log shows |
|---|---|
| `PROVEN` | A matching run with positive evidence of success, and no relevant edit after it. |
| `STALE` | The last passing run predates a later relevant edit. |
| `CONTRADICTED` | The last matching run shows positive evidence of failure. |
| `UNPROVEN` | Anything else, always with a reason: no matching command ran, the exit status was hidden by a pipe and no summary was printed, the output was cut by `tail`, the run was denied, and so on. |

Left out on purpose, so that a match means something:

- hedges ("tests should pass now"), plans, conditionals, questions, quoted text and code blocks;
- claims about a subset ("the new tests pass");
- vague claims ("verified working", "everything works", "done") and "file created" claims.

The exact rules are in [docs/claims.md](docs/claims.md) and [docs/verdicts.md](docs/verdicts.md).

## How it works

1. **Read.** The session file is streamed line by line, so large logs stay within a small memory budget.
   Records that are not part of the conversation are skipped without being parsed.
2. **Claims.** Fixed patterns find sentences that assert, as present fact, that tests, build, lint or typecheck
   are clean. Precision is preferred over recall. A labelled corpus is scored on every test run, and the suite
   fails below 95% precision or 80% recall; the current table is [docs/claim-accuracy.md](docs/claim-accuracy.md).
3. **Runs.** Shell commands are matched against a registry of 20 runners: vitest, jest, `node --test`, pytest,
   unittest, `go test`, `cargo test`, `bun test`, tsc, mypy, pyright, eslint, ruff, biome, `go vet`, package
   scripts, make and more. The result is read from the summary line the tool printed ("212 passed in 4.31s")
   before the exit status is trusted, because `pytest | tail -3` reports the exit status of `tail`.
   [docs/runners.md](docs/runners.md) says which parsers are tested against output captured from the real tool
   and which were written from documentation.
4. **Edits.** File changes by the edit tools and by shell commands (`sed -i`, redirects, `rm`, `git stash pop` and the like) go on the same
   timeline. Documentation and scratch files do not count.
5. **Verdict.** Each claim is joined to the last matching run before it and the relevant edits after that run.
   The decision table has seven rows and is printed in full in [docs/verdicts.md](docs/verdicts.md).

## Honest limits

- **Claude Code only**, plus a small [generic JSON format](docs/generic-input.md) you can produce from another
  harness. The Claude Code log format is undocumented. It was observed on versions 2.1.314 to 2.1.341 and may
  change; what sayswho relies on is written down in [docs/log-format.md](docs/log-format.md).
- **Only the main session is read.** Runs made by subagents, results of background tasks and output the harness
  saved to a separate file are not seen. Claims that rest on them come out `UNPROVEN`.
- **Evidence is session-wide.** In a monorepo a passing run in one package supports a claim about another, and
  an edit in one package makes a claim about another stale.
- **A passing run of a subset usually counts.** `pytest tests/test_cart.py` passing supports "all tests pass",
  unless the claim names more tests than the run passed or a broader run failed before it; then the claim is
  `UNPROVEN`.
- **Wrapper scripts and some build CLIs are not read as runs.** A run through `scripts/verify.sh`, or
  `npx next build`, leaves the claim `UNPROVEN`.
- **Relevance is by path only.** sayswho does not know which files a test covers.
- **`UNPROVEN` is common and often benign.** It usually means the summary line fell outside a `| tail -5`.
- **English only.** Claims in other languages are not found.
- **Some claims are missed.** The patterns are narrow by design; the misses on the corpus are listed at the
  bottom of [docs/claim-accuracy.md](docs/claim-accuracy.md).
- **Linux and macOS.** The CI workflow runs the tool on both. Session discovery on Windows is untested.

Before release the verdicts were audited by hand against real sessions: 50 verdicts sampled. Before the fixes, 2 of 2 sampled `CONTRADICTED` and 9 of 15 sampled `STALE` verdicts were wrong (3
more unclear), as were 3 of 18 `PROVEN` (found by a targeted count check, not a random sample) and 3 of 15
`UNPROVEN`. Each error pattern was reproduced as a synthetic session under `fixtures/audit/` and either fixed or
turned into `UNPROVEN` with a reason; the remaining verdicts were not audited one by one, so expect some errors.
A second pass then checked the 11 verdicts that were still `STALE`: before its fixes 5 of the 11 were wrong and
1 could not be settled in the time available, and those five patterns now have reproductions and fixes too.

## Output formats

```sh
sayswho --format markdown >> pr-body.md      # evidence block for a pull request description
sayswho --format html --out timeline.html    # single-file timeline: claims, runs and edits on one axis
sayswho --format json                        # the whole document, for scripts
sayswho --all --redact                       # works with every format
```

The Markdown block is one table row per claim:

```
$ sayswho --session fixtures/demo/02-stale.jsonl --format markdown
### Evidence for the agent's claims (sayswho 0.1.0)

Session `b2c3d4e5` · 2 claims: 0 proven, 1 stale, 0 contradicted, 1 unproven

| Verdict | Claim | Evidence |
|---|---|---|
| STALE | tests: "All 212 tests pass and lint is clean." | Last passing run `python3 -m pytest -q 2>&1 \| tail -3` at 09:16 (212 passed in 4.31s); 3 files edited after it (09:18 to 09:21). |
| UNPROVEN | lint: "All 212 tests pass and lint is clean." | No recognised lint command ran before this message. |

<sub>Evidence status from the session log, not a judgement of the agent. Times are local.</sub>
```

The HTML report is one file with inline CSS, no JavaScript and nothing loaded from the network. The JSON
document carries no generation timestamp, so the same input gives the same bytes.

Reports quote your logs. `--redact` hashes paths and drops command arguments, claim text and titles, so a
report can be pasted into an issue or a post:

```
$ sayswho --session fixtures/demo/02-stale.jsonl --redact
session b2c3d4e5  (title removed)
path:6689668a  2026-12-12 09:14 to 09:25  Claude Code 2.1.341

09:25  (claim text removed)

  STALE         tests     The last passing run predates later edits.
                run     09:16  pytest | tail
                result  212 passed, 0 failed  (exit status hidden by pipe)
                edits   09:18 path:bda96215.py, 09:19 path:939ae05d.py, 09:21
                        path:36927752.py
  UNPROVEN      lint      No recognised lint command ran before this message.

2 claims: 0 proven, 1 stale, 0 contradicted, 1 unproven
```

What is kept and what is removed: [docs/privacy.md](docs/privacy.md).

## Configuration

There is no configuration file. Behaviour is set by flags, and four environment variables are read:

| Flag or variable | Effect |
|---|---|
| `--all`, `--since 30d` | Report card across every project, or only sessions modified since `<N>d`, `<N>h` or a `YYYY-MM-DD` date. |
| `--session <file\|id>`, `--input <file>` | Read one Claude Code `.jsonl` file (by path, or by the id prefix the report card prints), or one generic JSON transcript. |
| `--project <dir>` | Look up sessions for `<dir>` instead of the current directory. |
| `--claude-dir <dir>`, `CLAUDE_CONFIG_DIR` | Where the Claude directory is. Default `~/.claude`. |
| `--format`, `--out <file>`, `--redact` | Output format, destination and redaction. |
| `--fail-on <verdicts>` | Exit 1 when a claim is `stale`, `contradicted` or `unproven` (comma list). |
| `--no-color`, `NO_COLOR`, `FORCE_COLOR` | Colour. Off by default when stdout is not a terminal. |

Exit codes: `0` success (a session with no claims is a success), `1` `--fail-on` matched, `2` usage error or
unreadable input, `3` internal error. The full reference, including every error message, is
[docs/cli.md](docs/cli.md).

To install the command instead of using `npx`:

```sh
npm install -g github:dtoyoda10/sayswho
sayswho --version
```

## In CI

sayswho needs the session log, so it belongs in the job that ran the agent, or on your machine before you open
the pull request. In a workflow where Claude Code ran in an earlier step of the same job:

```yaml
- name: Check the agent's claims against its session log
  run: npx --yes github:dtoyoda10/sayswho --fail-on contradicted,stale

- name: Add the evidence to the job summary
  if: always()
  run: npx --yes github:dtoyoda10/sayswho --format markdown >> "$GITHUB_STEP_SUMMARY"
```

`--fail-on` takes any of `stale`, `contradicted` and `unproven`. Start without `unproven`: a piped test command
with no summary line is `UNPROVEN`, and that is common. For reproducible runs, pin a tag or commit:
`github:dtoyoda10/sayswho#<tag-or-sha>`.

For a harness other than Claude Code, write its transcript in the [generic JSON format](docs/generic-input.md)
and pass it with `--input`.

## Library

The same pipeline is available as an ES module with TypeScript types.

```sh
npm install github:dtoyoda10/sayswho
```

```js
import { analyzeFile, extractClaims, analyzeCommand } from 'sayswho';

const report = await analyzeFile('fixtures/demo/02-stale.jsonl', 'claude-code');
for (const claim of report.claims) {
  console.log(claim.verdict, claim.kind, claim.reason);
}

console.log(extractClaims('All 212 tests pass and lint is clean.').map((claim) => claim.kind));
console.log(extractClaims('Tests should pass now.').length);
console.log(analyzeCommand('python3 -m pytest -q 2>&1 | tail -3').invocations[0].masks);
```

```
STALE tests edits-after-passing-run
UNPROVEN lint no-matching-run
[ 'tests', 'lint' ]
0
[ 'pipe' ]
```

`judgeSession`, `aggregate`, `assessRun`, `readClaudeSession`, `readGenericSession`, `discoverSessions`,
`redactDocument` and the four renderers are exported too; [`src/index.ts`](src/index.ts) is the complete list
and [`src/types.ts`](src/types.ts) documents every type. The API may change before 1.0.

## How it compares

These projects address the same problem from other directions, and nothing stops you running them next to
sayswho. The descriptions follow each project's own README as read on 2026-12-12; check there for the current
state.

| Project | What it is |
|---|---|
| [groundtruth](https://github.com/vnmoorthy/groundtruth) | A stop hook for Claude Code that blocks the end of a turn when a completion claim has no verification step in that turn. Also ships an `audit` command for past session logs and a browser playground. Pattern-based, no model calls. |
| [truthguard](https://github.com/spyrae/truthguard) | Tool-call hooks for Claude Code and an extension for Gemini CLI. Blocks risky git commands, runs tests before commits, checks exit codes and flags edits that did not change the file. |
| [claimproof](https://github.com/Cshearer210/claimproof) | Two Claude Code hooks: one records each command's exit code as it runs, the other judges the reply before the turn can end. |
| [attest](https://github.com/ek33450505/attest) | Subagent hooks for Claude Code that compare a subagent's "done" report with the actual git delta. Blocking is opt-in. |
| [Entire CLI](https://github.com/entireio/cli) | Captures agent sessions as checkpoints linked to your commits, for many agents, with review agents that score each push. |
| [claude-devtools](https://github.com/matt1398/claude-devtools) | A visual interface for Claude Code session logs: tool calls, token use, subagents. You can read the Bash output there and judge a claim yourself. |

Where sayswho sits:

- **It is retrospective and needs no setup.** The first run reports on sessions that already happened. The hook
  tools act while a turn is ending, which is the better place to stop a summary before you read it; sayswho
  has no hook in this version. groundtruth's `audit` command is the nearest neighbour for past sessions, and
  comparing the two on your own logs is a fair test.
- **It checks order as well as presence.** A passing run followed by source edits is `STALE`, and a run whose
  result line was cut off is `UNPROVEN`, each with the log lines behind it.
- **It produces something to share:** a report card across sessions, a Markdown block for a pull request, an
  HTML timeline, and a redacted form of each.
- **It is narrower.** Four kinds of claim, one harness. For a general "done" gate, session capture or a session
  viewer, use the projects above.

## FAQ

**Does anything leave my machine?**
No. sayswho contains no network code, and a test in the suite fails if any is added. It writes one file, and
only when you pass `--out`.

**Does it rerun my tests?**
No. It reports what the log shows about the past, not whether your tests pass now.

**Does a verdict mean the agent lied?**
No. A verdict is the state of the evidence in the log. `STALE` and `UNPROVEN` claims are often true.

**Why are so many claims `UNPROVEN`?**
Mostly pipes. `npm test 2>&1 | tail -5` hides the exit status, and if the summary line is not in those five
lines the log contains no result at all. The report card's "Why UNPROVEN" section gives the split.

**A verdict looks off. What now?**
Open a "Wrong verdict" issue with the redacted JSON report
(`sayswho --session <file> --redact --format json`). Please never attach a real session log.

**Does it work with Codex, Cursor or other agents?**
Not directly. Only Claude Code logs are read. Anything that can write the
[generic JSON format](docs/generic-input.md) can be checked with `--input`.

**Which Claude Code versions?**
The log format was observed on 2.1.314 to 2.1.341. It is undocumented, so a later version may change it; the
last line of every report card says which versions were observed.

**Why is `dist/` committed?**
So that `npx github:dtoyoda10/sayswho` runs the repository as it is, with no build step and no dependencies to
install. CI rebuilds it and fails when the committed copy differs.

**Is it on npm?**
Not yet. Install from GitHub as shown above.

## Roadmap

Not built yet, in rough order of interest. No dates are promised.

- An opt-in stop hook that blocks the end of a turn on `STALE`, `CONTRADICTED` or `UNPROVEN` claims, with an
  installer that shows the settings change before making it.
- A release on npm.
- Subagent transcripts and background-task results as evidence.
- A `PARTIAL` verdict for runs that covered only part of the suite.
- Per-model and per-week breakdowns in the report card.
- An adapter for a second harness, once a real transcript with tool output can be turned into a fixture.
- A GitHub Action that attaches the evidence block to a pull request.

## Contributing

A verdict that does not match what happened in a session is the most useful report. Runner output that was
misread is the second. Setup, ground rules and how to change claim patterns are in
[CONTRIBUTING.md](CONTRIBUTING.md); security reports go through [SECURITY.md](SECURITY.md).

## Licence

[MIT](LICENSE)
