# Quickstart

This quickstart takes a new package consumer from install to a compiled Custom
Element. Repository contributors should also run the local native build step.

## Create a Project With Your Agent (fastest)

Ask your coding agent (Claude Code, Codex, Cursor, or any other) to set it up:

```text
Create a Naos project in my-app. Follow https://naos-ui.dev/agents.md
```

The [agent setup guide](agents.md) walks the agent through a ready-to-run
Vite project: tsconfig JSX settings, the Vite plugin, a sample component, and
a primitives import. It lists every file with its contents, installs the
dependencies, and checks that the project type-checks with `pnpm type-check`
and builds with `pnpm build`. Start it with `pnpm dev`.

The guide works just as well by hand: create the files it lists and run the
same commands. The manual steps below show what the starter sets up, for
adding Naos to an existing project.

## Install Packages

```sh
pnpm add @naos-ui/core @naos-ui/runtime
pnpm add -D @naos-ui/compiler @naos-ui/vite @naos-ui/cli @types/node
```

`@naos-ui/compiler` resolves the matching optional native package for the current
platform. npm installs do not build native code from source.

Naos derives Custom Element tags from the nearest `package.json`. For this
guide, add an explicit demo namespace:

```json
{
  "name": "my-naos-app",
  "private": true,
  "naos": {
    "tagPrefix": "demo"
  }
}
```

For browser app-shell routing, add the optional router package:

```sh
pnpm add @naos-ui/router
```

For repository development, install dependencies and build the local native
binding from the workspace root:

```sh
pnpm install
pnpm build:native
```

## Configure TypeScript

Use the automatic JSX runtime and point `jsxImportSource` at `@naos-ui/core`.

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

`allowImportingTsExtensions` lets app code import components as
`./counter.wc.tsx`. TypeScript accepts it together with `noEmit`, which fits
because Vite does the bundling. `@types/node` is there for `vite.config.ts`:
Vite's config types reference Node's types.

## Configure Vite

```ts
import { defineConfig } from "vite"
import { naos } from "@naos-ui/vite"

export default defineConfig({
  plugins: [naos({ dts: true })],
})
```

The default plugin filter transforms `.wc.tsx` files and excludes
`node_modules`. Vite owns the module graph, chunks, assets, CSS imports, and
cache invalidation.

During `vite dev`, editing a `.wc.tsx` file triggers a full page reload
instead of hot module replacement. Custom element tags cannot be
re-registered under the same name, so a reload is the only way an edited
component definition can take effect. The same goes for edits to a component's
dependencies, such as its `?inline` CSS or a helper module it imports, unless
a module in between accepts the update itself.

With `dts: true` the plugin writes a declaration next to each component it
compiles, for example `src/counter.wc.tsx.d.ts`. It declares the element class
with typed properties and `addEventListener` overloads for its events, and
adds the tag to `HTMLElementTagNameMap`, so
`document.querySelector("demo-counter")` returns the typed element. Commit
these files so `tsc` works on a fresh checkout; the plugin rewrites them when a
component's props or events change. Keep them out of your formatter (for
example `*.wc.tsx.d.ts` in `.prettierignore`), or every build rewrites them.

## Write A Component

Create `src/counter.wc.tsx`:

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

Import the component from your app entry:

```ts
import "./counter.wc.tsx"
```

The compiled module's exports are the element class, not the setup function:
`export default` and the named export (`Counter` here) are the class you'd pass
to `new` or `instanceof`. TypeScript still types the import from the source
file, where `Counter` is the setup function, so import the module for its side
effect and reach the element through the DOM, typed by the generated
declaration:

```ts
const counter = document.querySelector("demo-counter")
counter?.addEventListener("change", (event) => {
  console.log((event as CustomEvent<number>).detail)
})
```

Host pages consume the generated element as regular DOM:

```html
<demo-counter label="Clicks"></demo-counter>
```

The page gets the element from your Vite build. Compiled modules import
`@naos-ui/runtime/internal` by name, so a page without a bundler also needs an
import map; see [Ship to a plain HTML page](cli.md#ship-to-a-plain-html-page).

## Run Local Checks

For a package app, run your normal Vite build. In this repository, use the demo
as the working proof:

```sh
pnpm --filter @naos-ui/example-counter type-check
pnpm --filter @naos-ui/example-counter build
pnpm --filter @naos-ui/example-counter test
```

Use the CLI for standalone smoke tests:

```sh
naos compile src/counter.wc.tsx -o dist/counter.js
naos prerender src/counter.wc.tsx --props '{"label":"Static"}' -o dist/counter.html
naos info
```

Next, read [Authoring](authoring.md), then
[Styling and Declarative Shadow DOM](styling-and-dsd.md).
