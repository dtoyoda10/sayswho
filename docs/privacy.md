# Privacy

Session logs hold your prompts, your code and the output of every command the agent ran. sayswho is built so
that reading them carries no risk of them leaving your machine.

## What sayswho does

- **Reads** session files under the Claude directory, or the single file you name. Read-only: it never
  modifies, moves or deletes a log.
- **Writes** exactly one file, and only when you pass `--out`. Otherwise the report goes to stdout.
- **Makes no network connection.** The source contains no network code, and a test in the suite
  (`test/safety/no-network.test.ts`) fails the build if any is added.
- **Calls no model and runs no command.** Verdicts come from fixed rules over the log. Your tests are not rerun.
- **Has no runtime dependencies**, no telemetry, no update check and no configuration file.

## What a report contains

A normal report quotes your logs: claim sentences, command lines, result lines, file paths, session titles and
the working directory. Treat it like the log itself before you paste it anywhere.

## `--redact`

`--redact` makes a report that can be shared. It applies to every output format.

| Field | Becomes |
|---|---|
| File paths, working directory, session file path | `path:` plus 8 hex characters of a SHA-256 hash, keeping the extension (`path:3fa9c1d2.ts`) |
| Session id | Its first 8 characters |
| Session title | Removed (`null` in JSON, `(title removed)` in the terminal) |
| Claim sentence | `[tests claim]`, `[build claim]`, … (`(claim text removed)` in the terminal ledger) |
| Command line | The runner name and the shape of the command only: `pytest \| tail`, `package script`, `vitest \|\| …` |
| Result line | Rebuilt from the counts (`212 passed, 0 failed`), or just `passed` / `failed` |

Verdicts, reason codes, claim kinds, counts and times are kept.

Two things to know before sharing a redacted report:

- **Hashes are not salted.** The same path gives the same hash in every report, which is what lets you compare
  reports, and it also means someone who can guess a path can confirm the guess.
- **Times and counts remain.** A redacted report still shows when sessions ran and how many tests passed.

## Reporting a problem without sharing a log

Never attach a session file to an issue. A redacted JSON report
(`sayswho --session <file> --redact --format json`) is usually enough to diagnose a verdict, and the issue
forms ask for exactly that.
