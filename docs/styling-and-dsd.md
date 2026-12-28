# Styling And Declarative Shadow DOM

Naos keeps styling and static HTML explicit. Vite owns CSS loading;
the compiler owns how accepted component CSS is injected into generated Custom
Elements and prerendered Declarative Shadow DOM.

## Component CSS

Use Vite `?inline` imports and list the imported CSS text in component options.

```ts
import { type ComponentOptions } from "@naos-ui/core"
import css from "./counter.wc.css?inline"

export const options = {
  styles: [css],
} satisfies ComponentOptions
```

Naos treats CSS as flat text. There is no Naos CSS graph, CSS Modules
contract, or Sass contract.

## Style Injection

Each compiled component module builds one shared `CSSStyleSheet` from its
`styles` entries, lazily on first mount, and every client-mounted instance
adopts that sheet via `shadowRoot.adoptedStyleSheets`. The browser parses the
CSS once per component class instead of once per instance, so many-instance
scenarios (lists, tables) do not multiply parsed-style memory or recalc cost,
and no per-instance `<style>` elements are created.

Prerendered Declarative Shadow DOM keeps serializing styles as an inline
`<style>` element inside the `<template shadowrootmode="open">`, because
constructable stylesheets cannot be expressed in static HTML. Hydrated
instances keep that `<style>` fallback; if hydration fails and the component
remounts imperatively, the remount adopts the shared sheet like any
client-side mount.

Constructable stylesheets do not process `@import` rules — `replaceSync()`
treats them as parse errors and skips them. Vite's `?inline` pipeline resolves
CSS imports at build time, so bundled component CSS is unaffected, but raw
style strings must not rely on `@import url(...)`; inline the imported rules
instead.

`shadow: false` cannot be combined with `styles`: the public API rejects
any `shadow` option at compile time with `NAOS_UNSUPPORTED_COMPONENT_OPTIONS`,
so component styles are never dropped silently. Internally the light-DOM
code path adopts the shared sheet into the element's root node (document or
enclosing shadow root, deduplicated by sheet identity) for the same
never-drop guarantee.

## Theming Boundary

Use CSS custom properties for host-provided theming and `part`, `slot`,
`data-*`, and `aria-*` attributes for stable styling hooks.

```css
button {
  background: var(--naos-control-bg, white);
  border-color: var(--naos-control-border, currentColor);
}
```

## Declarative Shadow DOM

Declarative Shadow DOM is emitted by the explicit prerender path, not by a
component-level switch.

```sh
naos prerender src/counter.wc.tsx --props '{"label":"Static"}' -o dist/counter.html
```

The output contains host HTML with `<template shadowrootmode="open">`. The
generated client module reuses that declarative shadow root during custom
element upgrade before falling back to imperative Shadow DOM creation.

The CLI and `renderDeclarativeShadowDom()` in `@naos-ui/compiler` are the
only paths that write DSD HTML; the Vite plugin does not. For a build, call
`renderDeclarativeShadowDom()` from a Node script and insert `rendered.html`
into your pages, as
[`examples/counter/scripts/build-dsd-html.mjs`](../examples/counter/scripts/build-dsd-html.mjs)
and
[`examples/counter/scripts/build-comparison-dsd.mjs`](../examples/counter/scripts/build-comparison-dsd.mjs)
do. See [Progressive enhancement with localized DSD](dsd-progressive-enhancement.md)
for a complete two-instance localized build, measured JS/CSS sizes, and
cross-browser delayed-upgrade results.

### The Prerender Boundary

Prerendering is static evaluation, not dynamic server rendering. The
prerenderer evaluates the component's initial markup from statically
analyzable expressions plus the JSON props passed with `--props` on the
command line or `props` in `renderDeclarativeShadowDom()`. That draws a hard
boundary:

* Prerenderable: the initial template, static text and attributes, default
  state values, and JSON-serializable props.
* Not prerenderable: anything that needs a browser or a request context —
  `computed()` values, effects, event handlers, fetched data, subscriptions,
  and non-JSON prop values. These run on the client after the element
  upgrades and hydrates the declarative shadow root. Text that comes from
  them stays empty in the static HTML: the [quickstart](quickstart.md)
  counter renders `{text()}` from a `computed()`, so its prerendered button has no label until it
  hydrates. Write `{label}: {count()}` in the template if the label should be
  in the static HTML.

If a component's initial output cannot be computed statically, prerender it
with props that produce a meaningful fallback state, or skip prerendering for
that component and let it render client-side. For request-specific route data,
[app rendering](app-rendering.md) runs the route loader per request and passes
its result to a renderer that can invoke this same DSD compiler path.

## Vite Manifest

The Vite plugin emits `naos-manifest.json` for normal builds, independently of
Declarative Shadow DOM. Its sorted entries map package-stable tags to component
modules and mark the entries that can also be prerendered to DSD. The plugin
records that flag only; it does not write HTML.

```ts
import { naos } from "@naos-ui/vite"

naos({
  manifestFile: "naos-manifest.json",
  prerender: true,
})
```

Use `manifestFile: false` only when the build does not need the artifact.
`prerender: false` leaves the normal manifest enabled and skips the DSD check,
so every entry is listed without DSD.

## Hydration Markers

Visible `data-naos-*` attributes in prerendered HTML are internal hydration
markers. Do not style or query them as public selectors. Only the nodes the
client reads after mount carry a marker, so prerendered HTML and the client
module have to come from the same compiler version. Development builds
throw a plain `Error` (`Naos hydration mismatch for <tag>: …`) rather than a
structured compiler diagnostic; production builds remount imperatively when a
stale prerendered structure cannot be hydrated. Generated code checks
`import.meta.env.DEV`, which Vite sets to `false` for production builds; when
nothing defines it, the code assumes development and throws.

For implementation details and deferred CSS/DSD decisions, see
[Declarative Shadow DOM plan](declarative-shadow-dom-plan.md) and
[Compiler limitations](compiler-limitations.md).
