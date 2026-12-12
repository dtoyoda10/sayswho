# Command-line reference

```
sayswho [options]            ledger for the latest session of the current directory
sayswho --all [options]      report card across every project under the Claude directory
sayswho demo [options]       the four bundled synthetic sessions: ledgers, then the report card
```

sayswho has two views. A **ledger** shows one session: every claim, its verdict and the evidence behind it.
A **report card** adds up the claims of many sessions.

## Options

| Flag | Meaning |
|---|---|
| `--all` | Read every project folder under the Claude directory and print a report card. |
| `--since <N>d\|<N>h\|<YYYY-MM-DD>` | Keep sessions whose file was modified at or after that instant. Prints a report card, for the current directory unless `--all` is given. |
| `--session <file\|id>` | Read this Claude Code `.jsonl` session file, or the session whose id starts with the value (the 8 characters the report card prints), and print its ledger. |
| `--input <file>` | Read a [generic JSON transcript](generic-input.md) and print its ledger. |
| `--project <dir>` | Look up sessions for `<dir>` instead of the current directory. The directory does not have to exist. |
| `--claude-dir <dir>` | Claude directory. Default: `$CLAUDE_CONFIG_DIR`, else `~/.claude`. Sessions are read from `<dir>/projects`. |
| `--format <terminal\|json\|markdown\|html>` | Output format. Default `terminal`. `--json` is shorthand for `--format json`. |
| `-o, --out <file>` | Write the report to `<file>` instead of stdout. The parent directory must exist; an existing file is overwritten. `Wrote <file>` goes to stderr. |
| `--redact` | Hash paths and drop command arguments, claim text and titles. See [privacy.md](privacy.md). |
| `--fail-on <verdicts>` | Comma-separated list of `stale`, `contradicted`, `unproven` (any case). Exit 1 when a claim in scope has one of them. |
| `--no-color` | Disable colour. |
| `-h, --help` | Print help and exit 0. |
| `-V, --version` | Print the version and exit 0. |

Flags take their value as `--flag value` or `--flag=value`.

### Combinations that are rejected

- `--session`, `--input` and `--all` are mutually exclusive.
- `--since` cannot be combined with `--session` or `--input`.
- `demo` takes none of `--session`, `--input`, `--all`, `--since`, `--project`, `--claude-dir`.
- `--format html` without `--out` while stdout is a terminal: `HTML needs a destination: add --out report.html`.
  When stdout is piped, HTML is written to it.

## Formats

| Format | What you get |
|---|---|
| `terminal` | The ledger or report card as plain text. Verdicts are always printed as words, so the output is complete without colour. |
| `json` | One document with `tool`, `version`, `schema`, `mode`, `redacted`, `sessions` and `card`. It carries no generation timestamp: the same input gives the same bytes. |
| `markdown` | An evidence block for a pull request description: one table row per claim. |
| `html` | One self-contained file with a timeline of claims, runs and edits per session. Inline CSS, no JavaScript, nothing loaded from the network. |

### The JSON document

```
tool, version, schema, mode, redacted, sessions[], card
```

- `mode` is `ledger` or `card`; `schema` is `1`; `redacted` is `true` when `--redact` was given.
- Each entry of `sessions` has `session` (id, path, harness, cwd, title, versions, startedAt, endedAt,
  lineCount, skippedLines), `claims`, `runs`, `edits`, `prompts` and `totals`.
- Each claim has `id`, `kind`, `sentence`, `patternId`, `seq`, `timestamp`, `verdict`, `reason`, `explanation`,
  `run` (the run the verdict rests on, or `null`) and `editsAfter`.
- `card` is `null` for a single session. Otherwise it has `sessionsScanned`, `sessionsWithClaims`, `unreadable`,
  `claims`, `totals`, `byKind`, `unprovenReasons` (every reason code, zero-filled) and `sessions`.
- `sayswho demo --format json` holds both: the four sessions and the card.

The types are declared in [`src/types.ts`](../src/types.ts).

In report-card mode the Markdown format prints the totals, the "By claim" table and the "Why UNPROVEN" list.

## Colour

Colour is used only when stdout is a terminal, the format is `terminal`, `--no-color` is absent and `NO_COLOR`
is unset or empty. A non-empty `FORCE_COLOR` other than `0` turns it on regardless.

## Environment

sayswho reads four environment variables and no configuration file:

| Variable | Use |
|---|---|
| `CLAUDE_CONFIG_DIR` | Claude directory when `--claude-dir` is not given. An empty value counts as unset. |
| `NO_COLOR`, `FORCE_COLOR` | Colour, as above. |
| `HOME` | Locates `~/.claude` (through the operating system's home directory lookup). |

## Exit codes

| Code | Meaning |
|---|---|
| `0` | Success. A session with no claims is a success. |
| `1` | `--fail-on` matched at least one claim. |
| `2` | Usage error, or an input that is missing or unreadable. |
| `3` | Internal error. Please [report it](https://github.com/dtoyoda10/sayswho/issues). |

## Errors

Errors go to stderr as `sayswho: <message>`, followed by an indented hint where one helps.

| Situation | Message |
|---|---|
| No sessions for the current directory | `no Claude Code sessions found for <dir>`, with the folder that was searched and a pointer to `--all` and `demo`; when a parent directory has sessions (Claude Code files a session under the directory it was started in), the hint names it with the `--project` command to run |
| The Claude directory has no `projects` folder | `no Claude Code logs at <dir>`, with a pointer to `--claude-dir` |
| `--all` or `--since` matched nothing | `no sessions matched`, naming the directory and the `--since` instant |
| A file is missing or unreadable | `cannot read <file>: <system message>` |
| `--session` value is neither a file nor the start of a session id | `no file and no session id starting with "<value>"`, naming both places searched |
| A path given without a flag | `unexpected argument "<path>"`, with the `--session` or `--input` command to run |
| `--input` file is not a valid transcript | `<file> is not a sayswho transcript: <what is wrong>` |

In a report card, one unreadable session does not stop the run. It is reported on stderr as
`sayswho: skipped <file>: <message>` and counted in the JSON document under `card.unreadable`.

While a report card is being built and stderr is a terminal, a `scanning <i>/<n> sessions` line shows progress.
It is never written when stderr is redirected.

## Examples

```sh
sayswho                                        # latest session of this project
sayswho --all --since 30d                      # report card for the last 30 days, all projects
sayswho --session ~/.claude/projects/-home-dev-acme-api/b2c3d4e5-0000-4000-8000-000000000002.jsonl
sayswho --format markdown >> pr-body.md        # evidence block for a pull request
sayswho --format html --out timeline.html      # single-file timeline
sayswho --all --redact                         # a report card that is safe to share
sayswho --fail-on contradicted,stale           # exit 1 when the latest session has such a claim
```
