# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.1.0] - 2026-12-12

First release.

### Added

- `sayswho`: a ledger for the latest Claude Code session of the current directory. Every sentence in which the
  agent said tests, build, lint or typecheck were clean gets one of four evidence statuses (`PROVEN`, `STALE`,
  `CONTRADICTED`, `UNPROVEN`) with the command, its result line and the edits that followed.
- `sayswho --all` and `--since`: a report card across sessions.
- `sayswho demo`: four bundled synthetic sessions.
- `--session <file|id>` for one Claude Code session, by path or by the id the report card prints, and `--input <file>` for a generic JSON transcript.
- Output formats: terminal, JSON, a Markdown evidence block for pull requests, and a single-file HTML timeline.
- `--redact`: hashes paths and drops command arguments, claim text and titles.
- `--fail-on <verdicts>`: exit 1 when a claim in scope has one of the listed verdicts.
- Runner registry with output parsers for vitest, jest, node --test, pytest, unittest, go test, cargo test,
  bun test, tsc, mypy, pyright, eslint, ruff, biome, go vet, golangci-lint, cargo build, go build, vite build,
  package scripts and make. `docs/runners.md` states which parsers are tested against real tool output.
- A labelled claim corpus and a generated precision and recall table (`docs/claim-accuracy.md`).
- Documentation: CLI reference, verdicts, claims, runners, the observed log format, the generic input format
  and privacy.
- A library entry point (`import { analyzeFile, extractClaims } from 'sayswho'`) with TypeScript types.

- Verdict rules hardened after a hand audit against real sessions, each with a synthetic reproduction in
  `fixtures/audit/`: a retry of the same runner inside one command is judged by its last result; a printed exit
  status (`; echo $?`, `${PIPESTATUS[0]}`, `&& echo OK || echo FAIL`) is read; a failed run that edits followed
  is `UNPROVEN` (`edits-after-failed-run`), not `CONTRADICTED`; a pass narrower than the claim is `UNPROVEN`
  (`narrower-run`); a whole-tree change by git (`working-tree-changed`) or a result printed by an unrecognised
  wrapper script (`unrecognised-later-run`) gives `UNPROVEN`, not `STALE`; build output, data files, paths after
  `cd` to another directory and the harness's notice for the agent's own write no longer count as edits;
  `python -B -m ...` is recognised.
- A second audit pass over the verdicts that were still `STALE`, again with synthetic reproductions in
  `fixtures/audit/`: a wrapper script that follows `cd DIR &&` is seen (`unrecognised-later-run`); a write to
  `$VAR/file` after a `cd` is not placed inside the project; a file outside every directory a check ran in is
  not a relevant edit; the harness's file-changed notices that directly follow a command reporting N modified
  files belong to that command; `rm -r` of a directory is `working-tree-changed` (`UNPROVEN`), not `STALE`;
  `.egg-info` is build output.
- Claim patterns for label lines ("Tests: 12 passed") and "No TypeScript errors" / "tsc reports no errors".

### Known limits

- Claude Code is the only harness read natively. Its log format is undocumented and was observed on versions
  2.1.314 to 2.1.341.
- Subagent transcripts, background-task results and output saved outside the session file are not read.
- Evidence is session-wide, and a passing run of a subset usually counts as a pass.
- Wrapper scripts and framework build CLIs (`next build`, `wxt build`) are not recognised as runs.
- Not published to npm yet: install with `npx github:dtoyoda10/sayswho` or `npm install -g github:dtoyoda10/sayswho`.

[Unreleased]: https://github.com/dtoyoda10/sayswho/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/dtoyoda10/sayswho/releases/tag/v0.1.0
