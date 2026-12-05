# @naos-ui/virtual

Framework-free list virtualization engine for Naos components and standalone
Web Components.

- Pure headless layouts (`fixedLayout`, with `measuredLayout` planned in phase 2)
- Composed-tree scroll driver (`containerDriver`) with direction-aware overscan,
  `scrollToIndex`, and `AbortSignal` teardown
- Segmented spacer math that keeps persisted (focused or active) rows at their
  true scroll coordinates in normal flow
- Zero runtime dependencies and `sideEffects: false`

See [RFC 0011](../../docs/rfcs/0011-list-virtualization.md) and
[ADR 0026](../../docs/adrs/0026-in-house-virtualization-engine.md).
