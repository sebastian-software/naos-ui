# `@naos-ui/unplugin`

Compiles `*.wc.tsx` components in Rolldown, tsdown, Rollup and Vite builds.
Built on [unplugin](https://github.com/unjs/unplugin).

```ts snippet
// tsdown.config.ts
import { naosPlugin } from "@naos-ui/unplugin"
import { defineConfig } from "tsdown"

export default defineConfig({
  dts: true,
  entry: ["src/index.ts"],
  plugins: [naosPlugin.rolldown()],
})
```

The plugin turns each component into a native Custom Element as plain
JavaScript, reports compiler diagnostics with code frames, and inlines
`*.css?inline` imports as strings. The output imports
`@naos-ui/runtime/internal`; resolve it like any other dependency or mark it
external.

## Supported tools

| Tool                                               | Use                     |
| -------------------------------------------------- | ----------------------- |
| Rolldown                                           | `naosPlugin.rolldown()` |
| tsdown, also as `vp pack` in Vite+                 | `naosPlugin.rolldown()` |
| Rollup                                             | `naosPlugin.rollup()`   |
| Vite (full-featured: manifest, DSD flags, reloads) | `@naos-ui/vite`         |
| Vite (transform only)                              | `naosPlugin.vite()`     |

Vite users should prefer `@naos-ui/vite`, which adds a `naos-manifest.json`
build artifact (with a Declarative Shadow DOM flag per component) and full
page reloads for edited components on top of the same compile step. Neither
plugin writes prerendered HTML; use `renderDeclarativeShadowDom()` for that.

## Component libraries with tsdown

With `dts` on, tsdown's bundled declarations describe the element class instead
of the component function, in `.d.ts`, `.d.mts` and `.d.cts` files. Props keep
the types you wrote, including unions like `"s" | "m"`, and each tag gets its
`HTMLElementTagNameMap` entry, unless the component sets `define: false`.
Without a default, a string prop can also be `""` and a number prop `0`, because
that's what the element returns while the attribute isn't set. Event details
that use a named type show up as `unknown`; write the type inline to keep it, as
in `event<{ id: string }>("select")`.

Two things are different from the source. A component with type parameters gets
plain prop types, such as `string` or `unknown`, because the class has none. And
`Card` is a class in every other file, so put types like
`Parameters<typeof Card>[0]` in the component's own file, or export its props
type.

tsdown builds default to `mode: "auto"`: the app that uses the component
decides through `import.meta.env.DEV` whether dev checks run. CommonJS has no
`import.meta`, so set `mode: "production"` if you also build `cjs`.

The [Oxc tools guide](https://naos-ui.dev/guide/oxc-tools/) covers the whole
setup, including Oxlint and Oxfmt.

## Other bundlers

Webpack, Rspack and esbuild aren't supported. To add a bundler yourself, build
on `transformComponent({ filename, source })` and
`renderDeclarativeShadowDom(...)` from `@naos-ui/compiler`. They're the stable
integration points, and this plugin uses them too. If you'd rather start from
unplugin, `@naos-ui/unplugin/factory` exports the factory behind this plugin:

```ts snippet
import { naosUnpluginFactory } from "@naos-ui/unplugin/factory"
import { createUnplugin } from "unplugin"

export const plugin = createUnplugin(naosUnpluginFactory)
```

Its types are unplugin's own, so add `unplugin` to your dependencies.

## Options

- `domBackend: "imperative" | "template" | "auto"`; `imperative` is the
  default.
- `mode: "development" | "production" | "auto"`: controls dev-only hydration
  throws, `inspect()` tracing, and duplicate-key warnings directly in the
  compiler. Defaults to `"auto"` under Vite and tsdown, which emits
  `import.meta.env?.DEV ?? true`. Under Rolldown and Rollup it's `"production"`
  when `process.env.NODE_ENV === "production"` and `"development"` otherwise.
- `dev`: boolean shorthand for `mode: "development"` (`true`) or
  `mode: "production"` (`false`). Ignored when `mode` is set explicitly.
- `minifyCss`: whether `?inline` CSS imports loaded by this plugin are
  minified (default `true`, except in development mode).
- `dts: true` writes a `<component>.wc.tsx.d.ts` declaration next to each
  component, with the element class, its typed properties and events, and
  its `HTMLElementTagNameMap` entry, unless the component sets `define: false`.
  tsdown's `dts` doesn't need it.
- `include` / `exclude`: regular expressions for the component files.
- `sourcemap`: whether to generate source maps (default `true`).

`?inline` CSS imports with a package specifier or an alias
(`some-pkg/theme.css?inline`, `@/theme.css?inline`) go through the bundler's
resolver, so they resolve like any other import.
