# MVP Verification Checklist

> **Historical document.** Superseded by
> [CONTRIBUTING.md](../CONTRIBUTING.md#command-vocabulary). This checklist
> predates the release and leaves out gates CI now runs, such as `pnpm check`
> and `pnpm lint`; parts of its coverage list, such as "without a framework
> runtime", changed with [RFC 0009](rfcs/0009-shared-runtime-kernel.md).

This checklist records the commands and manual checks expected before declaring
the current compiler MVP healthy.

## Required Commands

Run these commands from the workspace root.

```sh
pnpm install
pnpm build:native
cargo fmt --check
cargo clippy --all-targets --all-features -- -D warnings
cargo test --workspace
pnpm check-types
pnpm test
pnpm --filter @naos-ui/example-counter type-check
pnpm --filter @naos-ui/example-counter build
pnpm --filter @naos-ui/example-counter test
pnpm verify:fresh-project
```

## Expected Coverage

Rust core:

* OXC rejects invalid TSX before transform-specific analysis.
* Function component analysis infers tag name, props, state, computed values,
  effects, events, host helper usage, options, imports, and the returned TSX
  template.
* Unsupported public-authoring aliases produce clear compiler errors.
* The OXC AST analyzer owns `.wc` import discovery, component entrypoint
  discovery, local authoring declarations, host helper detection, and lowering
  of returned JSX into the owned compiler IR.
* Reactive dependency guards come from OXC expression walks and fixture-backed
  expected outputs, including comments, template literals, regex literals, and
  lexical callback bindings.
* Production compiler sources contain no legacy `TemplateParser` and no
  `panic!`, `unwrap()`, `expect()`, or `unreachable!` paths.
* Codegen emits native `HTMLElement` classes without a framework runtime.
* Props synchronize with attributes.
* State writes update generated text, dynamic attributes, control-flow
  containers, and effects.
* Computed values are generated as read-only derived bindings.
* Effects run after mount/update and clean up on disconnect.
* Events dispatch native `CustomEvent` instances.
* Bare JSX event handlers compile to native `addEventListener()` callbacks;
  `on(handler, options?)` adds native listener options or exposes the
  invocation-scoped abort signal without adding a runtime wrapper.
* `host()` exposes a generated lifecycle handle with an `AbortSignal`.
* `<Show>` and keyed `.map()` compile as explicit control-flow containers.
* Unsupported JSX `.map()` and conditional expression children produce
  deterministic diagnostics pointing to keyed `.map()` and `<Show>`.
* Shadow DOM rendering supports style injection and slots.
* Generated classes reuse existing declarative shadow roots before any
  `attachShadow()` fallback.
* DSD prerender emits `<template shadowrootmode="open">`, supported initial
  values, scoped styles, slots, and DSD-only `data-naos-*` hydration markers.
* DSD hydration binds existing nodes, installs event listeners, reports
  development mismatches, and preserves the imperative remount path.
* PascalCase child component JSX rewrites to inferred kebab-case Custom Element
  tags.
* Dynamic `aria-*` values preserve `false` as `"false"`.

TypeScript packages:

* Authoring APIs expose typed function props, state, computed values, effects,
  DOM event helpers, host helpers, events, component options, and JSX.
* Authoring runtime stubs throw when used without the compiler.
* The Node wrapper exposes a typed native boundary.
* The Node wrapper exposes a typed Declarative Shadow DOM prerender boundary.
* The Vite plugin filters `.wc.tsx` modules, returns transformed code, and can
  emit optional DSD component metadata when prerendering is enabled.

Example app:

* The counter and toggle components build through Vite.
* The compiled elements render inside the browser.
* Clicking the button updates visible text.
* The `change` event carries a numeric detail payload to the host page.
* The toggle fixture exposes primitive `part`, `data-state`, and `aria-pressed`
  contracts.
* The `toggle-change` event carries a boolean detail payload to the host page.
* The generated `dsd.html` page renders Counter and Toggle shadow roots before
  custom-element upgrade.
* Delayed-upgrade browser tests verify DSD content is not cleared and becomes
  interactive after hydration.

Fresh project smoke:

* Local package artifacts pack successfully from the workspace.
* A temporary project outside the monorepo installs the packed Naos packages.
* The installed compiler package resolves the current-platform native binding.
* A minimal `.wc.tsx` component compiles through the installed Vite plugin.
* The built output contains the generated Custom Element registration and
  native `CustomEvent` dispatch.

## Commit Audit

The implementation history should include at least one Conventional Commit for
each milestone:

* M0: `docs: add compiler milestone plan`
* M1: workspace and toolchain scaffold
* M2: TypeScript authoring interface
* M3: Rust/OXC component analysis
* M4: Custom Element code generation
* M5: typed N-API boundary
* M6: Vite transform plugin
* M7: example app and browser smoke test
* M8: slots and Shadow DOM styling
* M9: documentation and verification checklist
* M10-M16: v2 reactive APIs, control flow, Web composition helpers, primitive
  contracts, and OXC AST analyzer refactor

Use this command to inspect the local sequence:

```sh
git log --oneline --decorate --max-count=20
```

## Release Readiness Gates

Before a public prerelease, add or confirm:

* CI coverage for Linux, macOS, and Windows native builds.
* Published package layout for native binaries.
* Source maps for transformed modules.
* Span-based diagnostics for unsupported syntax.
* Documented CSS strategy for imported styles and Vanilla Extract.
* Fixture coverage for accepted and rejected TSX patterns.
