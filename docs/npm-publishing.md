# npm Publishing

This runbook covers the coordinated Naos npm release. Release Please maintains
one product version, one release PR, one `naos-ui-v<version>` tag, and one GitHub
Release. That single GitHub Release publishes every package in the inventory
below at the same version. Use the manual workflow for dry runs, and to publish a
version whose release run failed (see [Recovering a Failed Release](#recovering-a-failed-release)).

The migration config pins `last-release-sha` to the existing `1.0.0`
multi-component release commit. Remove that override after the first successful
coordinated `naos-ui` release; Release Please otherwise keeps using the pinned
commit as its release boundary.

## Package Set

The public npm release set is generated from `scripts/release-set.mjs` and
verified by `pnpm check-release-set`:

<!-- release-set:start -->
| npm package | Workspace path |
| --- | --- |
| `@naos-ui/core` | `packages/core` |
| `@naos-ui/actions` | `packages/actions` |
| `@naos-ui/data` | `packages/data` |
| `@naos-ui/data-convex` | `packages/data-convex` |
| `@naos-ui/motion` | `packages/motion` |
| `@naos-ui/virtual` | `packages/virtual` |
| `@naos-ui/runtime` | `packages/runtime` |
| `@naos-ui/primitives` | `packages/primitives` |
| `@naos-ui/router` | `packages/router` |
| `@naos-ui/testing` | `packages/testing` |
| `@naos-ui/compiler` | `packages/compiler` |
| `@naos-ui/compiler-wasm` | `packages/compiler-wasm` |
| `@naos-ui/vite` | `packages/vite` |
| `@naos-ui/unplugin` | `packages/unplugin` |
| `@naos-ui/cli` | `packages/cli` |
| `create-naos` | `packages/create-naos` |
| `@naos-ui/compiler-linux-x64-gnu` | `packages/compiler-linux-x64-gnu` |
| `@naos-ui/compiler-linux-arm64-gnu` | `packages/compiler-linux-arm64-gnu` |
| `@naos-ui/compiler-linux-x64-musl` | `packages/compiler-linux-x64-musl` |
| `@naos-ui/compiler-linux-arm64-musl` | `packages/compiler-linux-arm64-musl` |
| `@naos-ui/compiler-darwin-x64` | `packages/compiler-darwin-x64` |
| `@naos-ui/compiler-darwin-arm64` | `packages/compiler-darwin-arm64` |
| `@naos-ui/compiler-win32-x64-msvc` | `packages/compiler-win32-x64-msvc` |
| `@naos-ui/compiler-win32-arm64-msvc` | `packages/compiler-win32-arm64-msvc` |
<!-- release-set:end -->

## How the Release Workflow Publishes

`.github/workflows/release.yml` runs on a published `naos-ui-v*` GitHub Release
or on a manual dispatch. Nothing is published until everything else has passed:

1. `validate` runs `pnpm check-release-set`, `pnpm check-native-types`,
   `pnpm check`, and `pnpm test`.
2. `native` builds each native package on its target runner, smoke-tests it,
   and packs it. The musl packages are cross-linked with `cargo zigbuild` and
   smoke-tested in a `node:<release version>-alpine` container, because a musl
   binary doesn't load on the glibc runner.
3. `js` builds the JavaScript packages and packs them.
4. `publish` waits for all of the above, checks the complete tarball set, and
   publishes it with `node scripts/publish-release.mjs`. A dry run runs
   `publish-dry-run` instead, which does the same with `--dry-run`.

Every job sets `timeout-minutes`, so a hung build fails the run instead of
holding the `npm-release` concurrency group. A timeout only counts once a runner
picks the job up: a job on a runner label GitHub has retired can still sit in
the queue for a day. `pnpm check-release-set` rejects the retired labels it
knows about (`macos-13` and `macos-14` among them), and the two macOS packages
build on `macos-latest` (arm64) and `macos-26-intel` (x64).

Only `publish` gets `id-token: write` and the `NPM_TOKEN` secret. The build
jobs and `publish-dry-run` have no publish credentials, so a dry run can't
publish even if a script change drops `--dry-run`.

Every package is packed with `node scripts/pack-release.mjs`, which runs
`pnpm pack`. pnpm replaces `workspace:` dependency specs with real versions and
adds the root `LICENSE`; `npm pack` and `npm publish` from a package directory
do neither. `node scripts/check-release-tarballs.mjs` unpacks every tarball and
fails on a `workspace:` or `catalog:` spec, a missing `LICENSE`, a missing
entry point or `files` entry, a wrong version, or a missing or duplicate
package.
`pnpm verify:fresh-project` packs with the same script.

`scripts/publish-release.mjs` publishes the native packages first, then the
JavaScript packages in the order of the table above, so `@naos-ui/compiler`
never lands before its native optional dependencies. Before each publish it asks
npm whether that exact version exists, and skips it if so. It publishes with
`--provenance` to the `latest` dist-tag.

Packages go straight to `latest` rather than to a staging dist-tag that is
promoted at the end. Moving a dist-tag through Trusted Publishing needs npm
11.21.0 or newer and the opt-in "Allow npm dist-tag" permission on every
package's trusted publisher. Until both are in place, a run that fails partway
leaves `latest` on mixed versions until a rerun finishes the release.

The release jobs run Node.js 26.13.1, which bundles npm 11.20.0. Trusted
Publishing needs npm 11.5.1 or newer. `pnpm check-release-set` rejects release
jobs pinned to an older Node, and `publish-release.mjs` checks the npm version
again before publishing anything.

## First Publish

The first publish is the bootstrap step that makes package settings available
on npmjs.com. After that, configure Trusted Publishing for every package.

Do the first publish from GitHub Actions, not from a local machine. A local
machine can only build its host-native package, while the release workflow
builds the complete native matrix on the matching hosted runners.

Prerequisites:

* The npm organization `naos-ui` exists, and the `create-naos` package name is
  available to it.
* The publisher is an owner of the `naos-ui` npm organization.
* The GitHub repository is public.
* The GitHub repository has a temporary `NPM_TOKEN` secret with publish access.
  Use a granular access token with read/write access to the `@naos-ui` scope
  and `create-naos`, and `Bypass 2FA` enabled for this bootstrap run. GitHub
  Actions can't answer an interactive one-time-password prompt.
* The release jobs use GitHub-hosted runners and Node.js 24.5.0 or newer
  (npm 11.5.1 or newer).

Local preflight:

```sh
npm whoami
npm org ls naos-ui
pnpm install --frozen-lockfile
pnpm check-release-set
pnpm check-native-types
pnpm build
pnpm check
pnpm test
node scripts/pack-release.mjs --out release-tarballs --js
node scripts/check-release-tarballs.mjs release-tarballs --expect js
```

Locally you can only pack the native package for your own platform, after
`pnpm build`. The release workflow packs and checks all of them on their target
runners.

Dry run:

1. Dispatch `.github/workflows/release.yml` with `dry_run=true`, on main or on
   the branch you want to test.
2. Confirm `validate`, every `native` job, and `js` pass.
3. Confirm `publish-dry-run` lists every package as `dry-run publish` (or
   `skip` for versions already on npm).

Publish:

* A published `naos-ui-v<version>` GitHub Release starts the workflow on its
  own.
* To publish by hand, dispatch the workflow on main with `dry_run=false`. The
  workflow's first job fails a manual publish from any other branch. It publishes the
  version in main's `package.json` files, built from main's current commit.

Afterwards, check that every package has the new version:

```sh
for name in $(node -e 'import("./scripts/release-set.mjs").then(({ publicPackages }) => console.log(publicPackages.map(({ name }) => name).join(" ")))'); do
  printf '%s ' "$name"; npm view "$name" dist-tags.latest
done
```

## Recovering a Failed Release

Rerunning is safe. The publish step skips every version that is already on
npm, so a rerun publishes only what's missing. npm versions are immutable, so
never try to republish an existing version with different contents.

* If a check, build, or pack job failed, nothing was published. Fix the cause
  and run the release again.
* If the publish job failed partway, fix the cause (often authentication) and
  rerun it. Packages that went out are skipped and the rest are published.

A `release: published` event runs the workflow file from the tag's commit, so
"Re-run jobs" on a release-triggered run uses the workflow as it was when the
tag was cut. If the fix is in the workflow or its scripts, merge it to main and
dispatch the workflow on main with `dry_run=false` instead.

### Publishing 1.2.0

The `naos-ui-v1.2.0` release run failed before publishing anything: no token
was configured, and its tag predates the current workflow. To publish 1.2.0:

1. Claim the `naos-ui` npm organization and the `create-naos` package name.
2. Add the `NPM_TOKEN` repository secret described under
   [First Publish](#first-publish). Trusted Publishing can only be configured
   once the packages exist.
3. Before another release PR merges (main must still be at version 1.2.0),
   dispatch the Release workflow on main with `dry_run=true` and check it.
4. Dispatch it on main with `dry_run=false`.

The packages are built from main at that point. That is the `naos-ui-v1.2.0`
commit plus whatever merged since, including this workflow fix and the
Node.js 24 minimum.

## Trusted Publishing Setup

After the first publish, configure a Trusted Publisher on npmjs.com for each
package:

* Provider: GitHub Actions
* Organization or user: `sebastian-software`
* Repository: `naos-ui`
* Workflow filename: `release.yml`
* Allowed actions: `npm publish`
* Environment name: empty, unless the release workflow starts using a protected
  GitHub environment

Don't delete the `NPM_TOKEN` secret until a release has published through OIDC:

1. Configure the trusted publishers.
2. Rename the `NPM_TOKEN` repository secret (for example to
   `NPM_TOKEN_DISABLED`) so the workflow can't see it, but keep the token.
3. Publish the next release. If it succeeds, OIDC works: delete the secret,
   revoke the token on npmjs.com, and set each package to disallow token
   publishing.
4. If the publish job fails with an authentication error, nothing was
   published. Rename the secret back to `NPM_TOKEN`, rerun the failed publish
   job, and fix the trusted publisher configuration before trying again.

## Docs Status Pass

Before merging a release PR, check the design docs against what the release
ships:

* Set each RFC that the release completes to Implemented (or Partially
  implemented) and name the version, in the RFC and in
  [the RFC index](rfcs/README.md).
* Add `Revised by:` or `Superseded by:` lines to ADRs whose decisions changed,
  and update [the ADR index](adrs/README.md).
* Replace "unreleased" in both indexes with the new version.

## Notes

The workflow keeps `--provenance` on publish commands. npm also generates
provenance automatically for public packages published from public GitHub
repositories through Trusted Publishing.

If a publish fails with authentication errors, check the exact workflow filename
configured on npmjs.com, that the publish job has `id-token: write`, that it runs
on a GitHub-hosted runner, and that its npm is 11.5.1 or newer.
