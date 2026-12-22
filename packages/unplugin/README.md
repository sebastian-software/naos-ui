# `@naos-ui/unplugin`

Bundler-agnostic Naos component transform built on
[unplugin](https://github.com/unjs/unplugin). One factory produces plugins
for Vite, Rollup, esbuild, webpack, and Rspack:

```ts snippet
import { naosPlugin } from "@naos-ui/unplugin"

// Rollup
export default { plugins: [naosPlugin.rollup({ domBackend: "auto" })] }

// esbuild
await build({ plugins: [naosPlugin.esbuild()] })

// webpack / Rspack
config.plugins.push(naosPlugin.webpack())
```

The plugin compiles `*.wc.tsx` modules to native Custom Elements as plain
JavaScript, so Rollup needs no TypeScript plugin for them. The output imports
`@naos-ui/runtime/internal` by name; resolve it like any other dependency (for
example with `@rollup/plugin-node-resolve`) or mark it external. It also reports
compiler diagnostics with code frames, and resolves `*.css?inline` imports
as inlined strings on bundlers without Vite's native `?inline` support.

## Supported bundlers

| Integration                                        | Package                |
| -------------------------------------------------- | ---------------------- |
| Vite (full-featured: manifest, DSD flags, reloads) | `@naos-ui/vite`        |
| Vite (transform only)                              | `naosPlugin.vite()`    |
| Rollup                                             | `naosPlugin.rollup()`  |
| esbuild                                            | `naosPlugin.esbuild()` |
| webpack                                            | `naosPlugin.webpack()` |
| Rspack                                             | `naosPlugin.rspack()`  |

Vite users should prefer `@naos-ui/vite`, which adds a `naos-manifest.json`
build artifact (with a Declarative Shadow DOM flag per component) and full
page reloads for edited components on top of the same compile step. Neither
plugin writes prerendered HTML; use `renderDeclarativeShadowDom()` for that.

## The escape hatch

For toolchains not covered here, `transformComponent({ filename, source })`
and `renderDeclarativeShadowDom(...)` from `@naos-ui/compiler` are the
stable, supported integration points — pure functions this plugin itself is
built on.

## Options

- `domBackend: "imperative" | "template" | "auto"`; `imperative` is the
  default.
- `mode: "development" | "production" | "auto"`: controls dev-only hydration
  throws, `inspect()` tracing, and duplicate-key warnings directly in the
  compiler. Defaults to the bundler's mode: webpack and Rspack `mode`
  (production when unset), esbuild's `process.env.NODE_ENV` define or, like
  esbuild itself, production only when all minification is on, `"auto"` under
  `naosPlugin.vite()` (emitting `import.meta.env?.DEV ?? true` for Vite to
  fold), and otherwise `"production"` when `process.env.NODE_ENV === "production"`.
  It's read per build, so one plugin instance can serve several builds.
- `dev`: boolean shorthand for `mode: "development"` (`true`) or
  `mode: "production"` (`false`). Ignored when `mode` is set explicitly.
- `minifyCss`: whether `?inline` CSS imports loaded by this plugin are
  minified (default `true` in production mode, `false` otherwise).
- `dts: true` writes a `<component>.wc.tsx.d.ts` declaration next to each
  component, with the element class, its typed properties and events, and
  its `HTMLElementTagNameMap` entry.
- `include` / `exclude`: regular expressions for the component files.

`?inline` CSS imports with a package specifier or an alias
(`some-pkg/theme.css?inline`, `@/theme.css?inline`) go through the bundler's
resolver, so they resolve like any other import.
