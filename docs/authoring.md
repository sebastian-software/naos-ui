# Naos Authoring Guide

Naos is a Rust/OXC-powered TSX compiler for native Web Components. The
TypeScript packages provide authoring types, JSX runtime types, runtime helpers,
and Vite integration. Compiler semantics live in Rust and are exposed to Node
through the native `@naos-ui/compiler` wrapper.

This guide describes the Naos 2.x authoring model. Coming from 1.x, start with
the [migration guide](migration-2.md). The authoring functions are
compile-time APIs. They throw if a `.wc.tsx` source file is executed without the
compiler transform.

## Project Language

English is the project language. Public APIs, package names, docs, examples,
diagnostics, and generated user-facing messages should be written in English.

## Component Files

Component source files should use the `.wc.tsx` extension so the Vite plugin can
select them with its default include filter.

```tsx
import { computed, event, on, state } from "@naos-ui/core"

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

The compiler emits a native `HTMLElement` subclass, registers it with
`customElements.define()` by default, and exports the generated class as the
function component name plus a default export.

## TypeScript Setup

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

The package exposes:

* `@naos-ui/core`: authoring functions and JSX types.
* `@naos-ui/runtime`: runtime helpers.
* `@naos-ui/router`: optional Custom Element app-shell router.
* `@naos-ui/compiler`: native compiler wrapper.
* `@naos-ui/compiler-*`: platform-specific optional native packages.
* `@naos-ui/cli`: `naos compile`, `naos prerender`, and `naos info`.
* `@naos-ui/vite`: Vite transform plugin.

The runtime package is intentionally limited to small browser platform helpers;
it is not where component state, effects, control flow, or list rendering live.
See [Runtime boundary](runtime-boundary.md) for the current helper policy.

## Vite Setup

Installed packages resolve the matching optional native package automatically.
Build the local native binding before running Vite in this workspace:

```sh
pnpm -w build:native
```

Add the plugin before normal framework or app plugins.

```ts
import { defineConfig } from "vite"
import { naos } from "@naos-ui/vite"

export default defineConfig({
  plugins: [naos()],
})
```

The default filter transforms `.wc.tsx` files and excludes `node_modules`.

```ts
import { naos } from "@naos-ui/vite"

naos({
  include: /\.wc\.tsx$/,
  exclude: /node_modules/,
})
```

In dev mode, saving a `.wc.tsx` file triggers a full page reload rather than
hot module replacement. The browser's custom element registry does not allow
re-registering a tag name, so existing instances cannot be upgraded in place;
the plugin reloads the page so the edited definition takes effect
predictably. Files outside the plugin filter keep Vite's normal HMR behavior.

The Vite plugin emits `naos-manifest.json` for every normal build. The manifest
records the package identity, stable tag names, source paths, and whether a
component also received Declarative Shadow DOM output.

```ts
import { naos } from "@naos-ui/vite"

naos({
  manifestFile: "naos-manifest.json",
  prerender: true,
})
```

The plugin does not write prerendered HTML. With `prerender` enabled (the
default), it checks during the build whether each component can be serialized
to Declarative Shadow DOM and records the result in the manifest. Set
`manifestFile: false` to disable the artifact. `prerender: false` skips that
check and lists every component without DSD; normal component metadata remains
available.

For direct prerendering, call the Node wrapper with source text and initial
props. If the source uses `?inline` CSS imports outside the Vite plugin, pass
resolved CSS text through `inlineStyles` keyed by local import name. Once a
component enters the prerender path, the Rust core serializes it as host HTML
with `<template shadowrootmode="open">`.

```ts
import { readFileSync } from "node:fs"
import { renderDeclarativeShadowDom } from "@naos-ui/compiler"

const css = readFileSync("counter.wc.css", "utf8")
const source = readFileSync("counter.wc.tsx", "utf8")

const rendered = renderDeclarativeShadowDom({
  filename: "counter.wc.tsx",
  inlineStyles: { css },
  props: { label: "Count" },
  source,
})

console.log(rendered.html)
```

The generated client module reuses an existing declarative shadow root before
falling back to `attachShadow()`. Hydration markers are emitted only in DSD
HTML and are internal generated markup, not semver-protected selectors.
Development builds throw a plain `Naos hydration mismatch` `Error` (not a
structured compiler diagnostic); production builds remount imperatively if the
prerendered structure is stale. "Production" means `import.meta.env.DEV` is
`false`, as Vite sets it; when nothing defines it, the code assumes
development.

See [Generated output contract](generated-output-contract.md) for the first
batch of semver-facing generated behavior and the internal details that tests
may assert only to protect hydration behavior.

## Function Components

Exported PascalCase functions are the preferred component declaration form. The
compiler combines the function's kebab-case name with the nearest package's
normalized name.

* `Counter` in `@acme/widgets` becomes `acme-widgets-counter`.
* `CounterButton` in package `shop` becomes `shop-counter-button`.
* `URLBadge` in a package with `naos.tagPrefix: "demo"` becomes
  `demo-url-badge`.

`naos.tagPrefix` is the only override. It is package-wide, must use lowercase
hyphen-separated words, and cannot begin with `xml`. The package version is
included in metadata and diagnostics but never in the public tag. Loading two
versions on one page is unsupported; the first registration wins and later
conflicts warn.

Function props use normal TypeScript types and destructuring defaults. The
compiler turns those destructured names into observed properties and attributes.

Naos function components are instance setup declarations. The component body is
analyzed and lowered into a generated Custom Element class; it is not called
again as a React-style render function during updates. Use `state()`,
`computed()`, prop reads, `effect()`, and `host().update()` to participate in
generated updates. The mental model is closer to Solid's setup-once components
and Svelte's compiled component instances than to runtime rerendering. The
single JSX return declares the view for that instance.

That single return is a compiler boundary, not a one-state UI limitation.
Loading, error, empty, and ready variants should be represented as state or
derived values inside the returned view, using explicit control-flow primitives
such as `<Show>` for binary conditionals and `<Switch>/<Match>` for mutually
exclusive state views.

```tsx
export type TextFieldProps = {
  disabled?: boolean
  label?: string
  maxLength?: number
}

export function TextField({
  disabled = false,
  label = "Name",
  maxLength = 80,
}: TextFieldProps = {}) {
  return (
    <label>
      {label}
      <input disabled={disabled} data-max-length={maxLength} />
    </label>
  )
}
```

The generated JavaScript property names stay camelCase. Observed attributes use
kebab-case, so `maxLength` observes `max-length`.

## Component Options

Function components can export an `options` constant for component CSS, registration and focus behavior.

```ts
import { type ComponentOptions } from "@naos-ui/core"
import css from "./text-field.css?inline"

export const options = {
  styles: [css],
} satisfies ComponentOptions
```

* `define: false` exports the generated class for explicit registration. A library may subclass it and register the subclass with its existing tag. The component's generated type declarations then have no `HTMLElementTagNameMap` entry, so add one for the class you register:

  ```ts snippet
  customElements.define("acme-text-field", TextField)

  declare global {
    interface HTMLElementTagNameMap {
      "acme-text-field": TextField
    }
  }
  ```

* `delegatesFocus: true` delegates focus into the shadow root. It applies to client-created roots and declarative shadow templates.
* `reflect`: primitive props whose JavaScript updates reflect back to DOM attributes on the host element. Defaults to `false` (no automatic outbound reflection; inbound HTML attributes still update primitive props). Pass a static list of declared primitive prop names (for example `reflect: ["active", "label"]`) to reflect only those attributes, or `reflect: true` to reflect all primitive props.
* `styles`: string expressions compiled into one shared constructable
  `CSSStyleSheet` per component module. Every client-mounted instance adopts
  it through `adoptedStyleSheets`. Component CSS should come from Vite
  `?inline` text imports, for example `import css from "./x.css?inline"`.
  Declarative Shadow DOM prerender serializes resolved inline CSS text as a
  `<style>` element in the declarative shadow template.

CSS stays flat: no Naos CSS graph, CSS Modules contract, Sass
contract, or CSS helper. Use CSS custom properties for theming across component
boundaries.

## Props

Preferred props are declared through the function parameter type and destructured
defaults.

```tsx
export type CounterProps = {
  enabled?: boolean
  label?: string
  step?: number
}

export function Counter({
  enabled = true,
  label = "Count",
  step = 1,
}: CounterProps = {}) {
  return <button disabled={!enabled}>{label}: {step}</button>
}
```

The compiler derives the conversion kind from the TypeScript annotation
first — the inline type literal, or a `type`/`interface` declared in the same
module:

* `boolean` (and literal unions of booleans) become boolean props, including
  props without a default literal.
* `number` (and numeric literal unions) become number props.
* `string` (and string literal unions such as `"info" | "warn"`) become
  string props.
* every other type — arrays, objects, mixed unions, and references the
  compiler cannot resolve — becomes a rich prop: property-only, never
  observed or reflected as an attribute, and set uncoerced so complex data
  round-trips through the property.

When no annotation resolves, the default literal decides: string literals
become string props, `true`/`false` become boolean props, numeric defaults
become number props, and props without defaults fall back to string
conversion. A default literal that contradicts the annotation (for example
`count: number` defaulted to `"many"`) fails compilation with
`NAOS_PROP_TYPE_MISMATCH`.

Each prop becomes a property of the element, so a prop named like one of
`HTMLElement`'s own members replaces that member. That only works when the
member's DOM type accepts the prop's type: a string `title` or a boolean
`hidden` is fine, but a number `id`, a string `style`, or any prop named like
a method (`addEventListener`, `focus`) fails with `NAOS_PROP_NAME_CONFLICT`.
Rename the prop (`itemId` instead of `id`).

The compiler generates property getters/setters and observed attribute
handling for the primitive kinds. Inbound HTML attributes always synchronize
into primitive props (strings and numbers as string values, booleans through
attribute presence). Outbound reflection (JavaScript property writes and parent
`<Child prop={value} />` updates writing back to the host DOM attribute) is
opt-in via `options.reflect` and defaults to `false`. Rich props stay off
`observedAttributes` entirely and cannot be listed in `options.reflect`.

An absent attribute leaves a prop at its default, so a boolean prop that
defaults to `true` needs a way to say `false` in HTML: the attribute value
`"false"` (exactly that text) parses as `false`. Any other value, including the
empty one, means `true`:

```html
<x-counter enabled="false"></x-counter>
<x-counter enabled></x-counter>
```

A Naos parent turns the prop off with `<Counter enabled={false} />`. `null`
and `undefined` restore the child's declared default, like leaving the
attribute out and like a JavaScript default parameter, also when they replace
an earlier `true` or `false`. Declarative Shadow DOM prerendering treats a
`null` prop the same way, and writes a `false` prop whose default is not
`false` as `enabled="false"`, so it hydrates as `false`.

A number attribute that is missing, empty, or not a finite number parses as
the prop's default.

Property writes follow the same rule: `el.size = undefined` or
`el.enabled = null` restores the declared default (and removes the host
attribute when that prop is opted into `options.reflect`), so the element
behaves like one whose markup leaves the prop out. A write made before the
element upgraded restores the default too, and reflects the default after
`onConnected()` if opted in. Other values convert as before: a boolean property
takes `Boolean(value)`, so `false`, `0` or `""` turn it off, and a non-finite
number gives the number prop's default.

String, number, and boolean prop writes use `Object.is` equality on the
converted value, like state writes. A property assignment or attribute change
that leaves the value unchanged does not schedule an update pass or rerun
effects (if opted into `options.reflect`, a property write still syncs the host
attribute). Rich props update the element on every assignment, so assigning a
mutated array or object again still renders it. A changed prop updates the
element synchronously, in one pass.

A prop assigned before the component's module defines the element (for
example by a framework or a code-split route that sets properties first) is
adopted when the element first connects. It wins over the markup attribute,
is converted, and is visible to the component's state initializers and its
first render. A prop opted into `options.reflect` is reflected after the
`onConnected()` callbacks, unless one of them installed its own instance
property of that name (as the checkbox primitive does for its live `checked`
property); that component then owns the property and its attribute stays as
authored.

A parent component sets the props of a PascalCase child component directly. It
skips a prop whose value did not change, and a child that receives several
changed props during one parent update pass renders once, after that pass,
instead of once per prop. In a scheduled update the child renders after the
parent's effects, because Naos flushes parents before their children; with
`host().flushSync()` it renders before them. A parent effect that reads a
child's rendered output should therefore wait for the child's own update.
Dynamic attributes of a custom element written as a lowercase tag, such as
`<naos-dialog label={label()}>`, take the same path; an element that is not a
Naos component gets plain attribute writes. When a connected child exposes live
state under a prop's name, such as the `open` of the overlay primitives, a
changed value is also written to that state once the child has applied its props.

Rich props (arrays, objects, functions) reach the child as properties, since
no attribute can carry them. Each assignment re-renders the child, so a parent
that reassigns a mutated array still updates it. A list row assigns a rich
prop again only when its value is a different object; see
[list rows](#list-rows-and-their-container) for what that means for values
other code writes. A child that upgrades
later picks the value up on its first connect. Declarative Shadow DOM
prerendering leaves rich props out of the markup; the first update after
hydration assigns them.

In TypeScript, a child component also accepts `key`, `data-*` and `aria-*`
attributes and `on*` listeners next to its own props. A listener for one of
the child's `event()` emitters receives an `any` event, since the parent
can't see the emitter's detail type; declare the listener as a prop to type
it.

## State

State values are local to the generated element instance. `state()` is the
public writable local state primitive.

```ts snippet
const count = state(0)

count()
count.set(count() + 1)
count.update((current) => current + 1)
```

State writes use `Object.is` equality. Writing the current value is a no-op: it
does not invalidate computed values, schedule an update pass, mutate the DOM,
or rerun effects. Changed values trigger an update pass for generated text,
dynamic attributes, control-flow containers, and effects.

An update pass leaves out these writes, so a `MutationObserver` on the rendered
output gets no record for them:

* a binding none of whose sources changed does not run;
* a list row writes only text and attributes whose value changed, a style
  object only the properties that changed, and a child component only the props
  that changed.

A native element's attribute or text outside a list is written whenever one of
its sources changed, also when the expression gives the same result. Don't use
mutation records to count updates; use an effect or an event.

State can be initialized from props:

```ts snippet
export function Checkbox({ checked = false }: CheckboxProps = {}) {
  const selected = state(checked)
}
```

This is an uncontrolled-first contract. The prop value initializes component
state once after initial attributes are processed and before mount or
hydration. Later prop or attribute changes do not bind `selected` back to
`checked`; the component owns the state after initialization.

## Form Controls

`formControl()` is an authoring helper for custom controls that need to
participate in a real `<form>`. A component can call it once, directly in its
body like `state()`.

```ts snippet
export function Toggle({ disabled = false, pressed = false, value = "on" }) {
  const active = state(pressed)

  const form = formControl({
    value: () => (active() ? value : null),
    reset: () => {
      active.set(pressed)
    },
    disabled,
  })
  void form
}
```

`disabled` takes a boolean prop, which is then also true while an enclosing
`<fieldset>` is disabled. The compiler rejects any other expression.

Without a `reset` arrow, a form reset initializes every `state()` of the
component again. It uses the current props, not the ones from the first render:
if `state(value)` started with 2 and a script has set `value` to 7 since, the
reset gives 7. A native input does the same with its `defaultValue`.

The browser reads the field name from the host's `name` attribute and skips
the field if the host has a `disabled` attribute. A component that declares
these props should list them in `options.reflect`. Otherwise a property write
such as `element.name = "seats"` doesn't change what the form submits.

Use `model: "checked"` to generate `checked` and `defaultChecked`, or
`model: "value"` to generate `value` and `defaultValue`. The current property
follows the HTML attribute until an explicit property assignment, including
an assignment of the same value. The default property reflects the attribute.
Reset makes the current property follow the latest default again before the
authored reset callback runs. The compiler adopts pre-upgrade properties.
These updates are synchronous and silent. The component owns user events,
editor drafts and the format of its submission and restoration data.

Use an expression or block-body arrow for `value`. Return a string, File, FormData, or null. A FormData value can supply repeated or independently named entries. Pass an optional `state` arrow to preserve separate browser restoration data, even when the submitted value is null. When `state` is omitted, the browser saves the submitted value.

```ts snippet
const form = formControl({
  value: () => {
    const data = new FormData()
    for (const tag of tags()) data.append(name, tag)
    return name ? data : null
  },
  state: () => JSON.stringify(tags()),
  restore: (saved, mode) => {
    if (typeof saved === "string") restoreTags(saved, mode)
  },
  validate: (internals) => {
    if (required && !tags().length) internals.setValidity({ valueMissing: true }, "Add a tag.")
    else internals.setValidity({})
  },
})
```

The compiler attaches one `ElementInternals` to the form-associated host. Validation receives those internals after the submission value is synchronized. A validator can supply a shadow descendant as the focus anchor. The browser passes its saved string, File, or FormData and the mode (`"restore"` or `"autocomplete"`) to `restore`. The control decides how to read saved state and when to emit user events.

### Restoring State

Browsers save the state of a control when the user leaves the page, and pass it
to `restore` when the user comes back and the page loads again. Without a
`restore` arrow the control starts with its defaults. If the browser kept the
whole page in its back/forward cache, the control still has its value and
`restore` doesn't run.

This works in Chromium, Firefox and WebKit, also for prerendered Declarative
Shadow DOM and for components that are defined after the page has loaded. The
[versions we checked](platform-support.md#browsers) differ in some details, for
any form-associated element and not only for Naos:

- Firefox doesn't restore controls that a script added to the page. Put the
  form in the served HTML.
- Firefox saves nothing for a page sent with `Cache-Control: no-store`.
- Only Firefox restores a `File`. Strings and `FormData` work everywhere.
- Only Firefox restores state on a normal reload.
- `autocomplete="off"` on the form turns restoration off in all of them.

### Validity And Handle

The generated element exposes `form`, `labels`, `validity`, `validationMessage`,
`willValidate`, `checkValidity()`, `reportValidity()`, and `setCustomValidity(message)`.
A nonempty custom message takes precedence across field updates and reset.
Clearing it reruns the field validator synchronously. A validator that uses
a shadow descendant as its focus anchor can return that element so custom
messages use the same anchor. Setting a message leaves the submitted value
and user input events alone. An optional `afterValidate(internals)` callback runs
after both the validator and the custom message on every validation pass,
including a direct `setCustomValidity()` call. A composite field can use it
to update the accessible invalid state of its editors synchronously.

Component code can read `form.internals` for standard labels, validity and ARIA APIs. `form.sync()` reevaluates the submitted value, restoration state and validity immediately, including for imperative property writes before connection. Before initial mount, these callbacks must tolerate uninitialized TSX state and missing shadow children. A subclass of a manually registered field can access the same handle using the `formControlKey` symbol from `@naos-ui/core` (registered as `Symbol.for("naos.formControl")`).

## Computed Values

Computed values are read-only derived accessors.

```ts snippet
const count = state(0)
const doubled = computed(() => count() * 2)

doubled()
```

The current compiler milestone supports pure expression-body callbacks. The
generated accessor caches its value within an update pass and invalidates the
cache when state or prop writes mark a source dirty. Computed values can be used
in text bindings, dynamic attributes, `<Show when={...}>`, keyed `.map()` list
expressions, events, and effects.

### Pure helper calls

The compiler can't see what an imported helper reads, so a binding, computed
value or effect that calls one runs on every update. If the helper only reads
its arguments, say so with a `/* @__PURE__ */` comment directly in front of the
call. The expression then runs again only when something in its arguments
changes:

```tsx snippet
import { formatTotal, visibleItems } from "./items.js"

const visible = computed(() => /* @__PURE__ */ visibleItems(items(), query()))

<p>{/* @__PURE__ */ formatTotal(visible().length)}</p>
```

`/* #__PURE__ */` works the same way; both are the annotations bundlers already
use. The comment is a promise the compiler doesn't check. A helper that reads
a store, the clock or a module variable must not carry it, or the binding shows
an old value.

The comment covers one call. Annotate nested calls such as `outer(inner(a()))`
separately, and wrap a call that starts a chain: `(/* @__PURE__ */ format(a())).trim()`.
If a component contains the same expression more than once, annotate every
occurrence.

## Effects And Host Lifecycle

Effects are scoped to a host connection. They run after the element first
mounts, clean up when it disconnects, and run again after every reconnect. A
reconnect performs a full generated update so event bindings and every effect
are re-established, but it does not mount again or reset component state.
Between connections, generated state writes do not restart effects.

After setup, generated code reruns an effect only when its detected state,
prop, or computed dependencies change. Reads inside callbacks the effect only
registers (event listeners, timers, promise reactions, subscriptions, and the
cleanup it returns) are not dependencies, so a listener that reads state does
not re-register on every change. A call to an imported or otherwise unknown
helper in the effect body itself makes the effect rerun on every update pass;
put such connection-scoped work in `onConnected()` instead. Cleanup functions
run before the next effect pass and on disconnect.

```ts snippet
effect(() => {
  const { element, signal } = host()
  element.dataset.ready = "true"

  signal.addEventListener("abort", () => {
    element.dataset.aborted = "true"
  })

  return () => {
    delete element.dataset.ready
  }
})
```

`host()` returns a typed lifecycle handle:

* `id`: a stable instance id, taken from the host's `id` attribute or made of
  the tag name and a number, such as `my-field-3`. The number counts up with
  every host of that tag name that asks for its id, in all documents and shadow
  roots, so these ids stay unique when hosts leave, move or come back. It says
  nothing about the position. The id is set by the first read while the host is
  connected and kept from then on. Leave ids of this form to Naos: it skips one
  that an element in the same root already carries, but can't know of an `id`
  attribute elsewhere that moves there later.
* `element`: the generated custom element instance.
* `root`: the render root, either the shadow root or the host element.
* `props`: the current generated prop values.
* `signal`: an `AbortSignal` aborted during `disconnectedCallback()`. Read
  while the host is disconnected, it is already aborted; the next connection
  gets a fresh signal.
* `update()`: schedules the generated update pass and resolves to an
  update-scoped `AbortSignal` after that pass completes. The signal aborts on
  the next generated update or disconnect.
* `queueTask()`: schedules a task to run after the next generated update pass.
* `flushSync()`: an explicit request to run pending generated updates
  immediately.

Moving a live host with DOM APIs or a keyed-list reconciliation may produce a
disconnect/reconnect pair. The same connection-scoped rules apply: cleanup
runs before the move completes and setup runs after reconnection. A host that
user code reinserts synchronously during its own teardown (from
`onDisconnected()`, an abort listener or an effect cleanup) stays connected:
the reconnection aborts the previous connection's `host().signal`, reruns every
effect after its cleanup, and the rest of the teardown is skipped. Keyed lists
move rows with `Element.moveBefore()` where the browser supports it. A
component without connection-scoped work (no effects, lifecycle callbacks,
`host()` helpers, form controls, row refs, or handlers that read their abort
signal) stays connected through such a move. A handler counts as reading its
signal when it declares a second parameter, or could reach it: a handler passed
by reference, one with rest parameters, or a `function` whose body uses
`arguments` or a direct `eval()`. A plain `function (event) {}` handler does not
count, so it doesn't prevent such a move. Moving a host
between documents also preserves its state; Naos does not currently expose an
authoring-level `adoptedCallback`, and connection setup resumes when the host is
inserted into its destination document.

## Dev-Only Tracing

`inspect(...values)` logs the given reactive value expressions to the console
whenever one of their sources changes, plus once on mount. The compiler lowers
it onto the same dependency-gated update path as DOM bindings, guarded by the
generated development check — production builds where the bundler defines
`import.meta.env.DEV` as `false` skip the tracing entirely. Like the other
authoring APIs it only works inside compiled components.

```tsx snippet
const count = state(0)
const doubled = computed(() => count() * 2)

inspect(count(), doubled())
// console: [naos] <x-counter> inspect(count(), doubled()) 1 2
```

Setting a state to an identical value does not re-fire the trace, because the
update pass never runs — the same `Object.is` bail-out that gates DOM updates.

## Runtime Errors

Generated render and effect errors do not leave an update scope open. Pending
`host().update()` promises still resolve, queued host tasks are isolated from
one another, and after a render error the next state change performs a full
recovery update. Each effect and effect cleanup is isolated: one that throws is
reported, and the other effects and cleanups still run. A throwing
`onConnected()` or `onDisconnected()` callback is reported without skipping
the first render or the disconnect teardown (aborting `host().signal`, event
signals and pending updates, and running effect cleanups). Effects stop running
as soon as their host disconnects, also in the middle of an update pass. The
host dispatches a bubbling, composed `naos-error` event whose detail is
`{ error }`, then forwards the same value to the platform `reportError()`
channel. The event is observational and is not cancelable.

An effect that writes state it also reads, such as
`effect(() => count.set(count() + 1))`, would schedule a new update from every
update. After 100 such update turns in a row, the host stops scheduling and
reports `Error("Naos: effect update loop stopped")` the same way. The state
that changed stays marked and renders with the next update. A turn that
leaves nothing scheduled resets the count, so separate cascades don't add up.

Errors thrown by native event handlers follow the browser's native event error
path. They do not run inside the generated update scope, so they cannot leave
`host().update()` pending. Naos does not currently expose an authoring-level
error hook; consumers can observe `naos-error` on the host or an ancestor.

## Events

Events are typed at authoring time.

```ts snippet
const change = event<number>("change")

change.emit(count())
```

The generated emitter dispatches a `CustomEvent` with `bubbles: true`,
`composed: true`, and `cancelable: false` by default. Pass dispatch flags as a
second argument to change them; the compiler reads them at build time, so they
must be boolean literals in an object literal:

```ts snippet
const local = event("local-change", { bubbles: false, composed: false })
```

Anything else, such as a variable or spread, fails with
`NAOS_UNSUPPORTED_SETUP_STATEMENT`. `change.eventName` holds the DOM event
name.

The JSX attribute owns the DOM event name: `onClick` compiles to `click`,
`onKeyDown` to `keydown`, and `onDataReady` to the custom event name
`data-ready`. Use a bare callback for ordinary handlers. Use
`on(handler, options?)` when the handler needs an invocation-scoped
`AbortSignal` or native `addEventListener()` options such as `capture`,
`passive`, or `once`. The signal aborts when the same listener runs again or
the host disconnects.

Every signal Naos aborts (handler signals, `host().signal` and the signal from
`host().update()`) carries the same `AbortError` object as its `reason`. Check
`signal.aborted` or `signal.reason.name === "AbortError"`. The object's identity,
message and stack don't tell you which signal aborted or why, so don't compare
reasons to tell aborts apart and don't add properties to one.

```tsx snippet
<button
  onClick={on(async (event, signal) => {
    event.preventDefault()
    await save(signal)
    if (signal.aborted) return
    count.update((value) => value + 1)
  }, { capture: true })}
>
  {count()}
</button>
```

## JSX Surface

The MVP supports native element tags, text interpolation, static attributes,
dynamic attributes, event handlers, PascalCase child components, explicit
`<Show>` conditionals, keyed `.map()` lists, and slots.

```tsx snippet
return (
  <button part="button" disabled={disabled} onClick={() => count.update((n) => n + 1)}>
    <slot name="icon" />
    {label}: {count()}
  </button>
)
```

Supported typed attributes include common DOM attributes, `aria-*`, `data-*`,
`part`, `slot`, `class`, `value`, `ref`, and common event handlers such as
`onClick`, `onInput`, `onFocus`, and `onBlur`. Additional intrinsic element
names are accepted through the JSX index signature.

Use `ref` when component logic needs a direct element handle without querying
the shadow root. On a static element, identifier refs are assigned once at
mount or hydration. Inline arrow refs also run once. Use `onConnected()` and
`onDisconnected()` for work tied to the host's connection. Only the compiler
assigns the variable. Component code that does (`button = null`) doesn't compile.

Declare the variable as `null as Type | null`. With `let button: Type | null =
null`, TypeScript sees that nothing in the source assigns it and treats it as
`null` inside your handlers.

```tsx snippet
let button = null as HTMLButtonElement | null

onConnected(() => {
  button?.focus()
})

return (
  <button ref={button} onClick={() => button?.setAttribute("data-clicked", "true")}>
    Save
  </button>
)
```

A virtual `<For>` has a ref too, as one of its options. The variable then holds a
`VirtualListHandle`, whose `scrollToIndex()` jumps to a row, rendered or not. It
is assigned at the same time as the element refs, so `onConnected()` can already
use it. Each list needs its own variable:

```tsx snippet
let list = null as VirtualListHandle | null

return (
  <section>
    <button onClick={() => list?.scrollToIndex(500, { align: "start" })}>Row 501</button>
    <ul>
      <For each={rows()} virtual={{ size: 40, scroller: "self", ref: list }}>
        {(row) => <li key={row.id}>{row.text}</li>}
      </For>
    </ul>
  </section>
)
```

The [virtualization guide](../sites/docs/app/routes/guide/virtualization.mdx#jump-to-a-row)
covers start positions, rows added just before a jump, and moving the focus.

### Element-scoped behavior in a keyed row

A component can own behavior for one of its elements, such as an observer on an
input. Give the element a `ref`, start the observer in `onConnected` and stop it
in `onDisconnected`. The ref identifies the node. The connection callbacks own
the lifetime, including disconnecting and reconnecting the same component. When
a keyed list renders one such component per row, removing a row disconnects that
component while the list stays connected.

Inside `<For>`, a callback ref can register a row element and return a cleanup
function. For example, an option can participate in keyboard navigation while
it is visible and enabled:

```tsx snippet
<For each={options()}>
  {(option) => (
    <li key={option.value} hidden={!option.visible}
        ref={option.visible && !option.disabled ? option.bind : undefined}>
      {option.label}
    </li>
  )}
</For>
```

Naos calls `option.bind(node)` after placing the row in DOM order. Moving a row
with the same key and callback preserves its registration. Changing or clearing
the callback, removing the row, or disconnecting the host runs its cleanup.
Reconnecting the host registers its current rows again. An inline arrow creates
a fresh callback when the list updates. Use a stable callback on the item for
a registration that should survive updates. The same rules apply to keyed
`.map()` and position-keyed `<Index>` rows.

### List rows and their container

A keyed list owns the element it renders its rows into. When the list is its
parent element's only child, that is the parent element itself, such as the
`<ul>` around a `<For>`. Naos remembers the rows it placed there and does not
read the DOM again before it changes them. Don't add, remove or reorder
children of that element from outside. A row removed that way makes the next
list update throw, and an added node has no defined position. Put
other content next to the container, and change the list through its items.

A row is built once per key and then patched. See
[Runtime boundary behavior contracts](runtime-boundary.md#behavior-contracts)
for the full list of runtime invariants (shared `AbortError` reason, idempotent
writes, coalesced child flushes, container ownership, delegated listeners,
cached row child props, and `moveBefore()` handler eligibility). Two practical
consequences for list rows:

* Its event listeners are installed once and read the row's current item and
  index when they run. Updating or moving the row does
  not install them again. A `once` listener therefore fires once for as long as
  the row exists, not once per update or reconnect, and an update doesn't abort
  the signal of a handler that is still running. That signal aborts when
  the listener runs again, the row is removed, or the host disconnects.
* It compares each new value with the one it last wrote, not with the DOM. If
  other code changes an attribute of the row or a prop of a child component in
  it, that change stays until the value the parent passes changes. To put the
  parent in charge again, change the item, or change its key to build a new row.

For common bubbling events such as `click`, `input` and `keydown`, the rows of a
list share one listener on the list's container. Handlers behave as if they were
installed on the row element: `currentTarget`, bubbling order and
`stopPropagation()` are the same. These handlers keep a listener per row:

* handlers for other events, including custom events and events that don't bubble
* handlers with `on()` options, or that can read their abort signal, such as a
  handler passed by reference (`onClick={save}`)
* handlers on an element that has a `ref`, a spread or a child component inside,
  and handlers on a component itself

### Formatting dates and numbers in rows

When the items of a list change, Naos evaluates the row expressions of all
rendered items again and writes only the values that differ. Reading a field
costs next to nothing, but `toLocaleString()`, `toLocaleDateString()` and
`toLocaleTimeString()` are slow when you pass options, because browsers create a
new formatter for each call. In our benchmarks, 1,000 such calls took 15 to 76 ms
depending on the browser. That time is spent when the list is created and again
for each change.

Create the formatter once in the module and call its `format()` method in the
row. The same 1,000 calls then took 1 ms or less:

```tsx
import { For, state } from "@naos-ui/core"

type Order = { id: string; placedAt: number; total: number }

const dates = new Intl.DateTimeFormat("en-US", { dateStyle: "medium" })
const dollars = new Intl.NumberFormat("en-US", { currency: "USD", style: "currency" })

export function OrderList() {
  const orders = state<Order[]>([])

  return (
    <ul>
      <For each={orders()}>
        {(order) => (
          <li key={order.id}>
            {dates.format(order.placedAt)}: {dollars.format(order.total)}
          </li>
        )}
      </For>
    </ul>
  )
}
```

For other expensive work, compute the value once when the data arrives and keep it
on the item.

### Child components and control flow

PascalCase child components are rewritten to inferred Custom Element tags.
Direct `.wc` imports are preserved as side-effect imports so the generated child
element module still runs.

```tsx
import { Counter } from "./counter.wc.tsx"

export function Dashboard() {
  return <Counter label="Nested" />
}
```

`<Show>`, `<Switch>/<Match>`, `<For>`, and `<Index>` are compiler primitives,
not runtime components. `<Show>` builds a branch when it first opens. After that
the branch stays mounted: `<Show>` toggles visibility with `display: none` and
its bindings neither evaluate nor write while it is hidden. A closed panel costs
almost nothing until it is opened, and toggling it doesn't create anything.
When you need true unmount/remount lifecycle (for example, disconnecting a child
Custom Element or reclaiming heavy DOM while closed), render a 0-or-1-item keyed
`<For>` instead. `<Switch>`
chooses the first matching `<Match when={...}>` arm and supports one trailing
`<Match>` without `when` as an explicit default. `<For>` is item-keyed and
preserves row nodes by the returned element's `key`. It can opt into FLIP move
animation with `motion="flip"` (measuring preserved row positions around its
keyed reorder and using `@naos-ui/motion` to play a transform-only Web
Animations API transition; reduced-motion users get the same DOM update without
animation), windowing with `virtual`, or bounded row retention with `keepAlive`.
`<Index>` is position-keyed and passes each item as an accessor so row nodes can
stay mounted while their values rebind. The narrow typed `.map()` form remains
supported as item-keyed list shorthand, without list-motion, virtualization, or
retention options.

So the content of a branch that never opened isn't there yet:

* Child components in it are created and connected when it opens. In a branch
  that is open from the start this happens right after `onConnected()`.
* `new FormData(form)` doesn't have its fields, and it has them from the first
  opening on, also while the branch is closed.
* `querySelector()` doesn't find it. Use a `ref` instead: a branch with a `ref`
  (also in the rows of a list) is built with the component.

Branches are also built with the component if they contain a form action, a
virtual list, a `checked` radio button or an `open` `<details>` with a `name`,
and if they are in a `<select>`.

The rows of a list are different. They are clones of a finished row, so a
`<Show>` or `<Switch>` in a row has all its branches from the start, and form
fields in a closed one are submitted.

Prerendered Declarative Shadow DOM contains all branches, open or closed.

When a keyed list frequently toggles filters (such as switching between "All",
"Active", and "Completed" views), pass `keepAlive` (default cap `1000` retained
rows) or a positive integer literal cap such as `keepAlive={200}` to `<For>`:

```tsx snippet
<For each={visible()} keepAlive>
  {(item) => <li key={item.id}>{item.label}</li>}
</For>

<For each={visible()} keepAlive={200}>
  {(item) => <li key={item.id}>{item.label}</li>}
</For>
```

Detached rows stay in a per-list bounded pool instead of being rebuilt on filter
switches. Re-entering keys reuse their exact DOM node and re-sync all bindings
in place; rows evicted over the cap and all pooled rows on host disconnect run
their normal cleanup. Lists without `keepAlive` (or with `keepAlive={false}`)
pay zero extra runtime or bundle overhead. `keepAlive` cannot be combined with
`virtual`.

Shared spring timing can be emitted as deterministic motion-token classes.
The same preset/configuration produces the same class name and CSS custom
properties, so generated Shadow DOM styles can carry motion variables without
runtime `style` string assembly or global CSS injection.

```tsx snippet
<Show when={count() > 0} fallback={<span>Empty</span>}>
  <span>{count()}</span>
</Show>

<Switch>
  <Match when={status() === "loading"}>
    <p part="status">Loading</p>
  </Match>
  <Match when={status() === "error"}>
    <p part="status error">Error</p>
  </Match>
  <Match when={items().length === 0}>
    <p part="status empty">Empty</p>
  </Match>
  <Match>
    <ul>
      <For each={items()}>
        {(item) => <li key={item.id}>{item.label}</li>}
      </For>
    </ul>
  </Match>
</Switch>

<For each={items()} motion="flip">
  {(item, index) => (
    <span key={item.id} part="indicator" data-index={index}>
      {item.label}
    </span>
  )}
</For>

<Index each={names()}>
  {(name, index) => <input data-index={index} value={name()} />}
</Index>

{items().map((item, index) => (
  <span key={item.id} part="indicator" data-index={index}>
    {item.label}
  </span>
))}
```

`<Switch>` children must be static `<Match>` elements. Dynamic Match lists,
multiple defaults, and defaults before later conditional arms fail during
compiler analysis. Use `<Show>` when a visible subtree is independent, and
`<Switch>/<Match>` when only one view state should be visible at a time.

The accepted `<For>` and `.map()` forms must return a JSX element expression
body and put `key` on the returned root element. `<Index>` does not use a
`key`; choose it for position-stable controls such as editable inputs. Block
bodies, missing item keys, non-JSX map returns, and arbitrary list expressions
fail during compiler analysis.

Give every row a unique key. A list still renders every item when a key
repeats, but only the first row with that key keeps its element across
updates; each later one is rebuilt on every update, which loses its focus
and child component state. Development builds warn once per list.

Item-keyed lists can use a narrow local selector helper when a state value marks
one active key at a time:

```tsx snippet
const selected = state("a")
const isSelected = (id: string) => selected() === id

<For each={items()}>
  {(item) => (
    <button
      key={item.id}
      aria-selected={isSelected(item.id)}
      data-state={isSelected(item.id) ? "selected" : "idle"}
      onClick={() => selected.set(item.id)}
    >
      {item.label}
    </button>
  )}
</For>
```

The compiler lowers row bindings that call `isSelected(item.id)` into keyed
dirty bindings. When `selected` changes, only bindings for the previous key and
the next key rerun; the list container itself still reconciles only when the
list expression changes. The lowering is generic and does not hard-code
`aria-selected`, `data-state`, class names, or text bindings. Unsupported
selector shapes fall back to the normal conservative dependency behavior.

## Class And Style Expressions

`clx()` from `@naos-ui/core` builds class strings from conditional parts. It
accepts strings, numbers, nested arrays, and objects whose keys are included
when their values are truthy; falsy inputs are skipped. Inside components the
compiler lowers `clx` to a generated module helper, so the emitted element code
stays free of `@naos-ui/core` imports. Outside compiled components the same
function works as a plain runtime import.

```tsx
import { clx, state } from "@naos-ui/core"

export function Chip() {
  const active = state(false)

  return (
    <span
      class={clx("chip", active() && "chip--active", { "chip--idle": !active() })}
      onClick={() => active.set(!active())}
    >
      Chip
    </span>
  )
}
```

Braced `style` values on native elements accept strings or per-property
objects. Object keys use camelCase for standard properties and literal
`--custom-property` names for CSS custom properties, which are applied through
`style.setProperty()`. Nullish or `false` property values remove the
property, and properties that disappear from the object between updates are
cleaned up. Static string styles stay plain attributes.

```tsx snippet
<div
  style={{
    "--meter-level": String(level()),
    opacity: level() > 0 ? "1" : false,
  }}
>
  ...
</div>
```

Server prerendering (declarative Shadow DOM) serializes only statically
foldable attribute values; dynamic class and style expressions are applied
when the element hydrates, matching other dynamic attributes.

## Primitive Contracts

Primitive Web Component fixtures should use platform-readable contracts rather
than framework-specific class conventions:

* `part="root|label|control|indicator"` for styling from outside Shadow DOM.
* `slot` for caller-provided content.
* `data-state` for state such as `on`, `off`, `open`, or `closed`.
* `data-disabled` when disabled state needs styling hooks.
* `data-orientation` for horizontal or vertical primitives.
* `aria-*` for accessibility state. Dynamic `aria-*` values preserve `false`
  as the string `"false"` instead of removing the attribute.

```tsx snippet
<button
  part="root control"
  data-state={pressed() ? "on" : "off"}
  data-disabled={disabled || undefined}
  aria-pressed={pressed()}
  disabled={disabled}
>
  <span part="label">{label}</span>
  <slot />
</button>
```

## Verification Commands

From the workspace root:

```sh
pnpm install
pnpm build:native
pnpm check-types
pnpm test
pnpm --filter @naos-ui/example-counter type-check
pnpm --filter @naos-ui/example-counter build
pnpm --filter @naos-ui/example-counter test
cargo fmt --check
cargo clippy --all-targets --all-features -- -D warnings
cargo test --workspace
```
