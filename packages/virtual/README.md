# @naos-ui/virtual

Framework-free list virtualization engine for Naos components and standalone
Web Components.

Code generated for `<For virtual>` imports this package, so apps that use
virtual lists need it as a dependency:

```sh
pnpm add @naos-ui/virtual
```

- Pure headless layouts: `fixedLayout` for fixed row sizes and
  `measuredLayout` for variable heights (Fenwick-tree prefix sums,
  `ResizeObserver` correction, and prepend shifting)
- Scroll drivers: `containerDriver` (composed-tree scroller lookup),
  `windowDriver` (document scrolling), `horizontalContainerDriver`
  (horizontal lists), and `scaledContainerDriver` (coordinate scaling for
  lists taller than browser element-height limits)
- Direction-aware overscan, `scrollToIndex`, `anchor: "end"` for chat and
  streaming feeds, and `AbortSignal` teardown
- `data-naos-virtual="off"` on the list, its scroller, or an element between
  them renders every row
- Segmented spacer math that keeps persisted (focused or active) rows at their
  true scroll coordinates in normal flow
- Zero runtime dependencies and `sideEffects: false`

See the
[virtualization guide](https://naos-ui.dev/guide/virtualization/),
[RFC 0011](https://github.com/sebastian-software/naos-ui/blob/main/docs/rfcs/0011-list-virtualization.md),
[RFC 0013](https://github.com/sebastian-software/naos-ui/blob/main/docs/rfcs/0013-grids-sparse-paging-scaled-scrolling-and-modes.md),
and
[ADR 0026](https://github.com/sebastian-software/naos-ui/blob/main/docs/adrs/0026-in-house-virtualization-engine.md).

## Build a list by hand

Pick a layout and a driver, render what `driver.segments()` returns, and create
the spacers with `syncSpacer()` or `syncHorizontalSpacer()`. If rows can take
focus, `resolveFocusedChild()` finds the row to keep in the DOM, and
`watchPinnedFocusOut()` tells you when you can remove it.

Get layouts and drivers from the package's functions instead of writing your
own, because a minor release may add members to them. `resolveScroller()`,
`resolveHorizontalScroller()`, `computeVirtualSegments()` and the types
`NaosVirtualMeasureHooks` and `NaosVirtualRowMeasurer` are internal and go away
in 3.0. The
[API reference](https://github.com/sebastian-software/naos-ui/blob/main/docs/api-reference.md#naos-uivirtual)
lists every export.
