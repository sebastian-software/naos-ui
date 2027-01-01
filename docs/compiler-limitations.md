# Compiler Limitations

This document records the current MVP boundary. The compiler intentionally
accepts a narrow, statically analyzable subset of TSX so the Rust core can own
semantics without introducing a framework runtime, virtual DOM, or React
compatibility layer.

## Supported Shape

A component module should contain one exported PascalCase instance setup
function. The function body declares per-instance props, state, computed values,
effects, events, host access, and a single JSX view for the generated Custom
Element instance:

```tsx
import { state } from "@naos-ui/core"

export type CounterProps = {
  label?: string
}

export function Counter({ label = "Label" }: CounterProps = {}) {
  const count = state(0)

  return (
    <button onClick={() => count.update((value) => value + 1)}>
      {label}: {count()}
    </button>
  )
}
```

Current analysis expects:

* One exported PascalCase function declaration.
* Module-scope helpers, constants, resources, and actions either in the
  `.wc.tsx` file outside the component function or in a separate `.ts` module
  that it imports. Module code in the `.wc.tsx` file stays module code in the
  output: it runs once when the module loads, before the generated element
  class, and is shared by every instance, like in any ES module. Type-only
  declarations are erased, and `export const options` is consumed by the
  compiler.
* A deterministic inferred Custom Element tag name.
* Destructured function props when props are needed.
* A single JSX return that declares the component view.
* `const` declarations for `state()`, `computed()`, `effect()`, `event()`, and
  `formControl()`.
* A single root TSX element.

OXC validates that the module parses as TSX before transform-specific analysis
runs. The primary component analyzer uses OXC AST facts for `.wc` imports,
function component discovery, local `state()`, `computed()`, `effect()`, and
`event()` declarations, host helper usage, unsupported syntax detection, and
returned JSX template spans.

The exported component function is not a React-style render function and is not
called again during updates. The closest comparison points are setup-once and
compiler-oriented systems such as Solid and Svelte, not runtime rerendering.
Factory render callbacks such as `return () => <JSX>` are not part of Naos's
2.x component shape. Generated state writes, prop changes, effects, and host
updates drive the DOM patch code instead.

The single JSX return can still describe multiple visual states. Loading,
error, empty, and ready views should be modeled as state or derived values and
explicit control-flow subtrees inside the returned template. Use `<Show>` for
binary conditionals and `<Switch>/<Match>` when exactly one state view should
win. The compiler boundary rejects arbitrary returned render functions, not
conditional UI.

Some MVP extraction remains intentionally conservative. Supported callback
bodies and prop default expressions preserve exact source text selected by OXC
nodes. Function props, component options, inline style arrays, returned JSX,
list callbacks, removed APIs, and reactive dependencies are derived from the
OXC AST rather than module-wide or template-wide string scans.

Props are read from the destructured `ObjectPattern` of the single props
parameter, so comments and JSDoc between props are ignored. Prop names must be
ASCII identifiers (`aria-label` as a quoted key is rejected; `ariaLabel`
maps to the `aria-label` attribute). A prop's kind comes from its
TypeScript annotation, resolved through inline type literals, local `type`
aliases and `interface`s, intersections, and local `extends` clauses; then from
a string, number, or boolean literal default. Anything else, such as an array
or function default or a member of an imported props type, stays a rich
property-only prop instead of being coerced to a string. A prop with neither an
annotation nor a default is a string.

`state(propName)` is supported for string, number, and boolean props. The
compiler initializes that state once from current props after initial attributes
are processed and before mount or hydration. This is an initial uncontrolled
value, not a controlled binding.

`formControl()` accepts a statically analyzable options object. The required
`value` callback returns the submitted value. Optional `state` and `restore`
callbacks support browser state restoration. Optional `validate`,
`afterValidate` and `reset` callbacks handle constraint validation and reset.
The callbacks use synchronous arrow functions. The optional `model` is the
literal `"value"` or `"checked"`. `disabled` takes a boolean prop identifier
and no other expression. The prop's type may be an alias or imported; the
compiler can't resolve those and leaves the check to TypeScript. Generated bindings combine that
prop with the effective form-disabled state, including an enclosing fieldset,
without reflecting the fieldset state onto the host attribute. A component can
call `formControl()` once.
Form-associated elements reserve `form`, `labels`, `validity`,
`validationMessage`, `willValidate`, `checkValidity`, `reportValidity`, and
`setCustomValidity` for their generated native API.

## Template Support

The owned template IR supports:

* Native element tags, including custom element names.
* Self-closing elements.
* Nested elements.
* Inline SVG elements retain their SVG namespace. Native HTML `<template>` children are available in the inert `.content` fragment on mount and hydration.
* Static quoted attributes.
* Boolean attributes.
* Braced attribute expressions.
* Event attributes such as `onClick`.
* Text interpolation with `{expression}` chunks.
* JSX text follows the standard JSX whitespace rules (as in Babel, TypeScript,
  and React), on the client and in the DSD prerender: whitespace-only text that
  contains a line break is removed, the remaining lines of a text are trimmed
  and joined with one space, and spaces on the same line as a neighboring tag
  or expression are kept, so `<b>{n}</b> {unit} left` renders `3 items left`.
  Use `{" "}` or `&nbsp;` for whitespace that touches a line break.
* Bound `checked` on a native `<input>` and `selected` on an `<option>` write
  the live property (`el.checked = Boolean(value)`) along with the attribute,
  like bound `value`, so the binding keeps controlling the control after user
  input.
* Explicit `<Show when={...} fallback={...}>...</Show>` control flow.
* Explicit `<Switch>` / `<Match when={...}>` multi-way control flow with one
  optional trailing default `<Match>`. `<Match>` conditions are checked in
  order and stop at the first match.
* Bindings inside a `<Show>` or `<Match>` branch are evaluated only while that
  branch is active, so `<Show when={user()}>{user().name}</Show>` is safe when
  `user()` is `null`. A branch is built when it first opens and stays mounted
  from then on.
* `<Show>` and `<Switch>` inside list rows and inside inline SVG. Inside SVG,
  branch and list containers are `<g>` elements (`<tspan>` inside `<text>`)
  instead of `display: contents` spans.
* Item-keyed `<For each={...}>...</For>` list control flow, with optional
  `motion="flip"` move animation for preserved keyed rows or optional
  `virtual={{ size: ... }}` list virtualization.
* Position-keyed `<Index each={...}>...</Index>` list control flow.
* Keyed `.map()` list control flow shorthand, for example
  `{items().map((item, index) => <span key={item.id} />)}`.
* PascalCase child components imported from direct `.wc` modules. Any other
  PascalCase tag is a compile error.
* Default and named slots.
* `part`, `class`, `data-*`, `aria-*`, and common DOM attributes.
* Spread attributes such as `<a {...attrs()} />` on native elements. See
  [Spread Attributes](#spread-attributes) for which keys they apply.
* `ref` on static native elements. Identifier refs receive the generated element
  once at mount or hydration time. Static callback refs accept
  inline arrow expressions, for example `ref={(element) => useElement(element)}`.
* Callback refs in list rows accept an inline arrow or a callback-valued
  expression such as `ref={item.enabled ? item.bind : undefined}`. The callback
  can return a cleanup function for replacement, removal, or disconnection.

Generated updates currently cover dynamic attributes, text bindings, effects,
`<Show>` containers, `<Switch>` containers, `<For>` containers, `<Index>`
containers, and keyed `.map()` list containers. Item-keyed lists reuse row
nodes by key; index-keyed lists reuse row nodes by position and rebind item
accessors on update.

A list creates each row once, by cloning a prebuilt row prototype, and installs
its event listeners at that point. A handler reads the row's current item and
index when it runs. A later update re-evaluates the row's bindings and writes
only the values that changed; a reorder moves only the rows that left their
relative order, so swapping two rows moves two rows. A list that is the only
child of a plain element (for example `<tbody>` holding a `<For>`) renders its
rows directly into that element.

`<For motion="flip">` is limited to item-keyed `<For>` lists. It uses a
compiler-emitted first/last measurement around the keyed reorder, then delegates
to `@naos-ui/motion` for a transform-only WAAPI animation. It is skipped for
reduced-motion users. `<Index>` and keyed `.map()` do not expose this option.

`<For virtual>` / `<For virtual={{ size?, estimate?, overscan?, axis?, scroller?, anchor?, headerRows?, scaled?, onRangeChange?, ref? }}>`
windows item-keyed `<For>` lists via `@naos-ui/virtual` and emits logical ARIA
attributes (`aria-setsize`/`aria-posinset` on list containers,
`aria-rowcount`/`aria-rowindex` on table/grid containers). Current boundaries:

* `virtual` must be a boolean attribute (defaults to `{ estimate: 32 }`) or an
  object literal; dynamic option objects, specifying both `size` and
  `estimate`, and combining `virtual` with `motion="flip"` or `keepAlive` are
  rejected with diagnostics.
* `size`, `estimate`, `overscan`, `headerRows` and `scaled.maxSize` accept
  numbers, module-level `const` bindings, imports (also through a namespace,
  `sizes.ROW`), and `+`, `-`, `*` and `/` between them. They are read once per
  element, when it first connects, and stay the same when it reconnects. Values
  that can change are rejected: props, state and other names declared in the
  component, `let` and `var`, calls, and object properties. So are names that
  don't reach the output: types, `export const options`, and imports from `.wc`
  modules, inline style sheets or `@naos-ui/core`. The compiler checks literal
  numbers. Development builds check the others and throw a `RangeError` that
  names the option.
  All other options stay literals, because they select the generated code.
* `size` selects `fixedLayout` (no row ResizeObserver); `estimate` (or bare
  `virtual`) selects `measuredLayout` (Fenwick-tree prefix sums, median
  estimation, jump-based scroll correction).
* `ref` takes a setup `let` variable or an inline arrow function. The variable
  can't be shared with another list or an element.
* `scroller` accepts `"parent"` (default), `"self"`, or `"window"`.
  `scroller: "self"` requires `<For>` to be the sole child of its container;
  authors always own scroller layout and `overflow` in CSS.
  `"parent"` uses the nearest `overflow-y: auto | scroll | overlay` ancestor and
  falls back to document scrolling when there is none. Give that ancestor a
  constrained height (`height`, `max-height`, or a sized flex/grid track).
  Without one it grows with its rows and never scrolls. Once the list is
  taller than two viewports and the ancestor still doesn't overflow, the list
  switches to the next scroller up (usually the document). Until then every
  row renders. A sized scroller holding such a list that still fits follows
  the document too, until the list outgrows it.
* `axis` accepts `"vertical"` (default) or `"horizontal"`. Horizontal lists scroll
  sideways inside `scroller: "self"` or the nearest `overflow-x: auto | scroll |
  overlay` ancestor. `scroller: "window"`, `headerRows` and table or grid
  containers are rejected. Authors lay the items out in one line in CSS (a flex
  row, inline blocks, or a grid with one row and `max-content` columns);
  development builds warn when they aren't. A container with a static `role` of
  `listbox`, `menu` or `tree` gets `aria-orientation="horizontal"` unless it has
  an `aria-orientation` or a spread, which could change the role. `axis` must be
  a string literal.
* `anchor` accepts `"start"` (default) or `"end"` (chat and streaming feeds).
* `scaled` (`true` or `{ maxSize }`) opts into coordinate-scaled scrolling for
  lists taller than browser element-height limits. It cannot be combined with
  `scroller: "window"`. Horizontal lists always scale, so they need it only for
  `maxSize`.
* Only rows near the viewport are mounted, so browser find-in-page and
  screen-reader browse mode reach rendered rows only.
* The container must have statically resolvable list or table/grid semantics
  (`<ul>`, `<ol>`, `<menu>`, `<tbody>`, `<table>`, or a static `role` of
  `listbox`, `menu`, `tree`, `list`, `feed`, `rowgroup`, `grid`, `table`, or
  `treegrid`). A static role is a string, `role="list"` or `role={"list"}`. If
  it names several roles, the first one counts. Rows of a `role="feed"` must be
  articles: an `<article>`, a `role="article"`, or a component or dynamic role
  that the compiler can't check. A virtual list inside `role="log"` is rejected,
  because a log is a live region and screen readers may announce the old rows
  that scrolling mounts. Tables/grids with
  non-static header siblings (such as `<slot>` or a header component) require
  an explicit `headerRows` count unless `aria-rowindex` is authored manually.
* `<Index>` and keyed `.map()` stay non-virtual.

Item-keyed list row bindings can use a local keyed selector helper when the
helper is a one-argument arrow function that directly compares a state accessor
to the argument:

```ts snippet
const selected = state("a")
const isSelected = (id: string) => selected() === id
```

Bindings such as `aria-selected={isSelected(row.id)}` and
`data-state={isSelected(row.id) ? "selected" : "idle"}` are lowered to keyed
dirty bindings. Updating `selected` reruns row bindings registered for only the
previous and next keys, without rerunning the full keyed list reconciliation.

### Spread Attributes

A spread on a native element is applied by the runtime whenever its expression
is re-evaluated. Keys that disappeared since the last application are removed. Spread objects often
carry data from outside the component, such as server JSON or URL state, so
the runtime filters keys before they reach the DOM:

* A key of the form `onX` (an uppercase letter after `on`, such as `onClick`)
  adds an event listener when its value is a function and is otherwise ignored.
* Every other key that starts with `on` in any case, such as `onclick` or
  `ONERROR`, is skipped, so a string never becomes an inline event handler.
* `innerHTML`, `outerHTML`, `srcdoc`, `__proto__`, `constructor` and
  `prototype` are skipped.
* `style` accepts a string or an object of style properties.
* `className` and `htmlFor` map to `class` and `for`.
* Every other key is written as an attribute: `null`, `undefined` and `false`
  remove it (`aria-*` keeps `false` as `"false"`), `true` writes an empty
  attribute, and anything else is converted to a string.
* On native elements, only live state that an attribute cannot reach is also
  assigned as a property: `value`, `checked`, `selected`, `indeterminate`,
  `muted`, `selectedIndex`, `valueAsNumber`, `valueAsDate`, `volume`,
  `currentTime`, `playbackRate`, `defaultPlaybackRate`, `srcObject`,
  `scrollTop` and `scrollLeft`. Removing `value` resets it to `""`, or to the
  element's default value where `value` reflects (such as `<option>` or a
  checkbox). Removing a boolean resets it to `false` and `srcObject` to
  `null`; removing a number or `valueAsDate` keeps the current state.
* On custom elements, a key that the element itself defines as an accessor or
  field, such as a Naos prop, is assigned as a property with the raw value
  instead of an attribute, so arrays and objects arrive intact. `null`,
  `undefined` and removing the key restore a Naos prop's declared default (or
  assign `undefined` on other custom elements). Inherited element properties
  such as `title` or `id`, and methods such as `connectedCallback`, are never
  assigned.

Each kind of skipped key logs one console warning. Spreads do not check URL
values: as with a braced `href={...}`, validate URLs from untrusted data before
passing them. Only the spread object is filtered: attributes written directly
in the JSX are compiler-known and keep their usual behavior.

## Dependency Detection Boundary

Reactive update dependencies are detected by parsing each authored expression
with OXC and walking its AST. The visitor understands comments, strings,
template-literal interpolation, regex literals, direct calls, and lexical
bindings introduced by arrow and classic function callbacks. Computed
dependencies resolve recursively, once per computed and transform. Calls to
standard constructors and global conversions (`String`, `Number`, ...), to
timer functions, and to `clx()` imported from `@naos-ui/core` are pure, so only
their arguments contribute dependencies.

An accessor read counts whether it is called directly (`count()`) or handed on
uncalled, as in `format(count)`, `[a, b].map((read) => read())` or
`{ count }`: the code it reaches may call it. Member access on an accessor,
such as `count.set(1)`, is not a read.

State reads inside code that runs later are not dependencies of the
expression or effect that defines it: functions passed to `addEventListener`,
timers (`setTimeout`, `requestAnimationFrame`, ...), promise
`then`/`catch`/`finally`, `subscribe` and observer constructors, and the
cleanup an effect returns. A local function counts as such a callback when
every other reference to it also hands it to one of these APIs; calling it
directly makes its reads count again. Props read there still count, because
the callback keeps the prop values of the run that created it. Other
callbacks, such as array `map` or `forEach` or `host().queueTask()`, run
within the pass and contribute their reads. A `subscribe` callback that a
store also calls once on registration is still treated as later code, so read
any state that should re-run the subscription in the effect body itself.

Calling a local variable that holds anything other than a function defined in
the same body, such as `const read = importedHelper`, a destructured or caught
value, or a variable assigned again later, falls back like an unknown call. So
does a tagged template with an imported tag.

Expressions that cannot be parsed or whose direct calls cannot be classified,
such as imported helpers, fall back to broad reruns. That fallback is
conservative: it may rerun an effect or recompute a binding, but it does not
skip a known state, prop, or computed dependency. A `/* @__PURE__ */` comment
in front of the call limits it to the dependencies of its arguments; see
[Pure helper calls](./authoring.md#pure-helper-calls). Broad text and plain
attribute bindings compare the result with the current DOM value and write
only when it differs.

Keyed selector lowering stays inside that static boundary. The compiler
recognizes direct local one-parameter arrow helpers in either comparison order,
for example `selected() === id` or `id === selected()`. A row binding is keyed
only when the binding expression contains exactly one recognized selector call.
Arbitrary selector bodies, imported helpers, multiple selector calls in one
binding, non-state comparisons, and helper indirection fall back to normal
dependency detection.

## Styling Boundary

`styles: [...]` string expressions become one shared constructable
`CSSStyleSheet` per component module, which every client-mounted instance
adopts through `adoptedStyleSheets`. Declarative Shadow DOM output serializes
the CSS as an inline `<style>` element, written as raw text so CSS syntax such
as `>` stays intact. Public component CSS uses Vite `?inline` imports.

```tsx
import { type ComponentOptions } from "@naos-ui/core"
import css from "./button.css?inline"

export const options = {
  styles: [css],
} satisfies ComponentOptions

export function Button() {
  return <button><slot /></button>
}
```

The current MVP is designed for flat CSS text. Vite owns the import, asset, and
invalidation behavior; Naos does not implement a CSS graph. CSS module
contracts, Sass, recursive CSS imports, CSS asset bundling, and
source-map-aware CSS diagnostics are later milestones. CSS custom
properties are the theming mechanism.

## Declarative Shadow DOM Boundary

Declarative Shadow DOM is generated through the explicit prerender API. Normal
client builds keep the imperative Custom Element path. Once a component enters
the prerender path, Naos emits DSD host HTML by default.

The DSD serializer supports:

* `shadowrootmode="open"` host HTML.
* Static elements, static attributes, text, slots, and resolved `?inline` CSS
  text.
* Prop defaults and JSON-provided prerender props.
* `state()` initializers when they are supported literals or supported
  prop-derived values.
* Literal arrays and objects for initial values.
* Template strings, identifier reads, accessor reads, `+` (string
  concatenation and number addition), unary `-`, `!`, `||`, `&&`, `??`, and
  conditionals over supported values, with JavaScript semantics. An expression
  with any other part (a method call, `-` between values, a comparison) is
  left for the client as a whole.
* Values printed the way the client writes them (`String(value)`), and style
  objects written as CSS declarations. A style value that could end its
  declaration (a `;`, a comment, `!important`, an unclosed string or bracket)
  is left for the client.
* Visible `data-naos-*` markers in DSD HTML only.

The DSD serializer does not execute arbitrary JavaScript or TypeScript. Computed
callbacks, effects, event handlers, imports, browser APIs, and unsupported
dynamic expressions are left for client hydration. Development hydration
mismatches throw a plain `Naos hydration mismatch` `Error`. Production builds
fall back to an imperative remount.

## Unsupported Patterns

The compiler should reject or fail fast on patterns outside the MVP instead of
silently producing framework-like runtime behavior.

Currently unsupported:

* Multiple root JSX elements or fragments.
* Conditional JSX branches outside `<Show>` or `<Switch>/<Match>`.
* Dynamic `<Switch>` children, multiple default `<Match>` arms, or `<Match>`
  outside a direct `<Switch>` child position.
* Unkeyed `.map()` JSX list children.
* `<For>` children without a key on the returned root element.
* `.map()` list callbacks with block bodies or non-JSX return values.
* Nested dynamic lists inside a list row template, such as a `<For>` inside
  another `<For>` row.
* Arbitrary array mapping or list expressions outside the accepted `<For>`,
  `<Index>`, or keyed `.map()` forms.
* Bare identifier refs inside dynamic rows. Each row needs its own callback
  expression instead of a shared element variable.
* Ref callback variables such as `ref={callbackRef}` on static elements.
* Cleanup functions returned from static element refs.
* Spread attributes on PascalCase child components or control-flow elements
  such as `<Show>` and `<Match>`. Spreads on native elements such as
  `<button {...attrs}>` compile.
* Component composition that requires module graph analysis beyond direct `.wc`
  imports.
* Setup statements the compiler does not keep: helper functions or arrows
  (other than keyed selectors), plain `const` values, `let` variables that are
  not refs (`ref={el}` on an element or `virtual={{ ref: list }}` on a `<For>`),
  destructuring, React hooks, bare expressions,
  `if` statements or early returns, and a second `return`. Each one fails with
  `NAOS_UNSUPPORTED_SETUP_STATEMENT` and a span. Inline handlers in JSX
  attributes and derive values with `computed()`.
* `state()`, `computed()`, `event()`, `formControl()`, `effect()`, `inspect()`,
  `onConnected()` and `onDisconnected()` anywhere but directly in the component
  body, for example in an event handler, in the template or as an argument of
  another call. They fail with `NAOS_UNSUPPORTED_SETUP_STATEMENT` too, because
  the generated module doesn't import them. A second `formControl()` does as
  well.
* More than one exported component per `.wc.tsx` module, and arrow-function or
  `export const` components.
* React hooks, Solid runtime signals, or framework lifecycle compatibility.
* Runtime virtual DOM reconciliation.
* Imported CSS object access such as `styles.button`.
* Rest props in function component parameter destructuring.
* Module code in a `.wc.tsx` file that can't survive compilation fails with
  `NAOS_UNSUPPORTED_SYNTAX` and a span: JSX outside the component's returned
  template, references to the component function (it becomes the generated
  `<Name>Element` class), a module-scope declaration named like that class, a
  default export other than the component, an export named `default` or like
  the component, and `@naos-ui/core` authoring helpers such as `state()`
  outside the component (`clx` works). TypeScript that doesn't erase, such as
  `enum`, is rejected as in component code.
* `export const options` that isn't an object literal, or that declares other
  bindings in the same statement, fails with
  `NAOS_UNSUPPORTED_COMPONENT_OPTIONS`.
* Non-`const` authoring declarations.
* Component-local factory-call declarations outside supported authoring helpers;
  wrap per-instance values in `state()` so generated callbacks can access them.
* Factory render functions such as `return () => <button />`.
* Callback expression bodies such as `() => <button />`.
* Non-literal `event(name, options)` options; the flags must be boolean
  literals in an object literal.
* `closed` declarative shadow roots and `shadowrootserializable`.
* A core Declarative Shadow DOM polyfill.

## Native Binding Boundary

The Node package is a thin typed adapter around the Rust N-API module. Published
installs resolve platform-specific optional native packages. Local workspace
development falls back to `packages/compiler/native/naos-node.node`.

```sh
pnpm -w build:native
pnpm check-native-types
```

See [Native distribution](native-distribution.md) for the package matrix,
loader order, source-build guidance, and generated N-API boundary types.

## Error Model

Compiler API failures throw `NaosCompilerError` with `diagnostics[]`.
Diagnostics include a code, severity, message, filename, optional UTF-8 span,
optional hint, and a `docsUrl` that links to the code's catalog row. Vite and
the CLI render that shared structure. See
[Compiler diagnostics](compiler-diagnostics.md) for the current code catalog.

Markup or expressions nested more than 1000 syntax-tree levels deep are
rejected with `NAOS_NESTING_TOO_DEEP`. The Node binding compiles on a thread
with a large stack and reports a compiler panic as `NAOS_INTERNAL_ERROR`, so a
bad file fails its own transform instead of exiting the process that hosts the
compiler.

The first span-rich diagnostic batch covers AST-owned authoring failures such
as removed API calls and invalid `computed()` or `effect()` callbacks. Some
string-parsed and generated-template failures still report module-level
diagnostics until those paths move onto span-aware analysis.

Transforms return a native source-map object from Rust as `map?`. The native
transform includes the original source content and maps generated lines that
contain preserved authoring statements or expressions back to their actual
source line and column. Compiler-owned scaffolding maps to the component
declaration as a stable fallback instead of claiming that every line originated
at source 1:1.

Future work should add span-rich diagnostics and fixture coverage for every
supported rejection path, then extend expression-level mappings to every piece
of compiler-owned scaffolding where a more specific authored node exists.

## Conformance Fixtures

The local conformance suite in
`crates/naos-core/tests/fixtures/conformance` defines the durable compiler
boundary for accepted, rejected, and Declarative Shadow DOM authoring patterns.
See [Compiler conformance fixtures](conformance-fixtures.md) for the fixture
layout and rules for adding coverage when compiler syntax changes.
