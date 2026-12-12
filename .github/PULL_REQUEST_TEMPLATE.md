## What this changes

<!-- One or two sentences. Link the issue if there is one. -->

## How it was checked

<!-- Commands you ran and what they showed. -->

## Checklist

- [ ] `npm run lint && npm run typecheck && npm test` pass
- [ ] `npm run bundle` was run and `dist/` is committed, if `src/` changed
- [ ] New fixtures are synthetic: no content from a real session log, no real paths or project names
- [ ] Claim patterns changed: corpus lines were added first, none was relabelled to fit, and `npm run corpus:update` was run
- [ ] Runner parser added or changed: fixtures come from the real tool, or `docs/runners.md` marks it unverified
- [ ] User-visible wording states what the log shows and does not judge the agent
- [ ] `CHANGELOG.md` has a line under "Unreleased" for anything a user would notice
