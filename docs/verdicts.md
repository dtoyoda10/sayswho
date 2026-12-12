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
| 3 | The last decided run failed and it is also the last run | `CONTRADICTED` | `last-run-failed` |
| 4 | The last decided run passed and no relevant edit followed it | `PROVEN` | `passing-run-after-last-edit` |
| 5 | The last decided run passed, edits followed, and a later run after those edits has an unknown result | `UNPROVEN` | that run's reason |
| 6 | The last decided run passed and edits followed | `STALE` | `edits-after-passing-run` |
| 7 | The last run has an unknown result and nothing above applies | `UNPROVEN` | that run's reason |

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

`<kind>` is `test`, `build`, `lint` or `typecheck`; `<runner>` is the runner's name as listed in
[runners.md](runners.md), for example `vitest` or `package script`. The other three reasons read: "The last
`<runner>` run passed and no relevant edit followed it." (`PROVEN`), "The last passing run predates later
edits." (`STALE`) and "The last `<runner>` run before this message failed." (`CONTRADICTED`).

Exit status is hidden by a pipe without `set -o pipefail`, by `|| fallback`, by `; next-command` and by `&`.
`&&` hides nothing.

## Which edits are relevant

An edit does not make a claim stale when the file is documentation or scratch:

- extensions `.md .mdx .markdown .txt .rst .adoc .log .out .png .jpg .jpeg .gif .svg .pdf`;
- files named `LICENSE`, `CHANGELOG`, `README`, `NOTICE`, `AUTHORS`, `.gitignore` (any extension, any case);
- paths under `/tmp/`, `/var/tmp/`, `/private/tmp/`, `/dev/`, unless the session's working directory is itself
  under one of them;
- paths with a `.claude`, `.git`, `node_modules`, `docs` or `doc` segment.

Every other edit is relevant to every kind of claim.

## Known limits

- **Evidence is session-wide, not per package.** In a monorepo, a passing run in one package supports a claim
  about another, and an edit in one package makes a claim about another stale.
- **A passing run of a subset proves the claim.** `pytest tests/test_cart.py` passing supports "all tests pass".
  There is no partial verdict.
- **Only the main session is read.** Runs made by subagents, background-task results and output the harness
  saved to a separate file are not seen; claims that rest on them come out `UNPROVEN`. See
  [log-format.md](log-format.md).
- **A count that disagrees is a note, not a verdict.** When the claim names a number of tests and the run shows
  another, or the run deselected tests, or an earlier failing run used a different command, the claim stays
  `PROVEN` and the run carries a note saying so.
- **A retry inside one command reads as failed.** Every summary block in the output is read; in
  `npm test || npm test` a failing first attempt outweighs a passing second one.
- **Relevance is by path only.** sayswho does not know which files a test covers. A file under a `docs` folder
  never makes a claim stale, even when it is source code.
- **`UNPROVEN` is common and often benign.** It means the log holds no readable passing result, which is what
  `npm test 2>&1 | tail -5` produces when the summary line falls outside the tail.
