# Contributing to sayswho

Thanks for helping. The most valuable reports are verdicts that do not match what happened in a session, and
runner output that was misread.

## Never share a real session log

Session logs contain prompts, source code and command output. Do not attach one to an issue or commit one to a
pull request. To report a verdict, send the redacted report instead:

```sh
sayswho --session <file> --redact --format json
```

Every fixture in this repository is synthetic (an invented project, `acme-api`, under `/home/dev/acme-api`).
Pull requests that add real log content will be asked to replace it.

## Development

Requirements: Node.js 22.12 or later for the development toolchain (the published tool itself runs on Node 20+).

```sh
git clone https://github.com/dtoyoda10/sayswho.git
cd sayswho
npm ci
npm run lint
npm run typecheck
npm test                # vitest, offline, a few seconds
npm run bundle          # rebuilds dist/ from src/
npm run check:dist      # fails when the committed dist/ differs from a fresh build
npm run check:pack      # packs the tarball, installs it offline and runs `sayswho demo`
node dist/cli.js demo   # the four bundled sessions, then the report card
```

The suite is offline and deterministic. It pins the time zone to UTC. The end-to-end tests in `test/e2e/` run
`dist/cli.js`, so rebuild with `npm run bundle` before `npm test` when you have changed `src/`.

`dist/` is committed on purpose: `npx github:dtoyoda10/sayswho` installs the repository as it is, with no build
step and no dependencies on the user's machine. When you change `src/`, run `npm run bundle` and commit the
result; `npm run check:dist` fails in CI when `dist/` is out of date.

## Ground rules

- **No runtime dependencies and no network code.** `test/safety/no-network.test.ts` enforces the second.
- **Read-only on logs.** The only file sayswho writes is the one named by `--out`.
- **Wording.** Output states what the log shows ("no passing run found after the last edit"). It never says
  the agent lied or was wrong. A test checks the renderers for such words.
- **Deterministic output.** No clocks, no random ids, no generation timestamps.

## Changing claim patterns

The claim corpus (`fixtures/corpus/claims.jsonl`) is labelled independently of the patterns in `src/claims/`.

- Add corpus lines for the sentences you care about first, labelled by what a careful reader would say the
  agent asserted about the whole project. Follow [docs/claims.md](docs/claims.md): hedges, plans, subset claims,
  vague claims and file claims are labelled with an empty `claims` list.
- Then change the patterns. Never relabel a line to make a pattern pass.
- Run `npm run corpus:update` to regenerate [docs/claim-accuracy.md](docs/claim-accuracy.md) and commit it. The
  suite requires overall precision of at least 95%, overall recall of at least 80% and at least 90% precision
  for each kind.

## Adding or fixing a runner

- Capture the tool's real output, passing and failing, bare and through `| tail -5`, in a throwaway project.
  Replace the project path with `/home/dev/acme-api` and store the files under
  `fixtures/runner-output/<runner>/`, noting the tool version and exact command in the README there.
- A parser is marked verified in [docs/runners.md](docs/runners.md) only when its fixtures come from the real
  tool. Parsers written from documentation stay marked unverified.

## Pull requests

- Keep a pull request to one change, with tests.
- Run `npm run lint && npm run typecheck && npm run check:dist && npm test` before pushing. CI runs the same
  gates on Node 22 and 24, and runs the committed `dist/` on Node 20, 22 and 24 on Linux and macOS.
- Add a line to `CHANGELOG.md` under "Unreleased" for anything a user would notice.
- Commit messages follow [Conventional Commits](https://www.conventionalcommits.org/) (`fix: …`, `feat: …`).

By contributing you agree that your contribution is licensed under the [MIT licence](LICENSE), and to follow
the [code of conduct](CODE_OF_CONDUCT.md).
