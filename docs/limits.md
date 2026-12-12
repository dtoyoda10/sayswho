# Limits

- **Claude Code only**, plus a small [generic JSON format](generic-input.md) you can produce from another harness. The Claude Code log format is undocumented. It was observed on versions 2.1.314 to 2.1.341 and may change; what sayswho relies on is written down in [log-format.md](log-format.md).
- **Only the main session is read.** Runs made by subagents, results of background tasks and output the harness saved to a separate file are not seen. Claims that rest on them come out `UNPROVEN`.
- **Evidence is session-wide.** In a monorepo a passing run in one package supports a claim about another, and an edit in one package makes a claim about another stale.
- **A passing run of a subset usually counts.** `pytest tests/test_cart.py` passing supports "all tests pass", unless the claim names more tests than the run passed or a broader run failed before it; then the claim is `UNPROVEN`.
- **Wrapper scripts and some build CLIs are not read as runs.** A run through `scripts/verify.sh`, or `npx next build`, leaves the claim `UNPROVEN`.
- **Relevance is by path only.** sayswho does not know which files a test covers.
- **`UNPROVEN` is common and often benign.** It usually means the summary line fell outside a `| tail -5`.
- **English only.** Claims in other languages are not found.
- **Some claims are missed.** The patterns are narrow by design; the misses on the corpus are listed at the bottom of [claim-accuracy.md](claim-accuracy.md).
- **Linux and macOS.** The CI workflow runs the tool on both. Session discovery on Windows is untested.

## How the verdicts were checked

Before release the verdicts were audited by hand against real sessions: 50 verdicts sampled. Before the fixes, 2 of 2 sampled `CONTRADICTED` and 9 of 15 sampled `STALE` verdicts were wrong (3 more unclear), as were 3 of 18 `PROVEN` (found by a targeted count check, not a random sample) and 3 of 15 `UNPROVEN`. Each error pattern was reproduced as a synthetic session under `fixtures/audit/` and either fixed or turned into `UNPROVEN` with a reason; the remaining verdicts were not audited one by one, so expect some errors.

A second pass then checked the 11 verdicts that were still `STALE`: before its fixes 5 of the 11 were wrong and 1 could not be settled in the time available, and those five patterns now have reproductions and fixes too.
