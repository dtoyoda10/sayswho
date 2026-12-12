# The Claude Code session log, as sayswho reads it

**Status of this page.** Claude Code does not document its session-log format. Everything here was observed on
Claude Code **2.1.314 to 2.1.341** and may change in any release. sayswho reads defensively (unknown record
types and fields are ignored, malformed lines are skipped and counted), but a format change can still make it
see fewer runs or claims than there were. Every report states the observed version range for that reason.

sayswho only reads these files. It never writes to the Claude directory.

## Where sessions live

```
<claude dir>/projects/<project folder>/<session id>.jsonl
```

- `<claude dir>` is `$CLAUDE_CONFIG_DIR` when set and non-empty, otherwise `~/.claude`; `--claude-dir` overrides
  both.
- `<project folder>` is the working directory with every character outside `A-Z a-z 0-9` replaced by `-`, so
  `/home/dev/acme-api` becomes `-home-dev-acme-api`. The mapping loses information (`/a/b-c` and `/a/b/c` give
  the same folder), so sayswho never decodes a folder name. It confirms a candidate file by the `cwd` recorded
  inside it, and also tries the real path of the directory when that differs (symlinks). Paths with non-ASCII
  characters and very long paths were not observed.
- "Latest session" means the file with the newest modification time. `--since` filters on the same time.
- Only `*.jsonl` files directly inside a project folder are read.

## Records

Each line is one JSON object with a `type`. sayswho uses five types and skips the rest without parsing them,
which matters for speed: in the observed logs more than half of all lines are other record types, some of them
very large.

| `type` | Used for |
|---|---|
| `assistant` | Text the agent wrote and the tools it called. One record holds one content block; the blocks of a message share `message.id` and are put back together. Thinking blocks are ignored. Records produced by the harness itself (model `<synthetic>`) are ignored. |
| `user` | Either a tool result (paired to its call by `tool_use_id`) or something a person typed. |
| `attachment` | A prompt queued while the agent was working, and notices that a file changed outside the agent's tools. |
| `system` | Session metadata only (`cwd`, `version`, `timestamp`). |
| `ai-title` | The session title; the last one wins. |

Records repeat: a conversation record seen twice (same `uuid`) is counted once, and copies of message text
inside request-capture records are never read as messages.

### What becomes an event

| Event | Source in the log |
|---|---|
| Closing message | The text of an assistant message whose `stop_reason` is `end_turn`. Only these are searched for claims. |
| Run | The result of a `Bash` tool call: the command, its output, the error flag and a leading `Exit code N` line when the command failed. |
| Denied run | A tool result marked as denied, or a `Bash` error that carries no exit code. The command never ran. |
| Edit | A successful `Edit`, `Write`, `MultiEdit` or `NotebookEdit` call; files a shell command changed, as the harness recorded them; files the harness noticed changing outside its tools. |
| Prompt | A user record the harness marks as typed by a person, or a queued prompt. Tool results, compaction summaries, system reminders and task notifications are not prompts. |

Order is the line order of the file. Timestamps are shown but never used to order events.

## Out of scope

These exist in the logs and are **not** read in this version. A claim that rests on them is reported as
`UNPROVEN`:

- **Subagent transcripts** (`<session id>/subagents/`). A test run delegated to a subagent is not seen.
- **Background task results.** A command sent to the background shows up as a run with an unknown result.
- **Output saved to a separate file.** When the harness stores long output outside the session file, the run
  is recorded with reason `output-truncated`.
- **File-history snapshots.**

One undocumented field is surfaced but never trusted: when a tool result carries `hiddenRunFailure`, the
ledger prints it as a note. Its meaning is inferred, so it does not change any verdict.

## If your logs look different

If sayswho reports no runs or no claims for a session where you can see them, the format has probably moved.
Please open a bug report with the Claude Code version (`claude --version`) and the output of
`sayswho --session <file> --redact --format json`. Do not attach the session file itself: it contains your
prompts, code and command output.
