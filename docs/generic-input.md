# Generic JSON transcript (`--input`)

Claude Code is the only harness sayswho reads natively. For anything else, convert the session to the small
JSON document below and pass it with `--input`:

```sh
sayswho --input transcript.json
```

## Format

One JSON document, at most 256 MB:

```json
{
  "sayswho": 1,
  "session": { "id": "run-42", "cwd": "/home/dev/acme-api", "title": "Round totals" },
  "events": [
    { "type": "prompt", "timestamp": "2026-12-12T09:14:02Z" },
    { "type": "edit", "timestamp": "2026-12-12T09:15:00Z", "path": "src/price.ts" },
    { "type": "run", "timestamp": "2026-12-12T09:16:00Z", "command": "npm test", "output": "Tests  12 passed (12)", "exitCode": 0 },
    { "type": "message", "timestamp": "2026-12-12T09:17:00Z", "text": "All tests pass.", "final": true }
  ]
}
```

### Top level

| Field | Required | Meaning |
|---|---|---|
| `sayswho` | yes | Format version. Must be the number `1`. |
| `session.id` | yes | Any string that identifies the session. |
| `session.cwd` | no | Working directory. Relative edit paths are resolved against it. |
| `session.title` | no | Shown in the ledger header. |
| `events` | yes | Array, in the order things happened. Order in the array is what counts; timestamps are only displayed. |

### Events

Every event may carry a `timestamp` (ISO 8601 string). Without one, times print as `--:--`. A timestamp that
is present but is not a valid date is an error.

| `type` | Fields | Meaning |
|---|---|---|
| `prompt` | none | A person started a turn. |
| `edit` | `path` (required) | A file was changed. |
| `run` | `command` (required), `output` (default `""`), `exitCode` (integer, `null` or absent), `background` (boolean, optional) | A shell command ran. |
| `message` | `text` (required), `final` (boolean) | Something the agent said. Only messages with `"final": true` are searched for claims: mark the message that closes a turn. |

Events of any other type are ignored, so a converter can pass extra records through.

### `exitCode`

| Value | Read as |
|---|---|
| `0` | The command succeeded. |
| any other integer | The command failed with that status. |
| `null` or absent | The exit status was not recorded. Only a result line in `output` can then decide the run. |

Give the status the shell reported for the whole command line. sayswho works out by itself when that status
belongs to a filter and not to the runner (`npm test | tail -5`).

## Errors

An invalid document stops with exit code 2 and a message that names the event and field:

```
sayswho: transcript.json is not a sayswho transcript: events[2].command must be a string, found missing
  See docs/generic-input.md.
```

A Claude Code `.jsonl` file given to `--input` is reported the same way, with a hint to use `--session`.

## Notes for converter authors

- Keep the full `output` of test, build, lint and typecheck commands. The result line is the main evidence.
- Emit an `edit` for every file change you know of, including changes made by shell commands.
- Everything in [verdicts.md](verdicts.md), [claims.md](claims.md) and [runners.md](runners.md) applies unchanged.
