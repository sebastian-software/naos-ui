# Contributing to Naos

Thanks for contributing! This guide covers setup (including a Rust-free path),
the command vocabulary, and the conventions CI enforces.

## Prerequisites

- Node.js ≥ 24
- pnpm 12.31.0 (pinned via `packageManager`; pnpm switches to the pinned version
  automatically)
- Rust stable with the `wasm32-unknown-unknown` target — only for compiler
  work and `pnpm build:native`; see the JS-only workflow below for everything
  else

The fastest zero-setup path is the devcontainer (`.devcontainer/`), which
provisions Node 26, pnpm, and the Rust toolchain with the
`wasm32-unknown-unknown` target, and runs `pnpm install` plus
`pnpm build:native` on create — a fresh clone can run `pnpm check` immediately.
It works locally and in GitHub Codespaces.

## Full Setup

```sh
pnpm install
pnpm build:native   # builds the Rust compiler binding (needs Rust stable)
pnpm check
pnpm test
```

`build:native` copies the binding into `packages/compiler/native/` and keeps
the current platform package in sync, since the native loader prefers the
platform package when present.

## JS-Only Workflow (no Rust toolchain)

TypeScript, docs, and example contributors can skip Rust entirely:

```sh
pnpm install
pnpm fetch:native   # installs a prebuilt compiler binding
pnpm check:js       # all JS/TS gates (no cargo)
pnpm test:packages  # all package test suites
```

`fetch:native` tries the published npm platform package first, then the
latest `native-binding-<OS>` CI artifact via an authenticated GitHub CLI
(`gh auth login`), and also accepts an explicit source with
`--from <naos-node.node | platform-package.tgz>`. The installed binding
matches its source release or CI run — if your change touches
`crates/`, you need the full setup so generated code and native types match
your sources.

## Command Vocabulary

| Command | What it covers |
| --- | --- |
| `pnpm check` | every static gate: API conventions, dependency boundaries, release set, native types, TypeScript, virtual & primitives size budgets, docs types, doc samples & Markdown links, Rust |
| `pnpm check:js` | the same gates without the Rust half |
| `pnpm check:doc-samples` | compiles fenced `tsx` samples, type-checks `ts`/`tsx` samples, and validates relative Markdown links and anchors |
| `pnpm test` | repository checks (`test:repo`), playground (`test:playground`), showcase (`test:showcase`), package test suites (`test:packages`), and Rust workspace tests (`test:rust`) |
| `pnpm test:packages` | package test suites only |
| `pnpm lint` | oxlint, Prettier check, clippy |
| `pnpm format` | write Prettier formatting |
| `pnpm build` | build every package |
| `pnpm verify:fresh-project` | copy `templates/starter`, install packed tarballs, type-check, build |
| `pnpm sync:agent-guide` | rewrite the file blocks in `docs/agents.md` from `templates/starter` |

Browser tests live in the examples:
`pnpm --filter @naos-ui/example-counter test`.

## Commit and PR Conventions

- Commits follow [Conventional Commits](https://www.conventionalcommits.org/)
  (`feat(scope): …`, `fix: …`, `build: …`, `docs: …`) — release-please derives
  versions and changelogs from them, so the type and scope matter.
- CI must be fully green. The Quality Gates job in `.github/workflows/ci.yml`
  runs individual steps for dependency boundaries, native binding build,
  release set, native types, TypeScript, virtual and primitives bundle size
  budgets, docs type-checks, Rust formatting, `pnpm lint`, `pnpm test`,
  example and site builds/type-checks, and `pnpm test:packages` on Node 24.
- Dependency updates are managed by Renovate; please do not add Dependabot
  config or manual bump PRs.
- Public framework types use the `Naos` prefix (enforced by
  `check-api-conventions`), and foundation packages must not import outward
  layers (enforced by `check-dependency-boundaries`).

## Security

See [SECURITY.md](SECURITY.md) — report vulnerabilities privately via GitHub
Security Advisories, not public issues.
