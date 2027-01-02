# Generated Output Contract

Naos's public product surface is the native Custom Element output produced
from `.wc.tsx` modules. These contracts are intentionally platform-native so
host pages can use generated elements without a framework adapter.

## Public Contract

The following generated behavior is user-facing in 2.x. The
[migration guide](migration-2.md) lists what changed from 1.x:

- the generated module is plain JavaScript (ESM): TypeScript copied from
  handler, effect, and callback bodies is erased in place, type-only imports
  are dropped, and TypeScript that needs code generation (`enum`, parameter
  properties) fails with `NAOS_UNSUPPORTED_SYNTAX`. It imports
  `@naos-ui/runtime/internal` by bare specifier, plus `@naos-ui/virtual` for
  `<For virtual>` and `@naos-ui/motion` for `motion="flip"`, so pages load it
  through a bundler or an import map;
- names that start with `__naos` are reserved for the helpers and locals of
  generated code: a variable, function, parameter, or import with such a name
  fails compilation with `NAOS_RESERVED_NAME`;
- exported PascalCase components infer stable custom-element tag names;
- destructured props become JavaScript properties, with prop kinds derived
  from the TypeScript annotation first (`boolean`, `number`, `string`, and
  literal unions of one primitive) and from the default literal when no
  annotation resolves;
- string, boolean, and number props observe HTML attributes (`observedAttributes`
  / `attributeChangedCallback`), while outbound JS-to-attribute reflection is
  opt-in through `options.reflect` (default `false`); when opted in, boolean
  props reflect as present or absent attributes (including annotation-typed
  booleans without a default literal), and string/number props reflect their
  stringified value;
- props with any other type (arrays, objects, mixed unions, references the
  compiler cannot resolve to a primitive) are rich props: property-only,
  never observed, never reflected, and set uncoerced so complex data
  round-trips through the property without stringification;
- a prop whose annotation and default literal disagree fails compilation
  with `NAOS_PROP_TYPE_MISMATCH`;
- a prop named like an `HTMLElement` member whose DOM type doesn't accept the
  prop's type (a number `id`, a string `style`, a method name) fails
  compilation with `NAOS_PROP_NAME_CONFLICT`, so the element stays a valid
  `HTMLElement`;
- generated elements render into open Shadow DOM by default;
- `styles` entries become one shared constructable stylesheet adopted by
  every client-mounted instance, with inline `<style>` text as the
  Declarative Shadow DOM fallback;
- `part`, `slot`, `data-*`, `aria-*`, and common DOM attributes are emitted as
  platform attributes;
- dynamic `aria-*` values preserve `false` as `"false"`;
- dynamic enumerated attributes write their keyword for a boolean instead of
  removing the attribute: `spellcheck`, `draggable`, `contenteditable` and
  `writingsuggestions` get `"true"`/`"false"`, `translate` gets `"yes"`/`"no"`
  and `autocorrect` gets `"on"`/`"off"` (native elements, including spreads
  and Declarative Shadow DOM output);
- `event()` dispatches native `CustomEvent` instances with Naos's default
  flags (bubbling, composed, and not cancelable) unless its static options
  literal sets `bubbles`, `cancelable`, or `composed`;
- keyed list updates move preserved rows with `Element.moveBefore()` where the
  browser supports it; a generated element with no connection-scoped work
  (effects, lifecycle callbacks, `host()` helpers, form controls, row refs, or
  handlers that can read their abort signal) declares an empty
  `connectedMoveCallback()`, so such a move keeps it connected instead of
  running a disconnect/connect pair. A `function (event) {}` handler without
  `arguments` or a direct `eval()` can't read its abort signal and qualifies
  like an arrow function;
- a keyed list owns its container element: only the list may add, remove or
  reorder that element's children;
- list row event handlers are installed once per row and read the row's
  current item and index when they run. Updating a row neither re-arms a `once`
  listener nor aborts a running handler's signal;
- a list row compares new values with the value it last wrote, not with the
  DOM, so a value other code writes to a row's attribute or child component
  stays until the parent's value changes;
- an update pass skips bindings whose sources did not change, and list rows,
  style objects and child component props skip values that did not change, so
  no mutation is recorded for them. A native attribute or text outside a list
  may be rewritten with an equal value when one of its sources changed;
- a child component whose props change during a parent's update pass renders
  once after that pass, not once per prop. Scheduled updates flush from parents
  to children, so the child renders after the parent's effects;
  `host().flushSync()` renders it before them;
- every signal Naos aborts has an `AbortError` as its reason. All of them share
  one object, so its identity, message and stack carry no information;
- virtualized `<For virtual>` / `<For virtual={{ size | estimate, ... }}>` lists
  render only the active viewport window plus the row that has the focus,
  separated in normal flow by `aria-hidden="true"`
  spacer elements, and emit logical `aria-setsize`/`aria-posinset` (for list
  containers) or `aria-rowcount`/`aria-rowindex` (for table/grid containers)
  unless explicitly authored. With `axis: "horizontal"`, a listbox, menu or tree
  around the list also gets `aria-orientation="horizontal"`, unless the element
  has a spread;
- `virtual={{ ref }}` receives a `VirtualListHandle` with `scrollToIndex()`. A
  call takes effect in the element's next update, after the rows written before
  it are rendered. A call from `onConnected()` takes effect before the first
  paint. An empty or hidden list keeps the last call until it has rows and
  shows, unless its scroller scrolls or the element disconnects first;
- explicit Declarative Shadow DOM prerendering emits host HTML with
  `<template shadowrootmode="open">`;
- generated client classes reuse an existing declarative shadow root before
  falling back to imperative `attachShadow()`;
- the optional template DOM backend serializes only compiler-known static HTML,
  clones a detached `HTMLTemplateElement` per component instance, and retains
  direct handles only for dynamic element and text holes; the default backend
  remains imperative while rollout measurements are collected;
- the template backend passes its static HTML to the runtime as a tagged
  template literal without substitutions; the runtime rejects plain strings;
- the imperative backend uses the same mechanism for static subtrees of three
  or more elements;
- applications enforcing Trusted Types must configure an application-owned
  policy through `configureTemplateHtmlPolicy()` before connecting a component
  with such a template, from either backend, using `verifyTemplateHtml` as its `createHTML` so the
  policy accepts only the HTML Naos is initializing; Naos never creates a
  policy itself;
- compiled components carry their form association, prop and event metadata in the transform
  result, and `renderNaosElementDeclaration()` turns it into a standalone
  `.d.ts` module: the element class with typed properties (rich props surface
  as `unknown`, and so do event detail types that name the module's own or
  imported types), the native form API for form-associated fields, typed `addEventListener`/`removeEventListener` overloads for
  `event()` declarations, and a global `HTMLElementTagNameMap` entry so
  `document.createElement`/`querySelector` return the typed element. With the
  component option `define: false` the declaration has no such entry, because
  the code that registers the class also decides which class the tag returns.
  `@naos-ui/primitives` ships these generated typings for every primitive.
  For your own components, the `dts` option of `@naos-ui/vite` and
  `@naos-ui/unplugin` writes them next to each `.wc.tsx` file, and
  `naos compile --dts` writes them next to the compiled output. tsdown builds
  with `@naos-ui/unplugin` get them in the library's bundled declarations, where
  rich props keep their authored types;
- the compiled module's default export and named export are the element
  class. The setup function in the source is not exported at runtime. The
  generated declaration exports the class's own name (such as
  `CounterElement`) as a type only, because the JavaScript doesn't export it.

## Internal Details

Generated implementation details are not semver-protected selectors:

- private class fields and method names;
- DOM construction order inside generated JavaScript;
- `data-naos-*` hydration and control markers;
- text marker names such as `text0`;
- node marker names such as `node0`;
- the exact wrapper elements used for control-flow containers, including
  whether a list renders its rows directly into its parent element (it does
  when it is that element's only child);
- list row records, row prototypes, and the DOM operations a keyed
  reconciliation performs;
- virtual list driver wiring and `data-naos-virtual-spacer` markers;
- the exact template HTML string and clone-hole paths used by the optional
  template DOM backend, and which static subtrees the imperative backend turns
  into templates.

Tests may assert internal markers only to protect hydration behavior. User
docs, demos, and consumer examples must not ask application code to select or
style those markers.

## Local Contract Tests

`crates/naos-core` contains generated-output contract tests for a
representative primitive component. Those tests protect the first batch of
public surfaces: attributes and properties, `CustomEvent` dispatch, parts,
slots, `data-state`, dynamic ARIA, Shadow DOM style injection, Declarative
Shadow DOM output, and DSD-only internal hydration markers.
