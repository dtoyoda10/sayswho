# FAQ

## Does anything leave my machine?

No. sayswho contains no network code, and a test in the suite fails if any is added. It writes one file, and only when you pass `--out`.

## Does it rerun my tests?

No. It reports what the log shows about the past, not whether your tests pass now.

## Does a verdict mean the agent lied?

No. A verdict is the state of the evidence in the log. `STALE` and `UNPROVEN` claims are often true.

## Why are so many claims `UNPROVEN`?

Mostly pipes. `npm test 2>&1 | tail -5` hides the exit status, and if the summary line is not in those five lines the log contains no result at all. The report card's "Why UNPROVEN" section gives the split.

## Which sentences count as claims?

Present-tense statements that tests, build, lint or typecheck are clean, in the agent's closing message of a turn: "All 212 tests pass.", "The build succeeds.", "ESLint passes.", "No type errors." Left out on purpose, so that a match means something: hedges ("tests should pass now"), plans, conditionals, questions, quoted text and code blocks; claims about a subset ("the new tests pass"); vague claims ("verified working", "everything works", "done"). The exact rules are in [claims.md](claims.md), and the accuracy on a labelled corpus is in [claim-accuracy.md](claim-accuracy.md).

## A verdict looks off. What now?

Open a "Wrong verdict" issue with the redacted JSON report (`sayswho --session <file> --redact --format json`). Please never attach a real session log.

## Does it work with Codex, Cursor or other agents?

Not directly. Only Claude Code logs are read. Anything that can write the [generic JSON format](generic-input.md) can be checked with `--input`.

## Which Claude Code versions?

The log format was observed on 2.1.314 to 2.1.341. It is undocumented, so a later version may change it; the last line of every report card says which versions were observed.

## How do I use it in CI?

sayswho needs the session log, so it belongs in the job that ran the agent, or on your machine before you open the pull request. In a workflow where Claude Code ran in an earlier step of the same job:

```yaml
- name: Check the agent's claims against its session log
  run: npx --yes github:dtoyoda10/sayswho --fail-on contradicted,stale

- name: Add the evidence to the job summary
  if: always()
  run: npx --yes github:dtoyoda10/sayswho --format markdown >> "$GITHUB_STEP_SUMMARY"
```

`--fail-on` takes any of `stale`, `contradicted` and `unproven`. Start without `unproven`: a piped test command with no summary line is `UNPROVEN`, and that is common. For reproducible runs, pin a tag or commit: `github:dtoyoda10/sayswho#<tag-or-sha>`.

## What does `--redact` remove?

It hashes paths and drops command arguments, claim text and titles, so a report can be pasted into an issue or a post:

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

What is kept and what is removed: [privacy.md](privacy.md).

## Can I use it as a library?

Yes, as an ES module with TypeScript types: `npm install github:dtoyoda10/sayswho`.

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

`judgeSession`, `aggregate`, `assessRun`, `readClaudeSession`, `readGenericSession`, `discoverSessions`, `redactDocument` and the four renderers are exported too; [`src/index.ts`](../src/index.ts) is the complete list and [`src/types.ts`](../src/types.ts) documents every type. The API may change before 1.0.

## How does it compare with other tools?

These projects address the same problem from other directions, and nothing stops you running them next to sayswho. The descriptions follow each project's own README as read on 2026-12-12; check there for the current state.

| Project | What it is |
|---|---|
| [groundtruth](https://github.com/vnmoorthy/groundtruth) | A stop hook for Claude Code that blocks the end of a turn when a completion claim has no verification step in that turn. Also ships an `audit` command for past session logs and a browser playground. Pattern-based, no model calls. |
| [truthguard](https://github.com/spyrae/truthguard) | Tool-call hooks for Claude Code and an extension for Gemini CLI. Blocks risky git commands, runs tests before commits, checks exit codes and flags edits that did not change the file. |
| [claimproof](https://github.com/Cshearer210/claimproof) | Two Claude Code hooks: one records each command's exit code as it runs, the other judges the reply before the turn can end. |
| [attest](https://github.com/ek33450505/attest) | Subagent hooks for Claude Code that compare a subagent's "done" report with the actual git delta. Blocking is opt-in. |
| [Entire CLI](https://github.com/entireio/cli) | Captures agent sessions as checkpoints linked to your commits, for many agents, with review agents that score each push. |
| [claude-devtools](https://github.com/matt1398/claude-devtools) | A visual interface for Claude Code session logs: tool calls, token use, subagents. You can read the Bash output there and judge a claim yourself. |

sayswho is retrospective and needs no setup: the first run reports on sessions that already happened. The hook tools act while a turn is ending, which is the better place to stop a summary before you read it; sayswho has no hook in this version. groundtruth's `audit` command is the nearest neighbour for past sessions, and comparing the two on your own logs is a fair test. sayswho checks order as well as presence (a passing run followed by source edits is `STALE`), and it is narrower: four kinds of claim, one harness.

## Why is `dist/` committed?

So that `npx github:dtoyoda10/sayswho` runs the repository as it is, with no build step and no dependencies to install. CI rebuilds it and fails when the committed copy differs.

## Is it on npm?

Not yet. Install from GitHub: `npm install -g github:dtoyoda10/sayswho`.

## What might come next?

Not built yet, in rough order of interest. No dates are promised.

- An opt-in stop hook that blocks the end of a turn on `STALE`, `CONTRADICTED` or `UNPROVEN` claims, with an installer that shows the settings change before making it.
- A release on npm.
- Subagent transcripts and background-task results as evidence.
- A `PARTIAL` verdict for runs that covered only part of the suite.
- Per-model and per-week breakdowns in the report card.
- An adapter for a second harness, once a real transcript with tool output can be turned into a fixture.
- A GitHub Action that attaches the evidence block to a pull request.
