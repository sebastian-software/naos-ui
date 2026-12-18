# `@naos-ui/vite`

`@naos-ui/vite` compiles `.wc.tsx` Naos component modules inside Vite. It
transforms matching modules through the native compiler, watches `?inline`
CSS dependencies, triggers full reloads for edited components and their
dependencies in dev, emits
`naos-manifest.json`, and optionally prerenders Declarative Shadow DOM.

**Stability: preview.** Pre-1.0; plugin options may change between minor
versions.

```ts
import { defineConfig } from "vite"
import { naos } from "@naos-ui/vite"

export default defineConfig({
  plugins: [naos({ domBackend: "auto" })],
})
```

`dts: true` writes a `<component>.wc.tsx.d.ts` declaration next to each
component: the element class with typed properties and events, and its
`HTMLElementTagNameMap` entry. Edits to a component's dependencies (its
`?inline` CSS or a helper it imports) reload the page too, since the element
class can't be redefined.

`domBackend` accepts `"imperative"` (the default), `"template"`, and
`"auto"`. See `@naos-ui/compiler` for template eligibility and Trusted Types
configuration.

See the [quickstart](https://github.com/sebastian-software/naos-ui/blob/main/docs/quickstart.md)
and [styling and DSD guide](https://github.com/sebastian-software/naos-ui/blob/main/docs/styling-and-dsd.md).
