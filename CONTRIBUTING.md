# Contributing

This repository ships **one pet plugin**: the floating companion for the DSH Web
GUI plus every pet asset under `assets/`. The dsh-web market build reads `assets/`
from this repository's pinned submodule commit, so marketplace pets live in
`assets/<id>/` here. Only the pets listed in `package.json` `files` ship inside
the npm package; the other `assets/<id>/` pets ship through the market
(`dsh-market.com` / Workshop) and install on demand into `$DSH_HOME/pets/<id>`.

## Development

```sh
pnpm install
pnpm typecheck
pnpm test
pnpm build
```

## Assets

`assets/<id>/` holds a pet manifest (`pet.json`, `petManifestVersion: 2`) plus
its spritesheet or frame tracks and previews. `pnpm test` validates the manifest
shape; `scripts/dsh-pet-migrate-v2.mjs` migrates a v1 manifest to v2 and refuses
to write output that the runtime parser would reject.

Only the pets listed in the `files` whitelist of `package.json` ship with the npm
package. Everything else stays installable through the market so the package
stays small.

## Commit and review

Use Conventional Commits (`feat(pet): ...`, `fix(pet): ...`). Do not use emoji
in code, comments, documentation, or commit messages. Behaviour changes need a
test; UI-only changes need at least a mount assertion.

Non-trivial changes also add or update a decision record under
[`.agents/notes/`](.agents/notes/README.md); that README owns the layout,
the format and when a record is required.

## Release

The family release aligns this package to the same `X.Y.Z` as
`@linxin666/dsh-web-all`, because the dsh-web aggregate pins this package by
exact version and its release tests require equality. Publish this satellite
before the dsh-web release tag: bump `version` in `package.json`, add the
matching `docs/release-notes/vX.Y.Z.md` (required by `release.yml`), run the
release gates, commit both files, then push `main` and the tag.

`main` is protected by ruleset `main-branch-policy` (PR with 0 required
approvals plus the check `migrate script, typecheck, test and build`, no
non-fast-forward, no deletion). Only the named `bypass_actors` users can push
`main` directly (currently `zhu1090093659` and `Aa728848`, read live with
`gh api repos/zhu1090093659/dsh-pet/rulesets`); everyone else merges a PR
with the required check green before tagging a commit on `origin/main`.

Local gates matching `release.yml` before tagging:

```sh
pnpm install --frozen-lockfile --ignore-scripts
node --test scripts/dsh-pet-migrate-v2.test.mjs scripts/dsh-pet.test.mjs
pnpm typecheck
pnpm test
pnpm build
git push origin main
git tag vX.Y.Z
git push origin vX.Y.Z
```

If publish succeeded but registry propagation or Release creation failed,
rerun the existing tag via `release.yml` `workflow_dispatch` (`tag` input)
instead of moving the tag; the workflow skips an already-published version.

The tag is the release switch. `.github/workflows/release.yml` reruns the CI
gates, refuses to publish when `package.json` disagrees with the tag, publishes
to npm, verifies the version resolves from the registry, and creates the GitHub
Release. It needs the repository secret `NPM_TOKEN` (an npm automation token for
the `@linxin666` scope).

