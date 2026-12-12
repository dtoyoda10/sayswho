# Which sentences count as claims

sayswho looks for one narrow thing: a sentence in the agent's closing message that states, as a present fact
about the whole project, that **tests**, the **build**, **lint** or the **typecheck** are clean. Matching is done
with fixed patterns, not a model, and it is tuned for precision: when a sentence is ambiguous it is left out.

Measured accuracy on a hand-labelled corpus is in [claim-accuracy.md](claim-accuracy.md).

## Counted

| Kind | Examples |
|---|---|
| tests | "All 212 tests pass." · "The full test suite passes." · "212/212 tests passing." · "48 passed, 0 failed." · "`npm test` passes." · "Tests: 12 passed" (a label line; not when it carries a non-zero failure count) |
| build | "The build succeeds." · "It compiles cleanly." · "`npm run build` succeeds." |
| lint | "Lint is clean." · "ESLint passes." · "No lint errors." |
| typecheck | "Typecheck is clean." · "tsc passes." · "No type errors." · "No TypeScript errors." · "tsc reports no errors." |

One sentence can carry several claims: "All 212 tests pass and lint is clean." is a tests claim and a lint
claim, and "Tests, lint and typecheck all pass." is three.

## Not counted

| What | Example | Why |
|---|---|---|
| Hedges | "All tests should pass now." | The agent did not assert it. |
| Plans and instructions | "Next I will run the suite to make sure all tests pass." · "Run `npm test` to confirm." | Nothing is claimed yet. |
| Conditionals | "If all tests pass, I will open the pull request." | Not a statement of fact. |
| Questions | "Do all tests pass on your machine?" | |
| Quotes | `The commit message reads "all tests pass".` | Reported speech. Blockquotes are skipped too. |
| Code | Fenced blocks, indented code, table rows, HTML comments | Sample output is not the agent speaking. |
| Names in code | ``The test is named `all tests pass`.`` | The words sit wholly inside one inline code span, so they are a name. `` `npm test` passes `` is still a claim. |
| Negative or partial statements | "All tests pass except the two snapshot tests." · "10 of 12 tests pass." | |
| Subset claims | "The new tests pass." · "The tests in cart.test.ts pass." | A claim about some tests is not a claim about the suite. |
| Reported or past state | "You said the tests pass." · "The tests were passing before my change." | |
| Vague claims | "Everything works." · "Verified working." · "Done." | No kind of check is named. |
| File claims | "Updated README.md." | Out of scope in this version. |

Only the closing message of a turn is read (the one that ends the agent's turn). Text the agent writes between
tool calls is not.

## How a message is read

1. Code blocks, blockquotes, table rows, HTML comments and quoted text are blanked out.
2. The rest is split into sentences at newlines, sentence punctuation, semicolons and spaced dashes. Sentences
   over 300 characters are skipped.
3. A sentence is dropped if it reads as a question, hedge, plan, conditional, instruction, negative statement,
   subset claim or reported speech.
4. What remains is matched against the claim patterns, at most one claim per kind per sentence.

## When the reading is off

A sentence that was counted but should not have been, or the reverse, is a bug worth reporting. Use the
"Wrong verdict" issue form and include the sentence (reworded if it is private). The fix is always to the
patterns; the corpus labels are written first and are not changed to fit.
