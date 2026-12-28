# Progressive Enhancement With Localized Declarative Shadow DOM

This note records the build recipe, measured asset sizes, cross-browser upgrade
behavior, and compiler limits for a localized, prerendered comparison control
([`examples/counter/src/plan-comparison.wc.tsx`](../examples/counter/src/plan-comparison.wc.tsx)).
It extends the counter recipe with two independent instances (`en` and `de`),
outer CSS custom properties, and delayed custom-element registration so
static-site authors and downstream control libraries such as
[htmlplus #30](https://github.com/sebastian-software/htmlplus/issues/30) can
evaluate the explicit Declarative Shadow DOM (DSD) path against real evidence.

## Reproducible Build And Verification Commands

Run these from the repository root after `pnpm install`:

```sh
pnpm --filter @naos-ui/example-counter build:comparison
pnpm --filter @naos-ui/example-counter measure:comparison
pnpm --filter @naos-ui/example-counter exec playwright test tests/localized-dsd-comparison.spec.ts
```

* `examples/counter/scripts/build-comparison-dsd.mjs` calls
  `renderDeclarativeShadowDom()` from `@naos-ui/compiler` with `inlineStyles`
  and flat JSON `props` for both instances, generating
  `examples/counter/comparison.html` from the same `.wc.tsx` source and
  compiler version that Vite compiles into `src/comparison-main.ts`.
* Public page copy, landmarks, and outer theme wrappers stay ordinary HTML.
  `<demo-plan-comparison>` owns only the interactive two-state comparison.
* Selectors use `part`, `aria-*`, `data-locale`, `data-selected`, and outer
  `--naos-comparison-*` custom properties. Internal `data-naos-*` hydration
  markers are never targeted in CSS or test selectors.

## Data And Rendering Boundary

| Concern | Where it belongs | Before upgrade (no JS) | After upgrade |
| --- | --- | --- | --- |
| Initial labels, headings, prices, summaries, `lang`, `aria-pressed` | Flat JSON `props` + static template ternaries (`alternate() ? ... : ...`) | Rendered in static DSD HTML and readable with scripts disabled | Preserved in place on matching output |
| Derived status line (`[part~="live-status"]`) | `computed()` | Empty text node inside reserved `min-height: 1.35rem` container | Populated on hydration and updated reactively without shifting controls above it |
| Selection toggle, locale switch, activation count, `comparison-change` event | Client handlers and `state()` / `event()` | Inactive static buttons | One action per activation; isolated per instance |
| Theme tokens (`--naos-comparison-accent`, `--naos-comparison-surface`, etc.) | Outer page CSS (`examples/counter/src/comparison.css`) | Crosses Shadow DOM boundary immediately via `<style data-naos-style>` | Preserved across hydration; imperative fallback adopts the shared `CSSStyleSheet` |

## Measured Asset Sizes (Standalone Production Build)

Measured with `pnpm --filter @naos-ui/example-counter measure:comparison`,
which runs a standalone Vite production build for `comparison.html` alone (no
second runtime, no `@naos-ui/primitives`, `@naos-ui/router`, or
`@naos-ui/virtual`):

| Artifact | Raw | Gzip (level 9) | Notes |
| --- | ---: | ---: | --- |
| `comparison.html` | 13,219 B | 3,173 B | Ordinary HTML plus two prerendered `<demo-plan-comparison>` shadow roots and inline `<style>` blocks |
| `assets/comparison-*.css` | 2,124 B | 900 B | Minified outer page CSS and `.theme-violet` custom property override |
| `src/plan-comparison.wc.css` | 2,984 B | 823 B | Component CSS embedded in DSD `<style>` and constructable stylesheet |
| `assets/comparison-*.js` | 2,447 B | 1,189 B | Page entry script (`window.__naosUpgrade()` loader) |
| `assets/comparison-main-*.js` | 17,354 B | 6,528 B | Compiled `<demo-plan-comparison>` plus tree-shaken `@naos-ui/runtime/internal` |
| **Total client JS** | **19,801 B** | **7,717 B** | Single runtime, loaded lazily when `?delayUpgrade=1` is triggered |

## Measured Cross-Browser Results

Measured against the production build (`http://127.0.0.1:4185/demos/comparison.html`)
using Playwright 1.65.1 (`examples/counter/tests/localized-dsd-comparison.spec.ts`,
21/21 passing across all three engines):

| Engine | Version | Viewport | Node identity (`===`) | Focus preserved | Upgrade rect delta (`dx, dy, dw, dh`) | Short EN button (`Annual`) | Long DE button (`Jährliche Abrechnung mit Team-Lizenz und Vorrang-Support`) | Horizontal overflow |
| --- | --- | --- | --- | --- | --- | --- | --- | ---: |
| Chromium | 159.0.8154.6 | Phone `375x667` | Yes | Yes | `0, 0, 0, 0` px | `275.0 × 44.0` px | `275.0 × 62.8` px (`+18.8` px height) | `0` px |
| Chromium | 159.0.8154.6 | Desktop `1280x800` | Yes | Yes | `0, 0, 0, 0` px | `216.2 × 44.0` px | `216.2 × 84.4` px (`+40.4` px height) | `0` px |
| Firefox | 159.0 | Phone `375x667` | Yes | Yes | `0, 0, 0, 0` px | `275.0 × 44.0` px | `275.0 × 62.8` px (`+18.8` px height) | `0` px |
| Firefox | 159.0 | Desktop `1280x800` | Yes | Yes | `0, 0, 0, 0` px | `216.2 × 44.0` px | `216.2 × 84.4` px (`+40.4` px height) | `0` px |
| WebKit | 27.2 | Phone `375x667` | Yes | Yes | `0, 0, 0, 0` px (doc-relative) | `275.0 × 44.0` px | `275.0 × 62.8` px (`+18.8` px height) | `0` px |
| WebKit | 27.2 | Desktop `1280x800` | Yes | Yes | `0, 0, 0, 0` px | `216.2 × 44.0` px | `216.2 × 84.4` px (`+40.4` px height) | `0` px |

Notes on these measurements:

* These values measure one two-state component with two instances on a static
  page. They verify node reuse, focus stability, and predictable fallback, not
  a framework-wide speedup.
* On WebKit 27.2 at `375x667`, calling `button.focus()` without
  `{ preventScroll: true }` scrolls the viewport asynchronously on the next
  frame (`-443 px` viewport `y` shift), while document-relative coordinates
  (`y + window.scrollY`) and element dimensions stay unchanged (`0 px` delta).
* Keyboard activation (`Enter` on the focused option button, `Space` on the
  locale toggle) produces one state update and one `comparison-change` event
  per activation, keeps button count at `3` per instance, and leaves the
  sibling instance untouched. Re-activating an already-selected option emits no
  duplicate event.

## Stale-Markup Mismatch Behavior

The regression suite deliberately strips a hydration marker (`data-naos-node`)
on `#comparison-en` before calling `window.__naosUpgrade()`, leaving
`#comparison-de` intact:

* **Development (`import.meta.env.DEV === true`):** throws a plain `Error`
  (`Naos hydration mismatch for <demo-plan-comparison>: ...`) instead of
  silently remounting.
* **Production (`import.meta.env.DEV === false`):** emits zero `pageerror`s,
  replaces `#comparison-en`'s shadow tree imperatively (`postButton !== preButton`,
  removes `[data-naos-root]`, adopts the shared `CSSStyleSheet` via
  `shadowRoot.adoptedStyleSheets`), and restores full interactivity.
  Meanwhile `#comparison-de` still hydrates in place (`sameNode: true`) because
  mismatch handling is isolated per instance.

## Evidence And Limits For Downstream Control Libraries

Downstream libraries evaluating build-time DSD for localized controls (such as
[htmlplus #30](https://github.com/sebastian-software/htmlplus/issues/30))
should account for five concrete limits of the current compiler path:

1. **Flat props only in static DSD evaluation.** The compiler's static
   evaluator handles literals, prop identifiers, zero-argument state getters,
   unary/logical/conditional operators, and template literals, but not member
   access (`messages.submit`) or helper calls (`t("submit")`). Message
   frameworks such as Palamedes must resolve initial static strings into flat
   props at build time or leave them to `computed()` after client upgrade.
2. **Form participation starts at upgrade.** `formControl()` registers
   `ElementInternals` values and validity only after the custom element
   upgrades, and prerendered `<form action={formAction(...)}>` uses a guard
   `javascript:` action until upgrade. A static page that must submit a value
   with scripts disabled needs a native light-DOM `<input>` fallback until
   upgrade.
3. **Same compiler version for HTML and JS.** Internal `data-naos-*` markers
   are not semver-stable across compiler versions; prerendered HTML and client
   bundles must be produced by the same compiler version.
4. **Focus is not preserved across a production mismatch fallback.** Ordinary
   hydration preserves node identity and focus; an imperative remount on stale
   markup creates new DOM nodes and drops pre-upgrade focus inside that
   instance.
5. **Per-instance inline `<style>` in static HTML.** Prerendered DSD repeats
   `<style data-naos-style>` inside each `<template shadowrootmode="open">`.
   Gzip compresses repeated style blocks well, but pages with dozens of
   prerendered instances of the same tag still pay the uncompressed HTML parse
   cost until client-only mounts take over with `adoptedStyleSheets`.
