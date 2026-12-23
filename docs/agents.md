# Create a Naos Project

This guide is written for coding agents. When someone asks you to "create a
Naos project", follow it step by step. It sets up a Vite app with one Naos
component (`<app-counter>`) and one ready-made primitive (`<naos-dialog>`),
then checks that the project type-checks and builds.

The current copy is always at <https://naos-ui.dev/agents.md>. Its source is
[`docs/agents.md`](https://github.com/sebastian-software/naos-ui/blob/main/docs/agents.md),
and the file blocks below are generated from the starter project in
[`templates/starter`](https://github.com/sebastian-software/naos-ui/tree/main/templates/starter).

## 1. Check the prerequisites

- Node.js 24 or newer. Run `node --version`; it must print `v24` or higher. If
  it doesn't, stop and ask the user to upgrade Node.js.
- A package manager: pnpm (recommended) or npm. Node.js 24 ships npm 11. If
  `pnpm --version` fails and the user wants pnpm, install it with
  `npm install --global pnpm`.
- No Rust toolchain is needed. The Naos compiler installs a prebuilt native
  binary for the current platform.

## 2. Create the project directory

Use the directory name the user asked for. Without one, use `naos-app`. The
directory must not exist yet or must be empty; don't write into a directory
that already holds a project.

```sh
mkdir naos-app
cd naos-app
```

## 3. Write the files

Create each file below at the path in its heading, relative to the project
directory, with exactly the contents shown. Make one change: set `"name"` in
`package.json` to the directory name (lowercase letters, digits and hyphens).
Don't add, remove or upgrade dependencies, and don't rename the component on
the first run.

How the pieces fit together:

- `"naos": { "tagPrefix": "app" }` in `package.json` sets the Custom Element
  prefix. The compiler names each element from that prefix and the exported
  function, so `AppCounter` in `src/app-counter.wc.tsx` becomes
  `<app-counter>`.
- The `@naos-ui/vite` plugin compiles every `*.wc.tsx` file into a native
  Custom Element. `@naos-ui/runtime` is the small shared runtime the compiled
  elements import, so it has to be a direct dependency.
- `naos({ dts: true })` writes a declaration next to each component
  (`src/app-counter.wc.tsx.d.ts`) that types the element, its properties and
  its events. The starter ships that file so `type-check` passes before the
  first build. It's generated: don't edit it by hand, commit it, and keep
  `*.wc.tsx.d.ts` out of code formatters.
- `allowImportingTsExtensions` in `tsconfig.json` lets `src/main.ts` import the
  component as `./app-counter.wc.tsx`.

### `package.json`

```json
{
  "name": "naos-app",
  "private": true,
  "type": "module",
  "engines": {
    "node": ">=24.0.0"
  },
  "scripts": {
    "build": "vite build",
    "dev": "vite",
    "preview": "vite preview",
    "type-check": "tsc --noEmit -p tsconfig.json"
  },
  "naos": {
    "tagPrefix": "app"
  },
  "dependencies": {
    "@naos-ui/core": "^2.0.0",
    "@naos-ui/primitives": "^2.0.0",
    "@naos-ui/runtime": "^2.0.0"
  },
  "devDependencies": {
    "@naos-ui/vite": "^2.0.0",
    "@types/node": "^25.0.0",
    "typescript": "^6.0.3",
    "vite": "^8.0.16"
  }
}
```

### `tsconfig.json`

```json
{
  "compilerOptions": {
    "allowImportingTsExtensions": true,
    "jsx": "react-jsx",
    "jsxImportSource": "@naos-ui/core",
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "noEmit": true,
    "strict": true,
    "target": "ES2022",
    "types": ["vite/client"]
  },
  "include": ["src", "vite.config.ts"]
}
```

### `vite.config.ts`

```ts
import { defineConfig } from "vite"
import { naos } from "@naos-ui/vite"

export default defineConfig({
  // dts writes src/app-counter.wc.tsx.d.ts, which types <app-counter> for TypeScript.
  plugins: [naos({ dts: true })],
})
```

### `index.html`

```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Naos app</title>
  </head>
  <body>
    <app-counter label="Naos"></app-counter>
    <naos-dialog label="About this app" title="Built with Naos">
      <p>This dialog comes from @naos-ui/primitives.</p>
    </naos-dialog>
    <script type="module" src="/src/main.ts"></script>
  </body>
</html>
```

### `.gitignore`

```
dist/
node_modules/
```

### `src/main.ts`

```ts
import "@naos-ui/primitives/dialog"
import "./app-counter.wc.tsx"

// app-counter.wc.tsx.d.ts, written by naos({ dts: true }), types the element
// and its `change` event.
document.querySelector("app-counter")?.addEventListener("change", (event) => {
  document.body.dataset.lastChange = String(event.detail)
})
```

### `src/app-counter.wc.tsx`

```tsx
import { event, state, type ComponentOptions } from "@naos-ui/core"
import css from "./app-counter.wc.css?inline"

export const options = {
  styles: [css],
} satisfies ComponentOptions

export type AppCounterProps = {
  label?: string
}

export function AppCounter({ label = "Naos" }: AppCounterProps = {}) {
  const count = state(0)
  const change = event<number>("change")

  return (
    <button
      part="button"
      data-count={count()}
      aria-label={`${label}: ${count()}`}
      onClick={() => {
        count.set(count() + 1)
        change.emit(count())
      }}
    >
      {`${label}: ${count()}`}
    </button>
  )
}
```

### `src/app-counter.wc.css`

```css
:host {
  display: inline-block;
  font-family: system-ui, sans-serif;
}

button {
  border: 1px solid #2563eb;
  border-radius: 0.375rem;
  padding: 0.5rem 0.75rem;
  background: #eff6ff;
  color: #172554;
  font: inherit;
}

button:hover {
  background: #dbeafe;
}
```

### `src/app-counter.wc.tsx.d.ts`

```ts
// Generated by @naos-ui/vite from the component next to this file. Do not edit.
declare class AppCounterElement extends HTMLElement {
  label: string;
  addEventListener<Type extends keyof AppCounterElementEventMap>(type: Type, listener: (this: AppCounterElement, event: AppCounterElementEventMap[Type]) => void, options?: boolean | AddEventListenerOptions): void;
  addEventListener(type: string, listener: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions): void;
  removeEventListener<Type extends keyof AppCounterElementEventMap>(type: Type, listener: (this: AppCounterElement, event: AppCounterElementEventMap[Type]) => void, options?: boolean | EventListenerOptions): void;
  removeEventListener(type: string, listener: EventListenerOrEventListenerObject, options?: boolean | EventListenerOptions): void;
}

export interface AppCounterElementEventMap extends Omit<HTMLElementEventMap, "change"> {
  "change": CustomEvent<number>;
}

export type { AppCounterElement };
export { AppCounterElement as AppCounter };
export default AppCounterElement;

declare global {
  interface HTMLElementTagNameMap {
    "app-counter": AppCounterElement;
  }
}
```

## 4. Install the dependencies

```sh
pnpm install
```

With npm, run `npm install` instead. Use the same package manager for every
command below (`npm run type-check`, `npm run build`, `npm run dev`).

## 5. Verify the project

Run these from the project directory. Each must exit with code 0.

```sh
pnpm type-check
pnpm build
```

Then confirm the build output:

- `dist/index.html` contains `<app-counter` and `<naos-dialog`.
- A JavaScript file in `dist/assets/` contains `app-counter`.
- `src/app-counter.wc.tsx.d.ts` is unchanged by the build. In a Git repository,
  `git diff --exit-code src/app-counter.wc.tsx.d.ts` must succeed.

To check it in a browser, run `pnpm dev` and open the URL Vite prints
(usually <http://localhost:5173/>). The page shows a button labelled
`Naos: 0` that counts up on each click, and an `About this app`
button that opens a dialog. Escape closes it.
`pnpm dev` keeps running; stop it when you're done.

## 6. Report back

Tell the user where the project is, and that `pnpm dev` starts the dev server,
`pnpm build` writes the production build to `dist/`, and `pnpm type-check`
checks the types.

## Next steps

- Add a component: create `src/<name>.wc.tsx` that exports one PascalCase
  function, then import it from `src/main.ts`. The plugin writes its
  `.wc.tsx.d.ts` on the next `pnpm dev` or `pnpm build`; commit it.
- Use more primitives: import each by subpath, like
  `import "@naos-ui/primitives/tooltip"`. The
  [component catalogue](https://naos-ui.dev/reference/components/) lists them.
  They cover dialogs, popovers, menus, tooltips and toasts. For buttons and
  form controls, use native HTML. Don't install `htmlplus` from npm: that
  package is unrelated to the
  [`htmlplus`](https://github.com/sebastian-software/htmlplus) repository.
- Read [Authoring](https://naos-ui.dev/guide/authoring/) for props, state,
  events and control flow, and
  [Styling and DSD](https://naos-ui.dev/guide/styling-and-dsd/) for CSS and
  server-rendered HTML.

## Add Naos to an existing Vite project

Don't create a new directory. Instead:

1. Install `@naos-ui/core` and `@naos-ui/runtime` as dependencies and
   `@naos-ui/vite` as a dev dependency, plus `@naos-ui/primitives` if the
   project uses primitives.
2. Add `"jsx": "react-jsx"`, `"jsxImportSource": "@naos-ui/core"`,
   `"allowImportingTsExtensions": true` and `"noEmit": true` to
   `compilerOptions` in `tsconfig.json`. TypeScript rejects
   `allowImportingTsExtensions` unless `noEmit` (or `emitDeclarationOnly`) is
   set; Vite does the bundling. If the project already uses JSX for another framework, ask
   the user first: one `tsconfig.json` can only set one `jsxImportSource`.
3. Add `naos({ dts: true })` from `@naos-ui/vite` to the Vite `plugins`.
4. Add `"naos": { "tagPrefix": "<prefix>" }` to `package.json`, with a short
   lowercase prefix the user agrees to.

[Getting Started](https://naos-ui.dev/guide/getting-started/) explains each setting.

## Troubleshooting

- **No matching version for `@naos-ui/...`**: run `npm view @naos-ui/core
  version`. It must print a 2.x version. If the package manager holds back
  newly published versions (for example pnpm's `minimumReleaseAge` setting),
  wait or ask the user before changing that setting.
- **The native compiler fails to load**: the error names the platform and the
  package it expected. On a platform without a native package, install
  `@naos-ui/compiler-wasm` as a dev dependency. See
  [Platform Support](https://naos-ui.dev/reference/platform-support/).
- **Any other build error**: look up the message in
  [Troubleshooting](https://naos-ui.dev/reference/troubleshooting/) and the
  `NAOS_*` code in
  [Compiler Diagnostics](https://naos-ui.dev/reference/compiler-diagnostics/).
