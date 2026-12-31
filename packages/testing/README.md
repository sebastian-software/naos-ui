# `@naos-ui/testing`

`@naos-ui/testing` is the component-test harness for Naos: `mount()` a
compiled component with initial props/attrs, await the runtime's microtask
flush (`flush()` / `nextTick()` are tied to the real scheduler), drive
updates with `setProps()` / `setAttrs()`, capture typed CustomEvents, and
query shadow content including named parts across nested shadow roots.

**Stability: preview.** Follows semver throughout 2.x; breaking changes to the
harness wait for a major release.

```ts
import { mount } from "@naos-ui/testing"
import "@naos-ui/primitives/dialog"

const component = await mount("naos-dialog", { props: { label: "Delete" } })
const changes = component.capture<{ open: boolean }>("naos-open-change")

component.queryPart("trigger")?.textContent // "Delete"
component.queryPart<HTMLButtonElement>("trigger")?.click()
changes.count // 1

component.unmount()
```

`mount()` and `setProps()` check props against the element's declared type, so
a misspelled prop or a wrong value fails the type check. A tag without a
declaration takes any prop.

## Testing Your Own Components

Your `.wc.tsx` files must go through the `naos()` plugin before a test imports
them. Vitest uses `vite.config.ts` when there is no `vitest.config.ts`; with a
separate config, add the plugin there:

```ts
// vitest.config.ts
import { naos } from "@naos-ui/vite"
import { defineConfig } from "vitest/config"

export default defineConfig({
  plugins: [naos()],
  test: { environment: "happy-dom" },
})
```

Without it, the component file loads as plain TSX, its tag is never defined,
and `mount()` returns an element that never upgrades. See
[Testing components](https://github.com/sebastian-software/naos-ui/blob/main/docs/testing.md).

See the [testing guide](https://github.com/sebastian-software/naos-ui/blob/main/sites/docs/app/routes/guide/testing.mdx).
