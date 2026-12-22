# Naos

Naos is a TSX compiler for native interface elements.

Write declarative TypeScript and TSX. Naos compiles that source into
lightweight Web Components for design systems, embedded widgets, CMS pages, and
classic web applications.

No React runtime. No virtual DOM. Just typed components shaped into native
elements. Generated modules can import a small, tree-shakeable shared execution
kernel, but it is not a framework runtime.

## Why the Name?

Naos (say `NAH-oss`) takes its name from the _naós_ (ναός), the inner chamber
of a Greek temple — the structural core the surrounding columns and façade are
built to hold and protect.

The reference is loose, not literal: architecture, proportion, and a load-bearing
core rather than mythology or a direct translation. That felt right for a
compiler whose job is to turn typed interface code into native interface elements
without carrying a framework runtime along for the ride. The components ship as
the `@naos-ui` package family.

```tsx
import { computed, event, state } from "@naos-ui/core"

export type CounterProps = {
  label?: string
}

export function Counter({ label = "Count" }: CounterProps = {}) {
  const count = state(0)
  const text = computed(() => `${label}: ${count()}`)
  const change = event<number>("change")

  return (
    <button
      part="button"
      data-count={count()}
      onClick={() => {
        count.set(count() + 1)
        change.emit(count())
      }}
    >
      {text()}
    </button>
  )
}
```

The generated module defines a Custom Element, synchronizes props and
attributes, updates text and dynamic attributes, dispatches native
`CustomEvent`s, and can render into Shadow DOM with styles and slots.

## Status And Versioning

Naos 1.x ships a coordinated package set under semantic versioning:

- **1.x follows semver for all packages (including Preview).** Breaking changes
  to Preview packages wait for a major release.
- **Only Experimental packages may break in minors**, and any breaking change
  in an Experimental package is explicitly flagged in [CHANGELOG.md](CHANGELOG.md).
- Internal subpaths (such as `@naos-ui/runtime/internal`) are compiler-facing
  contracts and carry no semver promise.

See [Packages](sites/docs/app/routes/reference/packages.mdx#stability-tiers) for
each package's stability tier.

The current 1.x implementation provides:

- typed TypeScript authoring API and JSX surface
- PascalCase function component authoring with kebab-case Custom Element output
- `state()`, `computed()`, `effect()`, `onConnected()`/`onDisconnected()`,
  `clx()`, and experimental `formControl()` authoring primitives
- `<Show>`, `<Switch>`/`<Match>`, `<For>`, `<Index>`, and keyed `.map()`
  compile-time control flow, including `motion="flip"` reorders and
  `<For virtual>` list virtualization through `@naos-ui/virtual`
- Rust/OXC TSX parse validation and compiler analysis
- native Custom Element code generation with an imperative or optional
  template-cloning DOM backend
- Declarative Shadow DOM prerender output and hydration for explicit static
  HTML paths
- typed N-API boundary and Node wrapper, plus a WebAssembly compiler fallback
- Vite plugin and a bundler-agnostic unplugin transform
- experimental `@naos-ui/primitives` package built from `.wc.tsx` sources
- optional router, data, actions, motion, and testing packages
- Ardo-rendered docs plus linked static demos with Playwright browser gates
- shared constructable stylesheets per component and default/named slots

Start with [docs/README.md](docs/README.md) for the guided documentation path.
Use [docs/compiler-limitations.md](docs/compiler-limitations.md) for the current
accepted syntax boundary.

## Why This Exists

Web Components are the browser platform's reusable component primitive. The
ecosystem already has mature ways to build them: runtime libraries, framework
adapters, full compilers, and design-system toolkits. Naos explores a focused
point in that landscape:

- Rust owns compiler semantics.
- TypeScript owns authoring types, package ergonomics, and Vite integration.
- The browser receives native Custom Elements.
- The component model stays deliberately small and statically analyzable.

The bet is that a narrow compiler can give design-system and embedded-widget
teams a useful middle ground: more structure than hand-written Custom Elements,
less runtime surface than framework-backed wrappers.

## Good Fit

Naos is aimed at:

- design-system packages that need framework-neutral output
- embedded widgets that should not bring an app framework with them
- multi-framework product surfaces where Custom Elements are the stable
  integration contract
- teams that want strong TypeScript authoring types but prefer compiler-owned
  runtime semantics
- experiments in Rust-based frontend tooling built on OXC

It is not trying to be:

- a React compatibility layer
- a Solid runtime
- a general application framework
- a virtual DOM renderer
- a drop-in replacement for Lit, Stencil, Svelte, Vue, or Angular

## Quick Start

To start a new project, ask your coding agent:

```text
Create a Naos project. Follow https://naos-ui.dev/agents.md
```

The [agent setup guide](docs/agents.md) lists every file and command for a
Naos + Vite starter and how to check that it builds. You can follow it by hand
too.

To add Naos to an existing project, install the public packages:

```sh
pnpm add @naos-ui/core @naos-ui/runtime
pnpm add @naos-ui/primitives @naos-ui/router
pnpm add -D @naos-ui/compiler @naos-ui/vite @naos-ui/cli @types/node
```

For repository development, install dependencies and build the local native
binding from the workspace root.

```sh
pnpm install
pnpm build:native
```

Configure TypeScript for the automatic JSX runtime.

```json
{
  "compilerOptions": {
    "allowImportingTsExtensions": true,
    "jsx": "react-jsx",
    "jsxImportSource": "@naos-ui/core",
    "noEmit": true,
    "types": ["vite/client"]
  }
}
```

Add the Vite plugin.

```ts
import { defineConfig } from "vite"
import { naos } from "@naos-ui/vite"

export default defineConfig({
  plugins: [naos()],
})
```

The Vite plugin also emits a `naos-manifest.json` build artifact that lists the
compiled components and marks the ones that can be prerendered to Declarative
Shadow DOM. It does not write HTML itself. Use `naos({ manifestFile: false })`
for builds that never need the manifest.

Create a `.wc.tsx` file and import it from your app.

```ts
import "./counter.wc.tsx"
```

Use the first packaged primitives when you want a compiled baseline UI surface.
Import each element you use from its own subpath, so a page only ships those
elements:

```ts
import "@naos-ui/primitives/button"
import "@naos-ui/primitives/select"
import "@naos-ui/primitives/select-item"
```

The package entry, `import "@naos-ui/primitives"`, registers every element,
which is about 185 kB min+gzip. Use it only when a page really needs all of
them, such as a component gallery.

The primitive package ships experimental actions, form controls, collections,
overlays, and feedback elements; the form controls are form-associated Custom
Elements. See the
[primitives README](packages/primitives/README.md) and the
[component catalogue](https://naos-ui.dev/reference/components/) for the
current list. All primitives remain experimental until labels, validation,
disabled propagation, and cross-browser form behavior are fully documented and
tested.

Run the example.

```sh
pnpm --filter @naos-ui/example-counter build
pnpm --filter @naos-ui/example-counter test
```

The public site is split into Ardo-rendered docs at the root and linked static
Naos demos under `/demos/`. The demos cover reactive state, events, primitive
parts/slots/state attributes, PascalCase composition, CSS variables, packaged
`@naos-ui/primitives`, an optional `@naos-ui/router` Custom Element route shell
with loader/action flow, and a generated Declarative Shadow DOM page with
delayed custom-element upgrade. See
[docs/demos.md](docs/demos.md) for the docs/demo matrix, local commands, and
Pages workflow details.

## Authoring Model

Exported PascalCase functions are the preferred component declaration form. The
TypeScript name is the authoring contract. The compiler combines it with the
owning package's stable prefix: `Counter` in `@acme/widgets` becomes
`acme-widgets-counter`. Add `naos.tagPrefix` to that package's `package.json`
when a shorter public namespace is intentional. Package versions never change
the tag.

```tsx
import { Show, computed, event, state, type ComponentOptions } from "@naos-ui/core"
import css from "./button.css?inline"

export type ButtonProps = {
  label?: string
}

export const options = {
  styles: [css],
} satisfies ComponentOptions

export function Button({ label = "Save" }: ButtonProps = {}) {
  const pressed = state(false)
  const stateLabel = computed(() => (pressed() ? "Pressed" : "Idle"))
  const submit = event<{ label: string }>("submit")

  return (
    <button
      part="root control"
      data-state={pressed() ? "on" : "off"}
      aria-pressed={pressed()}
      onClick={() => {
        pressed.set(true)
        submit.emit({ label })
      }}
    >
      <slot name="icon" />
      {label}
      <Show when={pressed()} fallback={<span part="indicator">Idle</span>}>
        <span part="indicator">{stateLabel()}</span>
      </Show>
    </button>
  )
}
```

PascalCase components can be nested without caring about the native tag name.
The compiler rewrites the JSX tag and keeps `.wc` imports as side-effect imports
so the nested element is registered.

```tsx
import { Button } from "./button.wc.tsx"

export function Toolbar() {
  return <Button label="Save" />
}
```

Current APIs:

- exported PascalCase functions with typed props
- optional `export const options satisfies ComponentOptions` for CSS styles
- `state(initialValue)` for writable local state
- `computed(() => value)` for read-only derived values
- `effect(() => cleanup?)` for lifecycle side effects
- `onConnected()` and `onDisconnected()` for host lifecycle callbacks
- `event<Detail>(name)`
- JSX-owned event names with bare handlers or `on(handler, options?)`
- `host()` for element, root, update, and abort-signal access
- `clx()` for class composition
- experimental `formControl()` for form-associated elements
- `<Show>`, `<Switch>`/`<Match>`, `<For>`, `<Index>`, and keyed `.map()` as
  explicit compile-time control flow, with `<For motion="flip">` and
  `<For virtual>`
- typed JSX intrinsic elements and common DOM/event attributes

For the full path from install to authoring, styling, DSD, tooling, and
troubleshooting, see [docs/README.md](docs/README.md). For authoring details,
see [docs/authoring.md](docs/authoring.md).

## Packages

```txt
Foundations
  @naos-ui/core          Authoring API and JSX runtime types
  @naos-ui/runtime       Shared kernel for generated elements
  @naos-ui/motion        Framework-free motion kernels for generated output and primitives
  @naos-ui/virtual       List virtualization engine behind <For virtual>
  @naos-ui/data          Framework-free reactive data primitives
  @naos-ui/actions       Action and form-action primitives
  @naos-ui/compiler      Node wrapper around the Rust compiler
  @naos-ui/compiler-wasm WebAssembly compiler fallback
  @naos-ui/compiler-*    Platform-specific optional native compiler bindings

Optional layers and adapters
  @naos-ui/primitives    Accessible native Custom Element primitives
  @naos-ui/testing       Mount, flush, and inspect helpers for component tests
  @naos-ui/router        Tiny platform router for Custom Element app shells
  @naos-ui/vite          Vite transform and build manifest integration
  @naos-ui/unplugin      Bundler-agnostic transform for Rollup, esbuild, webpack, and Rspack
  @naos-ui/cli           Minimal compile, prerender, and info commands
  @naos-ui/data-convex   Convex adapter for Naos data primitives
```

```text
Applications and examples
          |
          v
Optional layers and adapters
  primitives, testing, router, vite, unplugin, cli, data-convex
          |
          v
Foundations
  core, runtime, motion, virtual, data, actions, compiler, compiler-wasm
```

Optional packages may depend on Naos foundations. Foundations never import
optional product layers. CI checks both source imports and package manifests
against `scripts/dependency-layers.mjs`, so this boundary is enforced rather
than conventional.

`@naos-ui/runtime` is a shared kernel, not a component runtime. Since RFC 0009,
generated elements import invariant mechanics from `@naos-ui/runtime/internal`:
lifecycle sequencing, dirty tracking, flush and effect scheduling, listener
abort scopes, style-sheet adoption, and minimal-move keyed DOM reordering. The
compiler still emits what each component updates. The kernel must not grow
into a virtual DOM, hook system, component base class, or framework runtime.
See [docs/runtime-boundary.md](docs/runtime-boundary.md).

## Architecture

```text
.wc.tsx source
  -> Vite plugin filter
  -> @naos-ui/compiler typed wrapper
  -> optional @naos-ui/compiler-* native package
  -> naos-node N-API module
  -> naos-core Rust compiler
  -> OXC TSX parse validation
  -> component analysis and code generation
  -> native Custom Element JavaScript
```

The TypeScript packages stay thin. They provide types, authoring stubs, runtime
helpers, and bundler integration. The Rust crates own parsing, analysis, and
output decisions.

Component styles use Vite `?inline` CSS text imports:

```ts
import { type ComponentOptions } from "@naos-ui/core"
import css from "./button.css?inline"

export const options = {
  styles: [css],
} satisfies ComponentOptions
```

Naos treats CSS as flat text. Each component module turns its
`styles` into one shared constructable stylesheet that every instance adopts;
prerendered DSD inlines the CSS as `<style>`. Vite owns CSS loading; CSS
custom properties are the supported theming boundary.

The normal Vite transform emits imperative Custom Element modules. When a build
uses an explicit prerender entry point, Declarative Shadow DOM is the default
HTML output for Naos components. The generated client class adopts an existing
declarative shadow root before any `attachShadow()` fallback, binds internal
`data-naos-*` hydration markers, throws a clear development mismatch error,
and remounts imperatively in production when a stale prerender artifact cannot
be hydrated.

## Landscape

This section is a product-positioning snapshot from June 2026. It is meant to
explain where Naos fits, not to rank mature projects against an MVP.

| Tool or category               | Authoring model                                             | Runtime or output model                                           | Strong fit                                                                           | How Naos differs                                                                              |
| ------------------------------ | ----------------------------------------------------------- | ----------------------------------------------------------------- | ------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------- |
| Native Custom Elements         | JavaScript classes extending `HTMLElement`                  | Browser-native Custom Elements                                    | Maximum platform control and minimum dependency surface                              | Adds typed TSX authoring and compiler-generated boilerplate                                   |
| Lit                            | `LitElement`, reactive properties, tagged template literals | Lightweight Lit runtime and reactive update cycle                 | Mature web component libraries with broad docs and ecosystem                         | Avoids a template/runtime library and compiles a narrow TSX subset to direct DOM code         |
| Stencil                        | TypeScript, JSX, and CSS compiler for Web Components        | Compiler-generated Custom Elements                                | Production component libraries that need a complete Web Component compiler toolchain | Closest category neighbor, but Naos is Rust/OXC-first and intentionally smaller               |
| FAST                           | Web Component libraries and design-system foundation        | FAST element/runtime model and component packages                 | Design systems aligned with FAST/Fluent patterns                                     | Does not provide a design system or runtime foundation package                                |
| Svelte custom elements         | Svelte components compiled behind a Custom Element wrapper  | Svelte component lifecycle wrapped as a custom element            | Teams already building in Svelte that need custom-element distribution               | The source component is the Custom Element contract itself, not a wrapped framework component |
| Vue custom elements            | Vue component APIs through `defineCustomElement()`          | Native Custom Element constructor backed by Vue's component model | Vue teams publishing embeddable components                                           | Does not bring Vue's component/runtime model into the element                                 |
| Angular Elements               | Angular components packaged as Custom Elements              | Angular component model exposed through Custom Elements           | Angular organizations integrating with non-Angular hosts                             | Not an adapter for a full application framework                                               |
| Atomico                        | Function and hooks style authoring for Web Components       | Small library with hooks and virtual DOM concepts                 | React-like function authoring for Web Components                                     | Keeps the authoring API compile-time only and avoids a client-side virtual DOM                |
| Hybrids                        | Declarative object and functional component model           | Framework API over Web Components                                 | Functional/declarative Web Component applications and libraries                      | Uses Rust compiler analysis instead of a runtime object model                                 |
| Preact custom element wrappers | Preact component registered as a custom element             | Preact runtime wrapped behind Custom Elements                     | Preact teams needing simple Custom Element interop                                   | Does not wrap a Preact component or runtime                                                   |
| Solid custom elements          | Solid integration for Custom Web Components                 | Solid primitives exposed through Custom Elements                  | Solid teams that want custom-element distribution                                    | Solid-inspired ergonomics without depending on Solid runtime semantics                        |
| Mitosis                        | JSX source compiled to many frameworks                      | Framework-specific generated outputs                              | Design systems that must target React, Vue, Svelte, Angular, Solid, Qwik, and more   | Targets one output deliberately: native Custom Elements                                       |

Stencil is the closest established category neighbor because it is also a
complete, established compiler ecosystem. Naos is a focused experiment in
what a smaller Rust/OXC-first compiler can provide with a deliberately narrow
authoring boundary and no framework runtime goal.

## Development

See [CONTRIBUTING.md](CONTRIBUTING.md) for the full setup — including the
devcontainer and a JS-only workflow (`pnpm fetch:native`) that needs no Rust
toolchain. Build and test from the workspace root.

```sh
pnpm install
pnpm build:native
pnpm build:docs
pnpm check-native-types
pnpm check
pnpm test
pnpm --filter @naos-ui/example-counter type-check
pnpm --filter @naos-ui/example-counter build
pnpm --filter @naos-ui/example-counter test
```

Linting and formatting cover both languages, and CI enforces all of it via
`pnpm lint`: `oxlint` (JS/TS lint, `--deny-warnings`), Prettier
(`pnpm format:check`; run `pnpm format` to write), and `cargo clippy` plus
`cargo fmt --check` on the Rust side. Editor defaults live in
`.editorconfig`.

Workspace layout:

- `crates/naos-core`: Rust compiler analysis and code generation
- `crates/naos-node`: N-API wrapper around the Rust core
- `packages/compiler`: typed Node loader for optional native bindings
- `packages/compiler-*`: platform-specific native compiler packages
- `packages/compiler-wasm`: WebAssembly compiler fallback
- `packages/cli`: minimal compile, prerender, and info commands
- `packages/core`: authoring API and JSX types
- `packages/runtime`: shared kernel for generated elements
- `packages/motion`, `packages/virtual`: motion and list virtualization engines
- `packages/data`, `packages/data-convex`, `packages/actions`: data resources,
  the Convex adapter, and action primitives
- `packages/primitives`, `packages/router`, `packages/testing`: primitive
  elements, the app-shell router, and component test helpers
- `packages/vite`: Vite plugin and build manifest integration
- `packages/unplugin`: bundler-agnostic transform for Rollup, esbuild, webpack, and Rspack
- `templates/starter`: the starter project that the [agent setup guide](docs/agents.md) shows file by file
- `examples/counter`: browser smoke-test example and static DSD output
- `examples/tasks`: task board example app
- `sites/docs`: Ardo documentation site for Naos guides and API reference
- `sites/playground`, `sites/showcase`: in-browser playground and showcase apps
- `benchmarks`: browser runtime benchmarks

Useful references:

- [Documentation learning path](docs/README.md)
- [Quickstart](docs/quickstart.md)
- [Authoring guide](docs/authoring.md)
- [Styling and Declarative Shadow DOM](docs/styling-and-dsd.md)
- [API reference](docs/api-reference.md)
- [Compiler limitations](docs/compiler-limitations.md)
- [CLI](docs/cli.md)
- [Declarative Shadow DOM plan](docs/declarative-shadow-dom-plan.md)
- [Native distribution](docs/native-distribution.md)
- [Docs and demos](docs/demos.md)
- [Troubleshooting](docs/troubleshooting.md)
- [MDN Web Components](https://developer.mozilla.org/en-US/docs/Web/API/Web_components)

## License

Apache-2.0
