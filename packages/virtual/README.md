# @naos-ui/virtual

Framework-free list virtualization engine for Naos components and standalone
Web Components.

Code generated for `<For virtual>` imports this package, so apps that use
virtual lists need it as a dependency:

```sh
pnpm add @naos-ui/virtual
```

- Pure headless layouts: `fixedLayout` for fixed row sizes and
  `measuredLayout` for variable heights (Fenwick-tree prefix sums and
  `ResizeObserver` correction)
- `syncItems` keeps the row at the top of the viewport in place when rows are
  added or removed above it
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
