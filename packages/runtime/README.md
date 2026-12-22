# `@naos-ui/runtime`

`@naos-ui/runtime` is the small shared execution layer imported by
compiler-generated Custom Element modules. It centralizes invariant lifecycle,
batching, prop/attribute, effect, and browser-platform mechanics so each
generated module can remain a thin native `HTMLElement` shell.

Application code normally does not import this package directly. The compiler
emits the helpers required by a component.

## Entry points

- `@naos-ui/runtime` is the public, small platform-helper entry point. It
  exports `createNaosEvent` and `scheduleNaosUpdate`, plus
  `configureTemplateHtmlPolicy` and `verifyTemplateHtml` for applications that
  enforce Trusted Types (see `@naos-ui/compiler`).
- `@naos-ui/runtime/internal` is the compiler-facing kernel contract. It
  exports individually tree-shakeable functions such as `createKernel`,
  `connect`, `listen`, `runEffect`, `reconcileKeyedNodes`, `clx`,
  `applyStyleValue`, `applySpreadAttributes`, and `lazySheet`. It is not an author-facing
  component API and carries no `HTMLElement` base class.

The kernel owns lifecycle ordering: disconnect aborts lifecycle and listener
scopes before it invokes effect cleanups. `listen()` returns a disposer for
compiler-managed keyed rows, while all in-flight handler scopes remain tied to
the kernel and are aborted on disconnect.

**Stability: preview.** The public `@naos-ui/runtime` entry follows semver
throughout 1.x. `@naos-ui/runtime/internal` is a compiler-facing contract and
carries no semver promise.

See the [generated output contract](https://github.com/sebastian-software/naos-ui/blob/main/docs/generated-output-contract.md), the [runtime boundary](https://github.com/sebastian-software/naos-ui/blob/main/docs/runtime-boundary.md), and [RFC 0009](https://github.com/sebastian-software/naos-ui/blob/main/docs/rfcs/0009-shared-runtime-kernel.md).
