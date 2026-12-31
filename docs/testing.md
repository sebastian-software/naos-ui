# Testing Components

`@naos-ui/testing` mounts a compiled component, waits for the runtime flush,
drives props and attributes, captures events, and queries shadow content. The
[package README](../packages/testing/README.md) and the
[testing guide](../sites/docs/app/routes/guide/testing.mdx) cover the harness
API. This page covers the setup for testing your own `.wc.tsx` components.

## Compile Components Under Test

A `.wc.tsx` file is only a component after the Naos compiler has transformed
it. Prebuilt packages such as `@naos-ui/primitives` ship compiled output, so
their tests can import them directly. Your own components need the `naos()`
plugin in the config Vitest uses.

Vitest reads `vite.config.ts` when there is no `vitest.config.ts`, so an app
that already builds with `naos()` needs nothing else. With a separate Vitest
config, add the plugin there:

```ts
// vitest.config.ts
import { naos } from "@naos-ui/vite"
import { defineConfig } from "vitest/config"

export default defineConfig({
  plugins: [naos()],
  test: {
    environment: "happy-dom",
  },
})
```

Without the plugin, `import "./status-badge.wc.tsx"` loads the file as plain
TSX. Nothing calls `customElements.define()`, so `mount()` returns an element
that never upgrades and has no shadow root, and `component.shadow()` throws.

## Example

This test comes from `examples/tasks/src/status-badge.harness.test.ts`. The
package sets `"naos": { "tagPrefix": "tasks" }`, so `StatusBadge` registers as
`<tasks-status-badge>`:

```ts snippet
// @vitest-environment happy-dom
import { mount } from "@naos-ui/testing"
import { expect, it } from "vitest"

import "./status-badge.wc.tsx"

it("re-renders when the status prop changes", async () => {
  const component = await mount("tasks-status-badge", {
    props: { taskStatus: "done" },
  })

  expect(component.queryPart("badge")?.textContent).toBe("Done")

  await component.setProps({ taskStatus: "open" })
  expect(component.queryPart("badge")?.textContent).toBe("Open")
  component.unmount()
})
```

Import the component file for its side effect, then mount it by tag. See
[Function components](authoring.md#function-components) for how the tag is
derived.

## Environment Notes

- The harness needs Custom Elements and Shadow DOM. In Vitest, use
  `happy-dom`, set per file with `// @vitest-environment happy-dom` or per run
  with `--environment happy-dom`.
- It works the same in a real browser. CI runs `mount()`, `flush()`,
  `setProps()`, `setAttrs()`, `queryPart()`, `capture()` and `unmount()` against
  compiled components in Chromium, Firefox and WebKit; see
  [`examples/tasks/tests/testing-harness.spec.ts`](../examples/tasks/tests/testing-harness.spec.ts).
- `flush()` waits for Naos updates only, not for data loading, timers,
  transitions or events the browser queues itself, such as `toggle`.
- An error a component throws while it renders, or in an effect, doesn't reject
  `mount()` or `setProps()`. The runtime reports it as an uncaught error: Vitest
  fails the run, and Playwright emits `pageerror`.
- A DOM emulator doesn't do layout, real focus or accessibility tree
  computation. Test keyboard behavior, focus movement, virtualization and
  anything that measures elements in a real browser, for example with
  Playwright as `examples/counter/tests/` does.
