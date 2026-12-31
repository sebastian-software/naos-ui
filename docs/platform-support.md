# Platform Support

Naos has no formal browser support matrix yet. This page lists what the
packages and the generated code rely on and what CI tests, so you can check a
target against it.

## Build Tools

- **Node.js 24 or newer.** Every published package declares
  `"engines": { "node": ">=24.0.0" }`. CI runs the package tests on Node.js
  24.0.0 (the minimum), the latest Node.js 24 release, and Node.js 26.
- **Native compiler.** `@naos-ui/compiler` loads a prebuilt binding for macOS
  (arm64, x64), Linux (arm64, x64; glibc and musl) and Windows (arm64, x64).
  Other platforms can install `@naos-ui/compiler-wasm`, a slower WebAssembly
  fallback. See [Native distribution](native-distribution.md).
- **Bundlers.** `@naos-ui/vite` for Vite, and `@naos-ui/unplugin` for Rolldown,
  tsdown and Rollup.

## Browsers

Generated components and the browser packages use modern platform features
without polyfills:

| Feature                                                                   | Used for                                                     | Needed by                                                                        |
| ------------------------------------------------------------------------- | ------------------------------------------------------------ | -------------------------------------------------------------------------------- |
| Custom Elements and Shadow DOM                                            | Every compiled component                                     | All components                                                                   |
| Constructable stylesheets (`adoptedStyleSheets`)                          | Sharing one `CSSStyleSheet` per component module             | Components with `styles`                                                         |
| `ElementInternals` (`attachInternals()`)                                  | Form-associated components                                   | Components that call `formControl()`                                             |
| Declarative Shadow DOM (`<template shadowrootmode>`)                      | Prerendered HTML                                             | Pages that use `renderDeclarativeShadowDom()`, `naos prerender` or `renderApp()` |
| Native `<dialog>` with `showModal()`, `requestClose()` and `beforetoggle` | Modal and non-modal dialogs                                  | `<naos-dialog>`                                                                  |
| Invoker Commands (`command` and `commandfor` on buttons)                  | Opening and closing the dialog without script on the trigger | `<naos-dialog>`                                                                  |
| Popover API (`popover`, `showPopover()`)                                  | Top-layer popups                                             | `<naos-menu>`, `<naos-context-menu>`, `<naos-tooltip>`, `<naos-hover-card>`, `<naos-popover>`, and `<naos-toast-root>` |
| CSS `@starting-style` and `transition-behavior: allow-discrete`           | Enter and exit transitions for top-layer overlays            | `<naos-dialog>`, `<naos-popover>`, `<naos-tooltip>`, and `<naos-hover-card>` |
| Modern JavaScript syntax                                                  | Private class fields, optional chaining, and similar         | All packages                                                                     |

The runtime and the primitives are compiled for ES2023; the other packages
are compiled for the Node.js 22 syntax level, which current evergreen browsers also support. Naos
doesn't ship a down-leveled build for older browsers.

Some features are used only when the browser has them, with a fallback
otherwise:

- `moveBefore()` keeps focus and state when keyed lists reorder nodes;
  without it, nodes move with `insertBefore()`.
- The router uses `document.startViewTransition()` for opt-in view
  transitions and navigates without animation when it's missing.
- A virtual list uses `checkVisibility()` to leave the page's scroll position
  alone while it's hidden; without it, the list always counts as shown.
- The router's `data-naos-prefetch="viewport"` needs `IntersectionObserver`
  and is skipped without it.
- Primitives prefer CSS Anchor Positioning (`anchor-name`, `position-anchor`,
  `position-area`, `position-try-fallbacks`) for `<naos-menu>`,
  `<naos-context-menu>` (keyboard open), `<naos-popover>`, `<naos-tooltip>`,
  and `<naos-hover-card>`, and fall back to JavaScript positioning on engines
  without it. Pointer-triggered `<naos-context-menu>` uses one-shot
  viewport-clamped coordinates.
- Enter and exit transitions on `<naos-dialog>`, `<naos-popover>`,
  `<naos-tooltip>`, and `<naos-hover-card>` use CSS `@starting-style` and
  `transition-behavior: allow-discrete` (`transition: display ... allow-discrete, overlay ... allow-discrete`).
  Engines that don't yet transition `display` or `overlay` in the top layer
  (Firefox and WebKit) still animate entry cleanly and close without a top-layer
  exit animation.
- A modal `<naos-popover>` uses `checkVisibility()` to skip hidden fields when
  Tab moves on; without it, only `hidden` and `inert` hide a field.
- Primitives prefer cross-root ARIA references such as
  `ariaActiveDescendantElement` and fall back to ID references, which don't
  cross shadow roots. See [Accessibility](accessibility.md).

`formControl()` components get their state back after history navigation in
Chromium, Firefox and WebKit. This was checked in Playwright's Chromium 161,
Firefox 162 and WebKit 27.2, and in the released Firefox 162 and macOS WebKit
(Safari 27.3). [Restoring State](authoring.md#restoring-state) lists where the
engines differ.

In practice this means current Chrome, Edge, Firefox and Safari. Declarative
Shadow DOM shipped in Chrome 111, Safari 16.4 and Firefox 123. The dialog
features are much newer: Invoker Commands and `dialog.requestClose()` only
reached all three engines recently, so check them against your targets if you
use `<naos-dialog>`.

## What CI Tests

The browser tests in `examples/counter/tests/` run with Playwright against
Chromium, Firefox and WebKit on every pull request. They include form state
restoration after a real history navigation. The primitives' unit tests
run in `happy-dom`, which doesn't cover layout, real focus or assistive
technology. Nothing in CI tests older browser versions, mobile browsers or
screen readers.
