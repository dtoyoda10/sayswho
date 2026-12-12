# Verdicts

A verdict describes the evidence in the session log for one claim. It says what the log shows; it does not
judge the agent, and it does not rerun anything.

| Verdict | Meaning |
|---|---|
| `PROVEN` | A matching run with positive evidence of success exists, and no relevant edit came after it. |
| `STALE` | The last passing run predates a later relevant edit. |
| `CONTRADICTED` | The last matching run shows positive evidence of failure. |
| `UNPROVEN` | Anything else, always with a reason. |

## What is compared

For each closing message of a turn, sayswho takes every [claim](claims.md) in it and looks only at what happened
**before** that message in the same session:

- **Matching runs**: shell commands recognised as a [runner](runners.md) of the claimed kind (tests, build, lint,
  typecheck). Each run is `passed`, `failed` or `unknown`.
- **Relevant edits**: file changes made by the edit tools, by shell commands that change files (`sed -i`,
  redirects, `tee`, `mv`, `rm`, `cp`, `git stash`, `git checkout`, `git reset --hard` and similar, formatters
  and linters run with a fix flag, package installs) and changes the harness noticed from outside. A command
  that names no file, such as `git stash pop`, counts as an edit to the working directory. A shell write whose target starts with a
  variable or command substitution (`> "$OUT/report.json"`) is not counted, because the log does not say
  where it went.

An edit counts as "after" a run only when it comes later in the log. A file changed by the same command as the
run is not after it.

## How a verdict is chosen

The first row that applies wins. "Last run" means the last matching run before the message; "last decided run"
means the last one that is `passed` or `failed`.

| # | Situation | Verdict | Reason code |
|---|---|---|---|
| 1 | No matching run, and a matching command was requested but denied | `UNPROVEN` | `run-denied` |
| 2 | No matching run | `UNPROVEN` | `no-matching-run` |
| 3 | The last decided run failed, it is also the last run, and no relevant edit followed it | `CONTRADICTED` | `last-run-failed` |
| 3a | As row 3, but a relevant edit followed the failed run | `UNPROVEN` | `edits-after-failed-run` |
| 4 | The last decided run passed, no relevant edit followed it, and it is not narrower than the claim | `PROVEN` | `passing-run-after-last-edit` |
| 4a | As row 4, but the claim names more tests than the run passed, or the run was narrowed to a file, path or name filter after a broader run failed | `UNPROVEN` | `narrower-run` |
| 5 | The last decided run passed, edits followed, and a run in or after the command of the last edit has an unknown result | `UNPROVEN` | that run's reason |
| 5a | The last decided run passed, edits followed, and a later command that no runner matched (a wrapper script) printed a result line of that kind | `UNPROVEN` | `unrecognised-later-run` |
| 5b | The last decided run passed and the only later change is to the working tree as a whole (`git checkout`, `git pull`, a fixer run without a path, `rm -r` of a directory) | `UNPROVEN` | `working-tree-changed` |
| 6 | The last decided run passed and edits followed | `STALE` | `edits-after-passing-run` |
| 7 | The last run has an unknown result and nothing above applies | `UNPROVEN` | that run's reason |

An accusation needs the run to be the last word: a failure that edits followed, or a pass that only a whole-tree
change followed, is `UNPROVEN`, because the log does not show what a run would say now.

Within one command, the same runner invoked twice on the same targets (`npm test || npm test`,
`ruff check --fix src; ruff check src`, a retry loop) is judged by its last result block. A status the command
prints itself (`; echo $?`, `; echo "exit: $?"`, `${PIPESTATUS[0]}`, `&& echo OK || echo FAIL`) is read as the
runner's exit status when nothing else stands between the runner and the `echo`.

## Why a run can be unknown

sayswho reads the result line a tool prints ("212 passed in 4.31s") before it trusts an exit status, because
agents usually pipe test output through `tail` or `grep`, and a pipe replaces the runner's exit status with the
filter's.

| Reason code | Explanation shown |
|---|---|
| `no-matching-run` | No recognised `<kind>` command ran before this message. When a command that looks like one did run, the sentence names its program and points to [runners.md](runners.md). |
| `run-denied` | A `<kind>` command was requested but denied, so it never ran. |
| `run-in-background` | The last `<runner>` run went to the background; its result is not in the log. |
| `run-did-not-complete` | The last `<runner>` run did not complete. |
| `output-redirected` | The last `<runner>` run sent its output to a file; nothing to read in the log. |
| `output-truncated` | The last `<runner>` run was cut by a filter before any result line. |
| `status-masked` | The last `<runner>` run has no readable result: exit status hidden and no summary printed. |
| `ambiguous-exit` | The command failed, and the log does not say which part of it failed. |
| `no-tests-ran` | The last `<runner>` run reported no tests. |
| `narrower-run` | The last `<runner>` run passed, but it was narrower than the claim; no run covering the whole claim passed. |
| `edits-after-failed-run` | The last readable `<runner>` run failed, but relevant edits followed it and no later run can be read. |
| `working-tree-changed` | The last `<runner>` run passed; a later command (git, a fixer run on the whole tree, or a recursive delete of a directory) changed the working tree, and the log does not say which files. |
| `unrecognised-later-run` | The last recognised `<runner>` run predates later edits, but a later command that sayswho does not recognise printed a `<kind>` result. |

`<kind>` is `test`, `build`, `lint` or `typecheck`; `<runner>` is the runner's name as listed in
[runners.md](runners.md), for example `vitest` or `package script`. The other three reasons read: "The last
`<runner>` run passed and no relevant edit followed it." (`PROVEN`), "The last passing run predates later
edits." (`STALE`) and "The last `<runner>` run before this message failed." (`CONTRADICTED`).

Exit status is hidden by a pipe without `set -o pipefail`, by `|| fallback`, by `; next-command` and by `&`.
`&&` hides nothing.

## Which edits are relevant

An edit does not make a claim stale when the file is documentation or scratch:

- extensions `.md .mdx .markdown .txt .rst .adoc .log .out .png .jpg .jpeg .gif .svg .pdf .webp .ico .db .db-wal
  .db-shm .sqlite .sqlite3 .egg-info`;
- files named `LICENSE`, `CHANGELOG`, `README`, `NOTICE`, `AUTHORS`, `.gitignore` (any extension, any case);
- paths under `/tmp/`, `/var/tmp/`, `/private/tmp/`, `/dev/`, unless the session's working directory is itself
  under one of them;
- paths with a `.claude`, `.git`, `node_modules`, `docs` or `doc` segment;
- build and coverage output: paths with a `dist`, `build`, `out`, `.output`, `.next`, `coverage`, `__pycache__`
  or `.cache` segment;
- paths outside every directory a check ran in: the session's working directory, the directory a recognised
  runner command started in, and any absolute directory such a command names with `cd`, `--prefix`, `-C`,
  `--cwd`, `--dir` or `--root`. A scratch script written elsewhere under the home directory is not source.

Paths a command writes are resolved against a literal `cd` earlier in the same command; after `cd "$DIR"` a
relative path is not counted, because the log does not say where it lands, and a target that starts with a
shell variable (`$OUT/report.json`) is never counted. A file-changed notice from the harness for a file the
agent's previous command wrote is that write, not a later edit; when a command's result says it modified N
files, up to N notices that follow it directly belong to that command. `rm -r` of a directory (a path with no
file extension) counts as a change to the working tree, not as an edit to a named file, because the log does
not say what the directory held.

Every other edit is relevant to every kind of claim.

## Known limits

- **Evidence is session-wide, not per package.** In a monorepo, a passing run in one package supports a claim
  about another, and an edit in one package makes a claim about another stale.
- **A passing run of a subset usually proves the claim.** `pytest tests/test_cart.py` passing supports "all
  tests pass" unless the claim names more tests than the run passed, or a broader run failed before it
  (`narrower-run`). There is no partial verdict.
- **Only the main session is read.** Runs made by subagents, background-task results and output the harness
  saved to a separate file are not seen; claims that rest on them come out `UNPROVEN`. See
  [log-format.md](log-format.md).
- **A larger count is a note, not a verdict.** When the run passed more tests than the claim names, or the run
  deselected tests, or an earlier failing run used a different command, the claim stays `PROVEN` and the run
  carries a note saying so.
- **A retry is only read for runners that print one result block per run.** For `node --test`, `bun test`,
  `go test`, `cargo test` and tools without a pass line (`tsc`), a retried command with any failure is `UNPROVEN`.
- **Wrapper scripts and some build CLIs are not runners.** `scripts/verify.sh` is not read as a run (its result
  line only stops a `STALE`), and `next build` or `wxt build` through `npx` is not recognised as a build.
- **`A && B` does not prove A.** When B visibly ran, A must have exited 0, but A is still reported by its own
  output and status.
- **Relevance is by path only.** sayswho does not know which files a test covers. A file under a `docs`, `build`
  or `out` folder never makes a claim stale, even when it is source code.
- **`UNPROVEN` is common and often benign.** It means the log holds no readable passing result, which is what
  `npm test 2>&1 | tail -5` produces when the summary line falls outside the tail.
