# API Reference

This page summarizes the public package surface on `main`. Rust crates are
internal and are not published to crates.io.

The Stability column uses the tiers from the [package reference](../sites/docs/app/routes/reference/packages.mdx#stability-tiers):
2.x follows semver for all packages (including **Preview**); only
**Experimental** packages may break in minors and are explicitly flagged in
[`CHANGELOG.md`](../CHANGELOG.md), and **Internal** exports are reachable from
an entry point for tests or tooling with no compatibility promise. Every value export
of a package entry is listed here; `scripts/docs-accuracy.test.mjs` fails when
one is missing. Hover help and the generated [core API pages](https://naos-ui.dev/core-api/)
come from the TSDoc on each export.

## Packages

| Package                  | Stability    | Public role                                                                        |
| ------------------------ | ------------ | ---------------------------------------------------------------------------------- |
| `@naos-ui/core`          | Preview      | Authoring primitives and JSX runtime types.                                        |
| `@naos-ui/runtime`       | Preview      | Shared kernel for generated output (see [Runtime boundary](runtime-boundary.md)).  |
| `@naos-ui/router`        | Preview      | Optional platform router for Custom Element app shells.                            |
| `@naos-ui/actions`       | Preview      | Action and form-action primitives with form pending status.                        |
| `@naos-ui/data`          | Experimental | Optional fetch, paging and subscription resources for Custom Element data loading. |
| `@naos-ui/data-convex`   | Experimental | Optional Convex adapter for `@naos-ui/data` resources.                             |
| `@naos-ui/motion`        | Preview      | Framework-free springs, FLIP moves and animation waits.                            |
| `@naos-ui/virtual`       | Experimental | List virtualization engine used by `<For virtual>`.                               |
| `@naos-ui/primitives`    | Experimental | Headless overlay, dialog, tooltip and toast Custom Elements.                       |
| `@naos-ui/testing`       | Preview      | Mount, flush, and inspect helpers for component tests.                             |
| `@naos-ui/compiler`      | Preview      | Node wrapper around the native compiler.                                           |
| `@naos-ui/compiler-*`    | Preview      | Platform-specific optional native compiler bindings.                               |
| `@naos-ui/compiler-wasm` | Experimental | WebAssembly compiler fallback for platforms without a native package.              |
| `@naos-ui/vite`          | Preview      | Vite transform and build manifest plugin.                                          |
| `@naos-ui/unplugin`      | Experimental | Component transform for Rolldown, tsdown, Rollup, and Vite.                        |
| `@naos-ui/cli`           | Preview      | `naos compile`, `naos prerender`, and `naos info`.                                 |

## `@naos-ui/core`

| Export                          | Stability    | Purpose                                                                                                                                       |
| ------------------------------- | ------------ | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `state(initialValue)`           | Preview      | Writable local component state.                                                                                                               |
| `computed(() => value)`         | Preview      | Read-only derived value.                                                                                                                      |
| `effect(() => cleanup?)`        | Preview      | Lifecycle-aware side effect with optional cleanup. Call it synchronously in the component body.                                               |
| `onConnected(callback)`         | Preview      | Run a callback each time the host connects.                                                                                                   |
| `onDisconnected(callback)`      | Preview      | Run a callback each time the host disconnects.                                                                                                |
| `inspect(...values)`            | Experimental | Dev-only reactive tracing: logs the values on mount and whenever one of their sources changes; skipped when `import.meta.env.DEV` is `false`. |
| `event<Detail>(name, options?)` | Preview      | Typed `CustomEvent` dispatcher. Events bubble and are composed unless the static `options` literal says otherwise.                            |
| `on(handler, options?)`         | Preview      | Optional listener-options and invocation-scoped abort-signal marker. Normal JSX listeners use bare handlers.                                  |
| `host()`                        | Preview      | Current element, root, props, lifecycle signal, and update/task handle (`HostHandle`, below).                                                 |
| `clx(...inputs)`                | Preview      | Join class names from strings, numbers, arrays and `{ name: active }` objects. Components use the runtime's copy.                             |
| `formControl(options)`          | Preview      | Submits native form values, validates through ElementInternals and restores saved browser state.                                              |
| `formControlKey`                | Preview      | Symbol for the form handle with native internals and synchronous form updates.                                                                |
| `Show`                          | Preview      | Explicit conditional control-flow primitive (keeps branches mounted with `display: none` and guards inactive bindings).                       |
| `Switch`                        | Preview      | First-match-wins multi-way control-flow primitive.                                                                                            |
| `Match`                         | Preview      | Static branch arm for `<Switch>`, with optional trailing default.                                                                             |
| `For`                           | Preview      | Item-keyed list control-flow primitive with `motion="flip"`, `virtual` windowing, and opt-in bounded `keepAlive` row retention.               |
| `Index`                         | Preview      | Position-keyed list control-flow primitive with item accessors.                                                                               |
| `VirtualOptions`                | Experimental | Options for `<For virtual={…}>`: `size`, `estimate`, `overscan`, `scroller`, `anchor`, `headerRows`, `scaled`, `onRangeChange`.               |
| `VirtualRange`                  | Experimental | `{ start, end, count }` window passed to `onRangeChange`.                                                                                     |
| `ComponentOptions`              | Preview      | Component styles, explicit registration, shadow focus delegation, and opt-in prop-to-attribute reflection (`reflect`).                        |
| `ElementRef`                    | Preview      | JSX `ref` variable or callback type for direct element access.                                                                                |

Authoring primitives are compile-time APIs. They throw if a `.wc.tsx` module is
executed without the compiler transform. `clx` is the exception: it is a plain
function that also works outside components.

`HostHandle`, the value `host()` returns, has these members:

| Member            | Purpose                                                                                                                            |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `id`              | Stable instance id from the host `id` attribute or its root-local order.                                                           |
| `element`         | The generated custom element instance.                                                                                             |
| `root`            | The render root: the shadow root, or the host element without shadow DOM.                                                          |
| `props`           | Current generated prop values.                                                                                                     |
| `signal`          | `AbortSignal` aborted when the host disconnects. Each connection gets a fresh one.                                                 |
| `update()`        | Requests a batched update and resolves to an `AbortSignal` for work tied to that pass; it aborts on the next update or disconnect. |
| `queueTask(task)` | Runs a task after the next generated update pass.                                                                                  |
| `flushSync()`     | Runs pending generated updates now.                                                                                                |

Generated `state.set()` and `state.update()` calls are batched into a microtask.
Use `host().flushSync()` when a handler must observe the updated DOM
immediately after changing state.

## `@naos-ui/runtime`

| Export                                    | Stability | Purpose                                                                                          |
| ----------------------------------------- | --------- | ------------------------------------------------------------------------------------------------ |
| `createNaosEvent(name, detail, options?)` | Preview   | Create a `CustomEvent` with Naos defaults: bubbling, composed, not cancelable.                   |
| `scheduleNaosUpdate(callback)`            | Preview   | Queue a callback on the microtask channel generated components use for batched updates.          |
| `configureTemplateHtmlPolicy(policy)`     | Preview   | Install the Trusted Types policy that compiled components use to create their templates (either DOM backend). |
| `verifyTemplateHtml(html)`                | Preview   | `createHTML` callback for that policy: accepts only the HTML Naos is initializing right now.     |

Generated components import the execution kernel from
`@naos-ui/runtime/internal`. That subpath is a compiler-facing contract, not
an authoring API; see the [runtime boundary](runtime-boundary.md).

```ts
import { configureTemplateHtmlPolicy, verifyTemplateHtml } from "@naos-ui/runtime"

configureTemplateHtmlPolicy(
  trustedTypes.createPolicy("app-naos", { createHTML: verifyTemplateHtml }),
)
```

## `@naos-ui/motion`

| Export                                         | Stability    | Purpose                                                                                                                                                                                                                                                    |
| ---------------------------------------------- | ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `spring(presetOrOptions?)`                     | Preview      | Resolve a spring preset or option object into browser-native duration and `linear(...)` CSS easing. Invalid option values (`NaN`, negative `damping`, non-positive `mass`, `stiffness` or `maxDuration`) fall back to the defaults with a console warning. |
| `springEasing(presetOrOptions?)`               | Preview      | Return only the generated CSS easing string.                                                                                                                                                                                                               |
| `flipMovedElements(firstRects, options?)`      | Preview      | Play transform-only FLIP move animations for preserved keyed elements. Reads all positions before starting any animation; an element that moves again mid-animation continues from where it is.                                                            |
| `autoLayout(container, options?)`              | Preview      | Animate direct-child layout changes of one container on child-list mutations: persisted children FLIP, added children can opt into an enter animation. Returns a dispose function and accepts an `AbortSignal`.                                            |
| `waitForAnimations(element, options?)`         | Preview      | Wait for pending Web Animations API animations, with reduced-motion and timeout guards. Infinite animations, such as a spinner, are not waited on, and neither are animations inside a shadow root below the element.                                      |
| `prefersReducedMotion(query?)`                 | Preview      | Whether the user asks for reduced motion (`false` where `matchMedia` is missing).                                                                                                                                                                          |
| `motionTokens`                                 | Preview      | The built-in spring presets (`gentle`, `smooth`, `snappy`) that the spring helpers accept by name.                                                                                                                                                         |
| `springMotionToken(presetOrOptions?)`          | Experimental | Deprecated, removed in 3.0. Generate a deterministic motion class name plus CSS custom-property rule for a spring token.                                                                                                                                   |
| `springMotionTokenClassName(presetOrOptions?)` | Experimental | Deprecated, removed in 3.0. Generate only the class name.                                                                                                                                                                                                  |
| `springMotionTokenCss(presetOrOptions?)`       | Experimental | Deprecated, removed in 3.0. Generate only the CSS rule.                                                                                                                                                                                                    |

The spring helpers default to the `"smooth"` preset; `flipMovedElements()` and
`autoLayout()` move with `"snappy"`. A minor release may tune the numbers behind
a preset, so pass your own options where a curve has to stay the same. A custom
spring ends after `maxDuration` at the latest, 550 ms unless you set it. Give a
soft spring more time, or it jumps the rest of the way at the end.

The three `springMotionToken*` helpers were made for the primitives' package
build, which no longer uses them. They stay for primitives up to 2.1 and aren't
part of the Preview promise. To put a spring into a stylesheet, write the
`duration` and `easing` of `spring()` into it.

`autoLayout()` targets a deliberately small container and its direct children
only. Positions are snapshotted per mutation pass relative to the container's
scroll content (so scrolling the page or the container between mutations is not
animated), running layout animations are canceled before each new pass, and
reduced-motion users get the same DOM update without animation. It doesn't
animate removed children or size changes. Don't run another `transform`
animation on the same children, because only one of the two takes effect. For a
compiled list, use `<For motion="flip">` instead.

```ts
import { autoLayout } from "@naos-ui/motion"

const list = document.querySelector<HTMLElement>("ul")!
const dispose = autoLayout(list, { layout: "snappy", enter: "fade" })
// later: dispose()
```

## `@naos-ui/data`

| Export                                            | Stability    | Purpose                                                                                                       |
| ------------------------------------------------- | ------------ | ------------------------------------------------------------------------------------------------------------- |
| `fetchResource(key, fetcher, options?)`           | Experimental | Create an abortable, cached, stale-while-revalidate resource from a fetcher, with `refetch()` and `mutate()`. |
| `paginatedResource(key, fetcher, options?)`       | Experimental | Cursor-based bidirectional paging with `loadMore()`, `loadPrevious()` and `refetch()`.                        |
| `pagedWindowResource(key, fetcher, options)`      | Experimental | Sparse offset paging for a known `totalCount`: fetches the pages of the visible `setRange()` window.          |
| `subscriptionResource(key, subscriber, options?)` | Experimental | Create a ref-counted resource from a push subscription source.                                                |
| `bindResource(resource, onChange)`                | Experimental | Deliver a resource's snapshots to a callback and return the cleanup; use it inside `effect()`.                |
| `NaosResourceCache`                               | Experimental | Scope resource cache, in-flight fetches, and active subscriptions; `dehydrate()`/`hydrate()`/`dispose()`.     |
| `defaultNaosResourceCache`                        | Experimental | Shared default cache for simple apps. Resources refuse it while `renderApp()` runs.                           |
| `normalizeResourceKey(key)`                       | Experimental | Convert string, tuple, or object keys into stable cache keys.                                                 |
| `replaceEqualDeep(prev, next)`                    | Experimental | Structurally share unchanged plain object and array subtrees between snapshots.                               |

`null`, `undefined`, and `false` keys disable a resource. Fetchers receive an
`AbortSignal`; equivalent in-flight keys are deduped; cached data is retained as
stale while revalidation runs. Subscription resources share equivalent upstream
subscriptions and keep idle subscriptions alive for `subscriptionKeepAlive` ms
(defaults to `500` ms, capped at `keepAlive`; pass `0` for immediate teardown)
so rapid unmount/remount cycles avoid re-subscribing. Cache writes apply
`structuralSharing` by default (pass `structuralSharing: false` on the cache or
resource to opt out) and skip listener notifications when state and `data` are
unchanged. `mutate(next, options?)` writes optimistic data and rolls it back on
failure unless `rollbackOnError` is `false`.
`@naos-ui/data` intentionally has no provider SDK dependencies; provider-specific
adapters such as Convex should live in separate optional packages.

See [Data Resources](data.md) for examples and the Convex adapter direction.

## `@naos-ui/data-convex`

| Export                                          | Stability    | Purpose                                                         |
| ----------------------------------------------- | ------------ | --------------------------------------------------------------- |
| `convexResource(client, query, args, options?)` | Experimental | Create a resource from a Convex WebSocket query subscription.   |
| `convexMutation(client, mutation, options?)`    | Experimental | Create a typed Convex mutation caller.                          |
| `convexAction(client, action)`                  | Experimental | Create a typed Convex action caller.                            |
| `convexConnectionResource(client, options?)`    | Experimental | Create a resource from Convex connection state.                 |
| `convexQueryKey(query, args)`                   | Experimental | Create the stable `@naos-ui/data` cache key for a Convex query. |

`@naos-ui/data-convex` depends on `@naos-ui/data` and declares `convex` as a peer
dependency. It should be installed only by apps that use Convex.
`convexResource()` and `convexConnectionResource()` accept `subscriptionKeepAlive`
and `structuralSharing` options, inheriting the cache defaults when omitted.

## `@naos-ui/actions`

| Export                                        | Stability | Purpose                                                                                              |
| --------------------------------------------- | --------- | ---------------------------------------------------------------------------------------------------- |
| `action(reducer, initialState, options?)`     | Preview   | Run submissions through a reducer one at a time, with `pending()`, `error()`, `reset()` and abort.   |
| `formAction(reducer, initialState, options?)` | Preview   | An action whose payload is `FormData`; `enhance(form)` routes valid native submissions through it.   |
| `bindAction(action, onChange)`                | Preview   | Deliver action snapshots to a callback and return the cleanup; use it inside `effect()`.             |
| `getFormStatus(element)`                      | Preview   | Pending status of the enhanced form an element belongs to, or `null`.                                |
| `bindFormStatus(element, onChange)`           | Preview   | Deliver that status now and on every change; return the cleanup.                                     |
| `isNaosFormAction(value)`                     | Preview   | Brand check for form actions, so compiled components can detect them without importing this package. |

See [Actions](actions.md).

## `@naos-ui/virtual`

`<For virtual>` builds on this package, and you can use it to write a list by
hand: pick a layout and a driver, create the spacers for `driver.segments()`,
and use the two focus helpers so a focused row stays in the DOM while it is
scrolled away.

| Export                                            | Stability    | Purpose                                                                                                |
| ------------------------------------------------- | ------------ | ------------------------------------------------------------------------------------------------------ |
| `fixedLayout(itemSize, options?)`                 | Experimental | Fixed-size layout engine (`<= 3.0 kB` min+gz with `containerDriver`).                                  |
| `measuredLayout(estimate, options?)`              | Experimental | Variable-size layout with Fenwick-tree prefix sums, jump correction, and prepend `shift`.              |
| `containerDriver(container, options)`             | Experimental | Vertical scrollport driver for `"self"`, `"parent"` or an explicit element, including `anchor: "end"`. |
| `windowDriver(container, options)`                | Experimental | Document viewport scroll driver (`scroller: "window"`).                                                |
| `scaledContainerDriver(container, options)`       | Experimental | Container driver that scales coordinates for lists beyond browser element-size limits.                 |
| `horizontalContainerDriver(container, options)`   | Experimental | Inline-axis driver for horizontal strips and grid columns.                                             |
| `syncSpacer(container, existing, size)`           | Experimental | Create or update an `aria-hidden` block-axis spacer element.                                           |
| `syncHorizontalSpacer(container, existing, size)` | Experimental | Create or update an `aria-hidden` inline-axis spacer element.                                          |
| `resolveFocusedChild(container)`                  | Experimental | The direct child row that contains focus, without piercing shadow DOM.                                 |
| `watchPinnedFocusOut(row, onLeave, signal?)`      | Experimental | Call `onLeave` once focus leaves a row pinned outside the window.                                      |
| `NaosVirtualLayout`                               | Experimental | What a layout function returns: item count, sizes and offsets.                                         |
| `NaosVirtualFixedOptions`                         | Experimental | Options for `fixedLayout()`: `gap` and `padding`.                                                      |
| `NaosVirtualMeasuredOptions`                      | Experimental | Options for `measuredLayout()`: `gap` and `padding`.                                                   |
| `NaosVirtualPadding`                              | Experimental | `[start, end]` padding of a layout in pixels.                                                          |
| `NaosVirtualDriver`                               | Experimental | What a driver function returns: the window, `segments()`, row measurement and `scrollToIndex()`.       |
| `NaosVirtualDriverOptions`                        | Experimental | Options for `containerDriver()`.                                                                       |
| `NaosVirtualScaledDriverOptions`                  | Experimental | Options for `scaledContainerDriver()` and, without `axis`, for `horizontalContainerDriver()`.          |
| `NaosVirtualWindowDriverOptions`                  | Experimental | Options for `windowDriver()`.                                                                          |
| `NaosVirtualScrollerTarget`                       | Experimental | `"parent"`, `"self"` or the scrolling element.                                                         |
| `NaosVirtualAnchor`                               | Experimental | `"start"`, or `"end"` for chat and log feeds.                                                          |
| `NaosVirtualAxis`                                 | Experimental | `"vertical"` or `"horizontal"`.                                                                        |
| `NaosVirtualSegment`                              | Experimental | One entry of `driver.segments()`: a spacer or a run of items.                                          |
| `NaosVirtualScrollToOptions`                      | Experimental | Options for `driver.scrollToIndex()`: `align` and `behavior`.                                          |
| `NaosVirtualScrollAlign`                          | Experimental | `"start"`, `"center"`, `"end"` or `"nearest"`.                                                         |

Get layouts and drivers from the functions above instead of writing your own. A
minor release may add members to `NaosVirtualLayout` and `NaosVirtualDriver`,
and new options. `bindMeasurer` and `adoptMedian` of a layout are internal and
may change in any release.

Only the drivers need the following exports. They are deprecated and go away in
3.0:

| Export                                                   | Stability | Use instead                                                    |
| -------------------------------------------------------- | --------- | -------------------------------------------------------------- |
| `resolveScroller(container, target?)`                    | Internal  | The driver's `scroller` option and `driver.scroller`.          |
| `resolveHorizontalScroller(container, target?)`          | Internal  | The driver's `scroller` option and `driver.scroller`.          |
| `computeVirtualSegments(layout, start, end, persisted?)` | Internal  | `driver.segments(persisted)`.                                  |
| `NaosVirtualMeasureHooks`                                | Internal  | `measuredLayout()` passed to a driver, which connects the two. |
| `NaosVirtualRowMeasurer`                                 | Internal  | `driver.observeRow()` and `driver.unobserveRow()`.             |

## `@naos-ui/primitives`

Experimental headless overlay Custom Elements: dialog, popover, dropdown, menu,
context menu, hover card, tooltip and toast. Import the package root to register
every element, or a subpath such as `@naos-ui/primitives/dialog` for one. The
[element reference](../sites/docs/app/routes/reference/api.mdx#naos-uiprimitives)
lists each element's attributes and events; a test checks those tables against
the compiler's metadata. The [primitives README](../packages/primitives/README.md)
covers parts, slots and styling hooks.

## `@naos-ui/testing`

| Export                          | Stability    | Purpose                                                                                     |
| ------------------------------- | ------------ | ------------------------------------------------------------------------------------------- |
| `mount(tagOrElement, options?)` | Preview      | Create an element with `attrs` and `props`, append it, wait for its first render.           |
| `flush(turns?)`                 | Preview      | Await several scheduler turns so cascaded updates settle.                                   |
| `nextTick()`                    | Preview      | Await one turn of the Naos update scheduler.                                                |
| `captureEvents(target, name)`   | Preview      | Record `CustomEvent`s of one name; the mounted handle's `capture()` disposes automatically. |

See [Testing](testing.md).

## `@naos-ui/compiler`

| Export                                                  | Stability | Purpose                                                                                                |
| ------------------------------------------------------- | --------- | ------------------------------------------------------------------------------------------------------ |
| `transformComponent(request)`                           | Preview   | Compile one `.wc.tsx` module. Returns code, source map, style imports, props, events and metadata.     |
| `transformComponentAsync(request)`                      | Preview   | Asynchronously compile one `.wc.tsx` module on the native compiler's persistent worker pool.           |
| `renderDeclarativeShadowDom(request)`                   | Preview   | Render a component's host HTML with a Declarative Shadow DOM template.                                 |
| `renderDeclarativeShadowDomAsync(request)`              | Preview   | Asynchronously render a component's host HTML with a Declarative Shadow DOM template.                  |
| `NaosCompilerError`                                     | Preview   | Error thrown for compile failures, with structured `diagnostics[]`.                                    |
| `isNaosCompilerError(error)`                            | Preview   | Type guard for `NaosCompilerError`.                                                                    |
| `formatNaosCodeFrame(source, loc)`                      | Preview   | Source lines around a diagnostic location with a `^` marker, for terminal output.                      |
| `naosDiagnosticDocsUrl(code)`                           | Preview   | Docs link for a diagnostic code: its row in the diagnostic catalog.                                    |
| `getNativeInfo()`                                       | Preview   | Compiler core version (`{ coreVersion }`) of the loaded binding.                                       |
| `renderNaosElementDeclaration(input)`                   | Preview   | Emit a typed `.d.ts` for a compiled element: class, properties, events, `HTMLElementTagNameMap` entry. |
| `createNaosManifest(entries)`                           | Preview   | Build a `naos-manifest.json` object for the components of one package.                                 |
| `serializeNaosManifest(manifest)`                       | Preview   | Serialize that manifest as formatted JSON.                                                             |
| `resolveNaosPackageContext(filename, packageJsonPath?)` | Preview   | Find the owning package and resolve its tag prefix.                                                    |
| `createNaosPackageContextCache()`                       | Preview   | Create a per-directory cache for `resolveNaosPackageContext()` lookups across multi-file builds.       |
| `normalizePackageName(name)`                            | Preview   | Turn a package name into a tag prefix (`@acme/MyWidgets` → `acme-my-widgets`).                         |
| `setNativeBindingsForTesting(bindings)`                 | Internal  | Replace the native bindings with a stub in tests; `null` restores them.                                |

```ts snippet
type TransformComponentRequest = {
  source: string
  filename: string
  domBackend?: "auto" | "imperative" | "template"
  // Compilation mode: "development", "production", or "auto" (default).
  mode?: "development" | "production" | "auto"
  // Whether to generate a source map. Defaults to true.
  sourcemap?: boolean
  // Owning package.json for virtual sources without one next to `filename`.
  packageJsonPath?: string
  // Pre-resolved package context to skip walking the filesystem for package.json.
  packageContext?: NaosPackageContext
}

type TransformComponentResult = {
  code: string
  map?: SourceMap
  hasChanged: boolean
  styleImports: Array<{ localName: string; source: string }>
  tagName: string
  className: string
  exportName?: string
  shadow: boolean
  formAssociated: boolean
  formModel?: string
  props: NativePropDefinition[] // { propName, attributeName, kind, defaultValue }
  events: NativeEventDefinition[] // { eventName, detailType? }
  package: NaosPackageContext // { name, version, tagPrefix, packageJsonPath }
}
```

`hasChanged` is `true` when the generated code differs from the input module
source. `styleImports` lists the `?inline` CSS imports the compiler saw, so
build integrations can resolve and watch them without re-parsing the source.
`props` and `events` feed `renderNaosElementDeclaration()`; the build manifest
records only the component identity. `domBackend` defaults to `"imperative"`; `"template"` requires a
whole-component parser-safe shape, while `"auto"` selects templates only when
the raw generated module is at least 5% smaller.

```ts snippet
type RenderDeclarativeShadowDomRequest = {
  filename: string
  source: string
  props?: Record<string, unknown>
  inlineStyles?: Record<string, string>
  packageJsonPath?: string
  packageContext?: NaosPackageContext
}
```

The result carries `html`, `templateHtml`, `usesDeclarativeShadowDom` and the
same component metadata as a transform.

Compiler failures throw `NaosCompilerError` with structured `diagnostics[]`.
Diagnostics include code, severity, message, filename, optional span and
line/column `loc`, and optional hint. See [Compiler diagnostics](compiler-diagnostics.md).

## `@naos-ui/compiler-wasm`

Exports `transformComponent`, `transformComponentAsync`,
`renderDeclarativeShadowDom`, `renderDeclarativeShadowDomAsync`, and
`getNativeInfo` with the native binding's request and result shapes. `@naos-ui/compiler` loads
it automatically as a last resort once it is installed; apps don't call it
directly. See [Native distribution](native-distribution.md).

## `@naos-ui/vite`

| Export                                     | Stability | Purpose                                                                           |
| ------------------------------------------ | --------- | --------------------------------------------------------------------------------- |
| `naos(options?)`                           | Preview   | The Vite plugin: transforms `.wc.tsx` modules and emits `naos-manifest.json`.     |
| `renderNaosDeclarativeShadowDom(request)`  | Preview   | Re-export of the compiler's `renderDeclarativeShadowDom()` for prerendering HTML. |
| `formatNaosDiagnostics(diagnostics, file)` | Preview   | Format diagnostics as `file:line:column severity CODE: message` lines with hints. |

`naos(options)` transforms accepted `.wc.tsx` modules and emits a
`naos-manifest.json` build artifact that lists compiled components and marks
the ones that can be prerendered to Declarative Shadow DOM. It does not write
HTML; call `renderNaosDeclarativeShadowDom()` for that.

| Option         | Default                | Purpose                                                                                             |
| -------------- | ---------------------- | --------------------------------------------------------------------------------------------------- |
| `include`      | `/\.wc\.tsx$/`         | Modules to transform.                                                                               |
| `exclude`      | `/node_modules/`       | Modules to skip.                                                                                    |
| `domBackend`   | `"imperative"`         | DOM backend forwarded to each transform.                                                            |
| `mode`         | Vite command / `lib`   | Compilation mode: `"development"` on serve, `"auto"` for `build.lib`, `"production"` for app builds. |
| `prerender`    | `true`                 | Build-time DSD check recorded in the manifest. `false` skips it; `{ include, exclude }` narrows it. |
| `manifestFile` | `"naos-manifest.json"` | Manifest file name. `false` skips the manifest.                                                     |
| `dts`          | `false`                | Write a `<component>.wc.tsx.d.ts` with the typed element next to each component.                    |

## `@naos-ui/unplugin`

| Export                | Stability    | Purpose                                                                                                    |
| --------------------- | ------------ | ---------------------------------------------------------------------------------------------------------- |
| `naosPlugin`          | Experimental | Plugin with `.rolldown()` (also for tsdown), `.rollup()` and `.vite()` accessors. Also the default export. |
| `naosUnpluginFactory` | Experimental | The factory behind `naosPlugin`, for your own unplugin instance. From `@naos-ui/unplugin/factory`.         |

Options: `include` and `exclude` (regular expressions), `domBackend`, `mode`
(`"development"`, `"production"`, or `"auto"`; defaults to `"auto"` under Vite
and tsdown and follows `NODE_ENV` otherwise), `dev` (boolean shorthand for
`mode`), `minifyCss` (minifies `?inline` CSS by default, except in development
mode), `dts`, and `sourcemap` (defaults to `true`).
The plugin covers the compile step, `?inline` CSS loading, and element types in
the declarations tsdown bundles; DSD prerendering and the manifest stay in
`@naos-ui/vite`.

## `@naos-ui/router`

| Export                   | Stability | Purpose                                                                                                                                                                              |
| ------------------------ | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `defineRoutes(routes)`      | Preview   | Declare a route table with typed path params. Returns the routes unchanged.                                                                                                          |
| `route(path, definition)`   | Preview   | Declare one route with a literal path, typed nested `children` for `href()`, and optional parent-param-aware child callbacks.                                                        |
| `createRouter(options)`  | Preview   | Create a router; `start()` intercepts links and forms and renders the current URL.                                                                                                   |
| `redirect(to, options?)` | Preview   | Redirect result for a route `action`.                                                                                                                                                |
| `NaosRouter`             | Preview   | Router instance (`EventTarget`): `start`, `stop`, `navigate`, `replace`, `submit`, `href`, `match`, `prefetch`, `back`, `forward`, `reload`, `currentMatch`, `activeViewTransition`. |
| `renderApp(options)`     | Preview   | Server-render one GET request into `{ html, snapshot, serializedSnapshot }`.                                                                                                         |
| `NaosRenderError`        | Preview   | Error `renderApp()` throws with an HTTP `status` (and `location` for `302`).                                                                                                         |

`createRouter(options)` creates an optional browser-side router for Custom
Element app shells. It maps route records to native element tags or explicit
element factories, lazy-loads route modules, runs abortable route `loader`
hooks, handles explicit `data-naos-action` forms through route `action` hooks,
exposes `naosRoute` with params, search params, loader data, action data, URL,
navigation type, and `AbortSignal`, intercepts same-origin anchors, updates
active-link attributes, restores scroll and focus after route commits, emits
route/action events, and mounts not-found or error routes.

```ts
import { defineRoutes } from "@naos-ui/router"

export const routes = defineRoutes([
  { path: "/", tag: "app-home" },
  {
    path: "/products/:id",
    tag: "app-product",
    loader: ({ params }) => fetch(`/api/products/${params.id}`).then((response) => response.json()),
    action: ({ formData, params }) =>
      fetch(`/api/products/${params.id}`, { body: formData, method: "POST" }),
    focusTarget: "h1,[autofocus]",
  },
])
```

`scrollRestoration` is enabled by default. Push/replace navigations scroll to
the top or hash target, traverse navigations restore the recorded position, and
same-page hash links remain native browser fragment navigation. Positions are
kept in `sessionStorage`, so a reload or a Back from another site restores them
too. Apps can pass a
custom `scrollRestoration.getKey({ url, state, navigation })`, disable the
feature with `scrollRestoration: false`, or skip it per navigation with
`router.navigate("/path", { scroll: false })`.

`focusRestoration` is also enabled by default. After a committed navigation,
focus moves to a route `focusTarget` selector or callback, then `[autofocus]`,
`main`, the first heading, or the outlet, searching the route element's open
shadow roots as well. Apps can disable it globally with
`focusRestoration: false` or per navigation with `{ focus: false }`. Prefer a
real page heading or primary landmark as the focus target so keyboard and screen
reader users get a clear route-change point.

Other `createRouter()` options: `basePath` (default `"/"`) mounts the app under
a path prefix, `linkRoot` (default `document`) sets where links and forms are
intercepted, `notFound` and `error` name fallback routes, and `prefetchTtl`
(default 30 seconds) sets how long a prefetched loader result stays reusable.
`snapshot`, `snapshotCache`, and `onSnapshotMismatch` restore a page rendered
by `renderApp()`. The [router README](../packages/router/README.md#router-options)
covers each option and the current interception limits.

`renderApp({ request, Cache, routes, render, expiresAt, actionData?,
basePath?, dehydrate? })` renders one GET request for a flat, tagged route
with a fresh resource cache and returns `{ html, snapshot,
serializedSnapshot }`. Requests it can't render throw a `NaosRenderError` with
an HTTP `status`. See [App rendering](app-rendering.md).

The router emits `naos:navigationstart`, `naos:navigationcommit`,
`naos:navigationabort`, `naos:navigationerror`, `naos:routechange`,
`naos:actionstart`, `naos:actioncommit`, `naos:actionerror`,
`naos:viewtransitionstart`, and `naos:viewtransitionend` from the router and
the outlet. `NaosRouterEventMap` types each event's `detail`.

The package has no React, Next.js, TanStack Router, Angular, Lit, Vaadin Router,
Waku, or virtual DOM runtime dependency and is not used by generated components
unless an app imports it. It does not own application caching, sessions,
cookies, or backend routing. Its server rendering is limited to `renderApp()`
and the client snapshot restore.

## `@naos-ui/cli`

| Command                  | Purpose                                       |
| ------------------------ | --------------------------------------------- |
| `naos compile <input>`   | Transform one `.wc.tsx` module to JavaScript. |
| `naos prerender <input>` | Emit Declarative Shadow DOM host HTML.        |
| `naos info`              | Print platform and native compiler metadata.  |

`runCli(argv?, io?)` runs the same commands programmatically and resolves to
the exit code. See [CLI](cli.md) for options and examples.
