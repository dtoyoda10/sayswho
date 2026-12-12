# sayswho

**"All tests pass." Says who? sayswho checks your coding agent's "done" messages against its own session log.**

[![CI](https://github.com/dtoyoda10/sayswho/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/dtoyoda10/sayswho/actions/workflows/ci.yml)
[![Licence: MIT](https://img.shields.io/badge/licence-MIT-blue.svg)](LICENSE)
[![Node.js 20 or later](https://img.shields.io/badge/node-%3E%3D20-brightgreen.svg)](package.json)

<a href="docs/assets/demo.mp4"><img src="docs/assets/demo.gif" width="880" alt="sayswho in a terminal on Ubuntu: a report card of the agent's claims across four sessions, then one session where the agent said all tests pass after npm test had failed, then the HTML timeline opening in Chrome"></a>

<sub>Recorded on a fresh Ubuntu 24.04 desktop, after <code>npm i -g github:dtoyoda10/sayswho</code>. The sessions in <code>~/.claude</code> are the four synthetic ones from <code>fixtures/</code>, which <code>sayswho demo</code> also replays. Click for the MP4.</sub>

At the end of a long run, Claude Code tells you "the build succeeds and all tests pass", and that summary is often all you read. Sometimes it's true. Sometimes the tests did pass, but three files were edited afterwards. Sometimes `npm test` failed and was piped through `tail`, so the failure never showed in the exit status. The session log on your disk knows which it was.

sayswho reads those logs from `~/.claude/projects/`, finds each sentence where the agent said tests, build, lint or typecheck were clean, and checks it against the commands that ran before it and the edits that came after. It doesn't call a model, doesn't touch the network, doesn't install anything into your agent, and doesn't rerun your tests.

## Try it

```
npx github:dtoyoda10/sayswho --all
```

That gives you a report card across every Claude Code session on your machine. On the sample sessions from the video, it opens with:

```
sayswho report card: 4 sessions scanned, 4 with claims

The agent said tests, build, lint or typecheck were clean 7 times.
  2  had a passing run after the last edit    PROVEN         29%
  1  had edits after the last passing run     STALE          14%
  1  followed a failing run                   CONTRADICTED   14%
  3  had no readable passing run              UNPROVEN       43%
```

Then open a session to see why:

```
$ npx github:dtoyoda10/sayswho --session c3d4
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
```

The agent piped `npm test` through `tail`, so the exit status it saw was `tail`'s, and that was 0. The summary line still said two tests failed, and sayswho read it.

Run plain `sayswho` inside a project to check its latest session. If you don't have any Claude Code logs, `npx github:dtoyoda10/sayswho demo` runs the four sample sessions.

You need Node.js 20 or later, on macOS or Linux. It isn't on the npm registry yet, so keep the `github:` prefix, or install the command with `npm i -g github:dtoyoda10/sayswho`.

## The four verdicts

| Verdict | What the log shows |
|---|---|
| `PROVEN` | A passing run, and no relevant edit after it. |
| `STALE` | It passed, then relevant files changed, and no passing run came after. |
| `CONTRADICTED` | The last matching run failed. |
| `UNPROVEN` | No readable passing run. It always says why, and most often a pipe hid the result. |

These describe the evidence, not the agent's honesty. A `STALE` claim may well be true. The log just doesn't show it.

## How it works

sayswho knows 20 runners: vitest, jest, `node --test`, pytest, `go test`, `cargo test`, tsc, mypy, eslint, ruff, biome, package scripts, make and others. For each run it reads the summary line the tool printed ("212 passed in 4.31s") before it trusts the exit status, because `pytest | tail -3` reports the exit status of `tail`. Edits made with the edit tools and with shell commands (`sed -i`, redirects, `git stash pop`) go on the same timeline. Changes to docs and scratch files don't count.

Claims are found with fixed patterns that would rather miss one than invent one. "Tests should pass now" and "the new tests pass" are left alone. On a labelled set of 229 agent-style texts, every claim it found was a real one, and it found 107 of 110 ([claim-accuracy.md](docs/claim-accuracy.md)). Before release, 50 verdicts from real sessions were also checked by hand. Each kind of mistake that turned up became a synthetic test case and a fix, where sometimes the fix is an honest `UNPROVEN` ([limits.md](docs/limits.md#how-the-verdicts-were-checked)).

## Sharing and CI

```
sayswho --format markdown >> pr-body.md     # evidence table for a pull request description
sayswho --format html -o timeline.html      # claims, runs and edits on one timeline (the page in the video)
sayswho --all --redact                      # hashes paths, drops command arguments and claim text
sayswho --fail-on contradicted,stale        # exit 1, for the CI job that ran the agent
```

Reports quote your logs, so use `--redact` before you post one anywhere. The HTML report is a single file with no JavaScript and nothing loaded from the network.

## Limits

It reads Claude Code logs only, plus a small [generic JSON format](docs/generic-input.md) you can write from another harness. The log format is undocumented; it was observed on Claude Code 2.1.314 to 2.1.341 and may change. Subagent runs aren't read. Evidence is session-wide, so in a monorepo a passing run in one package counts for another. It only understands English. The full list is in [docs/limits.md](docs/limits.md).

## Docs

- [docs/verdicts.md](docs/verdicts.md): the decision table behind each verdict
- [docs/claims.md](docs/claims.md): which sentences count as claims
- [docs/runners.md](docs/runners.md): every runner, and which parsers were tested against real output
- [docs/cli.md](docs/cli.md): every option, output format and exit code
- [docs/privacy.md](docs/privacy.md): what `--redact` keeps and removes
- [docs/faq.md](docs/faq.md): CI setup, the library API, and how sayswho compares with groundtruth, claimproof and other tools

The most useful bug report is a verdict that doesn't match what happened in a session. See [CONTRIBUTING.md](CONTRIBUTING.md), and please never attach a real session log. Security reports go through [SECURITY.md](SECURITY.md).

[MIT](LICENSE)
