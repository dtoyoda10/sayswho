# Security policy

## Supported versions

Only the latest release receives fixes.

## Reporting a vulnerability

Please report privately through GitHub's
[private vulnerability reporting](https://github.com/dtoyoda10/sayswho/security/advisories/new) and not in a
public issue. Include the sayswho version (`sayswho --version`), your Node.js version, and the smallest input
that shows the problem. Build that input by hand or from the synthetic fixtures in this repository: do not send
a real session log.

You can expect an acknowledgement within seven days.

## What counts

sayswho reads session logs, which are untrusted input in the sense that they contain whatever the agent and
its tools printed. Reports of particular interest:

- a log or `--input` document that makes sayswho write anywhere other than the `--out` file, or read outside
  the files it was pointed at;
- HTML or Markdown output in which log content is not escaped (the HTML report is meant to be safe to open
  even when the session contained hostile text), or terminal output that passes a control character from the
  log through to the terminal;
- `--redact` output that still contains a path, command argument, claim sentence or title;
- any network access;
- a log that makes sayswho hang or exhaust memory.

A verdict that does not match what happened in a session is a bug, not a vulnerability: please use the
"Wrong verdict" issue form.

## Design properties

- Read-only on the Claude directory. The only write is the file named by `--out`.
- No network code; `test/safety/no-network.test.ts` enforces it.
- No runtime dependencies and no install scripts.
- The HTML report has no JavaScript and loads nothing external.
