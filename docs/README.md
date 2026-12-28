# Naos Documentation

This directory holds the source-level documentation for Naos. Start with the
learning path if you are new; use the reference pages once you know the
workflow. Pages under [Historical and planning documents](#historical-and-planning-documents)
record past plans and are not a description of current behavior.

The docs site publishes some of these pages unchanged: the agent setup guide,
data, actions, accessibility, the 2.0 migration guide, CLI, troubleshooting, compiler diagnostics,
compiler limitations, platform support, security, and the router README.
`sites/docs/scripts/mirror-docs.mjs` copies them into the site on every docs
build, so edit them here. Their relative links have to point at files that
exist, or the docs build fails.

## Learning Path

1. [Introduction](../README.md)
   Explains what Naos is, where it fits, and why the compiler stays narrow.
2. [Quickstart](quickstart.md)
   Installs the packages, configures TypeScript and Vite, writes a component,
   and points to the demo commands. The [agent setup guide](agents.md) has the
   same starter as a step-by-step guide that coding agents can follow, served
   at <https://naos-ui.dev/agents.md>.
3. [Authoring](authoring.md)
   Defines component files, props, state, computed values, effects, events,
   host helpers, control flow, keyed lists, slots, parts, and primitive
   contracts. Its [Vite setup](authoring.md#vite-setup) section covers the
   transform plugin and its default `.wc.tsx` filter.
4. [Styling and Declarative Shadow DOM](styling-and-dsd.md)
   Describes CSS imports, Shadow DOM output, explicit prerendering, hydration
   markers, and mismatch behavior.
5. [Testing components](testing.md)
   Sets up Vitest with the `naos()` plugin and `@naos-ui/testing`.
6. [Migrating from 1.x to 2.0](migration-2.md)
   Covers opt-in attribute reflection and the update behavior to check when you
   upgrade.
7. [Troubleshooting](troubleshooting.md)
   Covers native binding loading, untransformed files, unsupported syntax,
   tag names, DSD output, and the runtime and loader error messages.

## Guides

* [Data resources](data.md): fetch, subscription, paginated and paged-window
  resources from `@naos-ui/data`.
* [Actions](actions.md): component-local actions and form actions from
  `@naos-ui/actions`.
* [App rendering](app-rendering.md): request-scoped route rendering with
  `renderApp()` and client snapshot restore.
* [Progressive enhancement with localized DSD](dsd-progressive-enhancement.md):
  localized two-instance DSD build recipe, asset sizes, cross-browser
  node/focus verification, and limits for downstream control libraries.
* [Router](../packages/router/README.md): routes, loaders, actions, nested
  layouts, prefetch, `basePath`, and current limits.
* [Virtualization](../packages/virtual/README.md): `<For virtual>` and the
  `@naos-ui/virtual` engine.
* [Primitives](../packages/primitives/README.md): the experimental primitive
  Custom Elements.
* [Accessibility](accessibility.md): what the primitives and the router do
  today, and the known gaps.
* [Security of bound data](security.md): escaping, URLs, spreads, prerendered
  HTML, router redirects, and Trusted Types.

## Reference

* [API reference](api-reference.md): the public package and authoring API.
* [CLI](cli.md): `naos compile`, `naos prerender`, and `naos info`.
* [Compiler limitations](compiler-limitations.md): the accepted and rejected
  TSX boundary.
* [Compiler diagnostics](compiler-diagnostics.md): every `NAOS_*` diagnostic
  code.
* [Generated output contract](generated-output-contract.md): which parts of
  the generated code are semver-stable.
* [Runtime boundary](runtime-boundary.md): what `@naos-ui/runtime` does and
  doesn't do.
* [Platform support](platform-support.md): Node.js, native compiler
  platforms, and the browser features Naos relies on.
* [Native distribution](native-distribution.md): optional native compiler
  packages, loader order, and local native builds.
* [Demos](demos.md): the demo sections and the compiler capabilities they
  prove.
* [Conformance fixtures](conformance-fixtures.md): the compiler's accepted and
  rejected fixture suite.

## Contributing and Releases

* [CONTRIBUTING.md](../CONTRIBUTING.md): setup, the command vocabulary, and
  commit conventions. It lists the checks CI runs.
* [npm publishing](npm-publishing.md): the release runbook, including the docs
  status pass.
* [Comparisons homepage copy](comparisons-homepage.md): the short version of
  the comparison pages on the docs site.

## Design Records

* [Architecture Decision Records](adrs/README.md), with each ADR's status.
* [Requests for Comments](rfcs/README.md), with each RFC's status.
* [Virtualization landscape](research/virtualization-landscape.md): the
  research note behind RFC 0011.
* [Agent design specs](superpowers/README.md): design specs from July 2026 and
  where each one landed.

## Historical and Planning Documents

These pages carry a banner at the top. They explain how decisions were made,
but they don't describe current behavior.

* [v0.1 milestone plan](v0.1-milestone-plan.md)
* [Product readiness roadmap](product-readiness-roadmap.md)
* [Declarative Shadow DOM plan](declarative-shadow-dom-plan.md)
* [MVP verification checklist](mvp-verification.md), superseded by
  CONTRIBUTING.md
* [React 19 adaptation review](react-19-adaptation.md)
* [Async lifecycle audit](async-lifecycle-audit.md)
* [Base UI primitive architecture audit](base-ui-primitive-architecture-audit.md)
* [Primitive migration matrix: Zag to UI SDK](ui-sdk-primitive-migration.md)
* [UI SDK component backlog](ui-sdk-component-backlog.md)

## Verification

[CONTRIBUTING.md](../CONTRIBUTING.md#command-vocabulary) has the full set of
checks. A first pass from the workspace root:

```sh
pnpm install
pnpm build:native
pnpm check
pnpm test
pnpm --filter @naos-ui/example-counter test
```

Without a Rust toolchain, use `pnpm fetch:native` and `pnpm check:js` instead;
see CONTRIBUTING.md.
