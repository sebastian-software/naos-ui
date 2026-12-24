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
| Platform mechanics   | `emitter`, `hostApi`, `hostId`, `lifecycleSignal`, `listen`, `attrValue`, `attrKeyword`, `setAttr`, `diffAttr`, `setBoolean`, `setValue`, `showBranch`, `showSvgBranch`, `listItems`, `setChildAttr`, `setChildProp`, `clx`, `applyStyleValue`, `setStyleProp`, `applySpreadAttributes`, `lazySheet`, `reconcileKeyedNodes`, `inertDocument`, `registerKeyedBinding`, `unregisterKeyedBinding` | Wraps repeatable native browser behavior, including class resolution, dynamic style/spread cleanup, minimal-move keyed reordering, and the keyed-selector registry. Generated code supplies DOM targets, list row construction, and application callbacks. |

`@naos-ui/runtime` keeps the small public event and scheduling helpers at its
package root. The `./internal` entry point is a compiler/runtime contract and
is intentionally not an application authoring API.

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
