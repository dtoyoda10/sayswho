# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- `sayswho`: a ledger for the latest Claude Code session of the current directory. Every sentence in which the
  agent said tests, build, lint or typecheck were clean gets one of four evidence statuses (`PROVEN`, `STALE`,
  `CONTRADICTED`, `UNPROVEN`) with the command, its result line and the edits that followed.
- `sayswho --all` and `--since`: a report card across sessions.
- `sayswho demo`: four bundled synthetic sessions.
- `--session <file>` for one Claude Code session file and `--input <file>` for a generic JSON transcript.
- Output formats: terminal, JSON, a Markdown evidence block for pull requests, and a single-file HTML timeline.
- `--redact`: hashes paths and drops command arguments, claim text and titles.
- `--fail-on <verdicts>`: exit 1 when a claim in scope has one of the listed verdicts.
- Runner registry with output parsers for vitest, jest, node --test, pytest, unittest, go test, cargo test,
  bun test, tsc, mypy, pyright, eslint, ruff, biome, go vet, golangci-lint, cargo build, go build, vite build,
  package scripts and make. `docs/runners.md` states which parsers are tested against real tool output.
- A labelled claim corpus and a generated precision and recall table (`docs/claim-accuracy.md`).
- Documentation: CLI reference, verdicts, claims, runners, the observed log format, the generic input format
  and privacy.
