# Runtime Boundary

`@naos-ui/runtime` supplies the small, shared execution kernel used by
compiler-generated Custom Element modules. It removes invariant browser and
reactivity mechanics from each generated module; it is not a framework
runtime, a base class, or an author-facing component API.

Generated modules remain plain `HTMLElement` shells. The compiler owns their
DOM shape, bindings, control flow, and component-specific update callbacks.
Each module imports only the named helpers it uses from
`@naos-ui/runtime/internal`, so normal ESM bundlers can tree-shake unused
kernel capabilities.

## Runtime Inventory

| Area                 | Helpers                                                                                                                              | Boundary                                                                                                                                                  |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Kernel and lifecycle | `K`, `createKernel`, `connect`, `disconnect`, `attrChanged`, `propsSpec`, `stringProp`, `booleanProp`, `numberProp`, `richProp`, `defineProps`, `setupLifecycle`, `defineComponent`, `elementBase`, `hydrationNodes`, `hydrationChildText`                                        | Owns per-instance state records, Custom Element reactions and their sequencing, prop/attribute tables derived from the declared defaults and kinds, the production remount after a hydration mismatch, and registration. It does not provide an inheritance API.  |
| Form-associated elements | `defineForm`, `defineFormModel`, `createFormKernel`, `formHandle`, `valueModel`, `checkedModel` | Adds the native members that every `formControl()` element has (`form`, `validity`, the form callbacks, the `value` or `checked` pair) to the component's own class, and orders value sync and validation. The compiler emits the submitted value and the authored validate, reset, and restore callbacks. |
| Reactivity           | `markDirty`, `markStructuralDirty`, `markAllDirty`, `scheduleFlush`, `flush`, `flushSync`, `shouldUpdate`, `stateAccessor`, `computedAccessor`, `runEffect` | Owns invariant dirty-set, batching, cache, and effect-cleanup mechanics. The compiler still emits what to update and which dependencies each binding has; generated update passes read the dirty set once per source. `markStructuralDirty` marks structural updates (such as virtual list window shifts) without clearing `computed` caches; all windowing math and scroll observation live in `@naos-ui/virtual`, not in the kernel. |
| Element creation     | `el`, `inertEl`, `svgEl`, `mathEl`, `control`, `text`, `fill`, `fillContent`, `setAttrsNS`                                                                                | Creates one native element with its static attributes and already created children. Mounting and list row prototypes call them once; they return DOM nodes, keep nothing, and never compare or update. |
| Platform mechanics   | `emitter`, `hostApi`, `hostId`, `lifecycleSignal`, `listen`, `listenPooled`, `delegateRows`, `ROW`, `attrValue`, `attrKeyword`, `setAttr`, `diffAttr`, `setBoolean`, `setValue`, `showBranch`, `showSvgBranch`, `listItems`, `setChildAttr`, `setChildProp`, `clx`, `applyStyleValue`, `setStyleProp`, `applySpreadAttributes`, `lazySheet`, `reconcileKeyedList`, `reconcileKeyedListPooled`, `clearKeyedPool`, `reconcileKeyedNodes`, `inertDocument`, `registerKeyedList`, `registerKeyedBinding`, `unregisterKeyedBinding` | Wraps repeatable native browser behavior, including class resolution, dynamic style/spread cleanup, minimal-move keyed reordering, bounded opt-in row retention, container-delegated row listeners, and the keyed-selector registry. Generated code supplies DOM targets, list row construction, and application callbacks. |

`@naos-ui/runtime` keeps the small public event and scheduling helpers at its
package root. The `./internal` entry point is a compiler/runtime contract and
is intentionally not an application authoring API.

## Behavior Contracts

To stay close to hand-written DOM performance without turning into a framework
runtime, generated components and `@naos-ui/runtime/internal` rely on explicit
platform contracts (#233):

1. **Shared `AbortError` reason:** Every kernel-owned abort (`host().signal`,
   `host().update()` signals, and `on()` invocation signals) reuses a single
   lazily created `AbortError` `DOMException` instance rather than allocating a
   fresh exception with a stack capture per abort. Consumers should check
   `signal.aborted` or `signal.reason?.name === "AbortError"`, not object
   identity across aborts.
2. **Idempotent cached writes:** Generated cached attribute, text, style, and
   child-prop bindings (as well as `diffAttr()` and `showBranch()`) skip
   writing values that match the last value written (or the static prototype's
   initial value), emitting fewer `MutationObserver` records. Live form-control
   helpers (`setValue()` for `value` and `setBoolean()` for `disabled`,
   `checked`, and `selected`) still write the underlying attribute alongside
   the live property whenever their binding runs so DOM attributes stay in step
   with user-mutated controls.
3. **Coalesced child component flushes:** When a parent update pass writes
   multiple attributes or props to a Naos child component, the child flushes
   once at the end of the parent's update pass (or in its deeper depth bucket
   during a microtask drain) instead of flushing once per attribute. Direct
   external imperative property writes on a child still flush synchronously.
4. **Sole-container ownership for keyed lists:** A keyed `<For>` or `.map()`
   list that is its parent element's only child owns that container element
   directly (`<ul>`, `<tbody>`, etc.) and reconciles from its tracked row list
   without re-reading the container's children. External code must not add,
   remove, or reorder nodes inside a list-owned container.
5. **Container-delegated row listeners and row-lifetime installation:** Common
   bubbling row events share one delegated listener installed once on the list
   container, while non-delegated listeners are installed once per row when the
   row is created. Listeners are not torn down and re-attached on row patches or
   moves: a `once` listener (which stays per-row) fires once for the lifetime of
   the row rather than once per update, and an in-flight invocation signal
   aborts only when that listener fires again, the row is removed/evicted, or
   the host disconnects.
6. **Parent-cached child props on list rows:** Row patchers compare each
   evaluated child prop against the value the parent last passed, not against
   the child's live DOM attributes. If external code mutates an attribute on a
   row's child component directly, that override persists until the parent's
   evaluated value changes (or the row key changes).
7. **`moveBefore()` eligibility for function handlers:** Components without
   effects, lifecycle callbacks, `host()`, `formControl()`, row refs, virtual
   lists, or handlers that can observe an invocation `AbortSignal` install
   `connectedMoveCallback` so `moveBefore()` reorders keep the element alive
   without disconnect/connect churn. Non-arrow `function (e) {}` handlers that
   declare at most one non-rest parameter and do not reference `arguments` or
   `eval` are statically proven not to read the second `signal` parameter and
   therefore still qualify for `moveBefore()` preservation. Handlers with rest
   parameters (`(...args) => {}` / `function (...args) {}`), handler references
   passed by identifier/member (`onClick={save}`), and handlers wrapped in
   `on(handler, options)` with an options argument disqualify `moveBefore()`
   preservation.

## Allowed Helpers

Runtime helpers may centralize behavior that is invariant across generated
components:

- lifecycle sequencing and per-instance kernel storage;
- dirty tracking, flush scheduling, computed-cache invalidation, and effect
  cleanup;
- creation of single native elements for a component's own `mount()`;
- prop reflection and observed-attribute conversion driven by compiler-emitted
  tables;
- the native members of form-associated elements, added to the component's own
  class;
- native event, listener, host-scope, style-sheet, and keyed-record mechanics;
- Custom Element registration diagnostics.

## Disallowed Helpers

The kernel must not become a general framework. Do not add:

- virtual DOM or a declarative renderer;
- hooks, signals, or an author-facing reactive programming model;
- an `HTMLElement` base class or inheritance surface for consumers.
  `elementBase()` returns the native `HTMLElement`, or an empty class where
  there is no DOM;
- component discovery, module loading, routing, form handling beyond
  `ElementInternals`, actions, data loading, or server behavior;
- framework compatibility layers or adapters.

## Review Checklist

Before adding a runtime helper:

1. Establish that the behavior is invariant mechanics, while generated code
   continues to express the component-specific semantics.
2. Export it as a small named helper so generated imports remain individually
   tree-shakeable.
3. Add focused runtime tests, plus compiler-output tests for every new emitted
   import or metadata table.
4. Keep `./internal` compiler-facing and preserve the documented public root
   API.
5. Confirm that the generated module still defines a standalone native Custom
   Element without a Naos base class or virtual DOM.
