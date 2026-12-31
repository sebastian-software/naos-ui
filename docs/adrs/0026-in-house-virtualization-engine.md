# ADR 0026: In-House List Virtualization Engine And Size Budget

Status: Accepted

Weight: P1

## Context

Long lists, selects, autosuggest menus, and data tables currently mount every
item in the DOM because `<For>` reconciles the entire `each` array on every
update. At 10k+ items, DOM creation time, memory footprint, and update latency
scale linearly with dataset size instead of viewport size.

No web-platform primitive replaces DOM windowing (`<virtual-scroller>` was
archived in 2021; `content-visibility: auto` skips offscreen layout/paint but
still creates and retains every DOM node). RFC 0011 proposes built-in list
virtualization via a compiler opt-in (`<For each virtual={...}>`) backed by a
framework-free foundation package, `@naos-ui/virtual`.

Before building that package, Naos had to decide whether to wrap an existing
virtualizer dependency or implement an in-house engine with strict bundle-size
limits.

## Decision

We will build and maintain the windowing engine in-house in a new zero-dependency
foundation package, `@naos-ui/virtual`, positioned alongside `@naos-ui/motion` in
`scripts/dependency-layers.mjs`.

1. **Algorithm lineage:** Port proven headless algorithms inspired by `virtua`
   (MIT): arithmetic fixed layout, Fenwick-tree prefix sums with median
   estimation for measured layout (phase 2), direction-aware overscan, and
   jump-based scroll correction. Credit `virtua` in source headers and `NOTICE`
   where algorithms are adapted.
2. **Tree-shakeable named exports:** Layouts (`fixedLayout`, later
   `measuredLayout`) and drivers (`containerDriver`, later `windowDriver`) are
   independent named exports with `sideEffects: false`. Components using a
   fixed-size virtual list never bundle measured-size machinery; components
   without `virtual` import nothing from `@naos-ui/virtual`.
3. **Enforced size budgets:**
   - Fixed-size list path (`fixedLayout` + `containerDriver` + segment math):
     **≤ 3.6 kB min+gzip**, enforced by an automated CI size check.
   - Measured-size list path: **≤ 5.1 kB min+gzip**, enforced by the same check.
   - The limits were 3 kB and 4.5 kB until lists started to keep the reader's
     place when rows change above it.
4. **Explicit static authoring over implicit magic:**
   - Authors own scroller layout and `overflow` in CSS; the driver only sets
     `overflow-anchor: none`.
   - The compiler does not infer `size` from CSS rules.
   - Table/grid `aria-rowindex` counts static header rows in the same template
     and uses explicit `headerRows` when headers live outside the template.
   - Focus persistence uses `container.getRootNode().activeElement` (key-based,
     open and closed shadow root safe) plus lazy `focusout` cleanup for
     out-of-window pinned rows, without trapping Tab navigation.
5. **Minimal kernel growth:** `@naos-ui/runtime` gains only invariant mechanics
   (`markStructuralDirty` and spacer-safe keyed reconciliation); all windowing
   math and scroll observation stay in `@naos-ui/virtual`.

## Alternatives

- **Depend on `@tanstack/virtual-core`:** Mature and widely used, but bundles to
  ~10.8 kB min+gzip as a monolithic class that barely tree-shakes (~3.5× our
  fixed-size budget), and its coarse `onChange` callback model does not align
  cleanly with Naos's structural dirty-source invalidation. Kept as a benchmark
  reference implementation.
- **Depend on `virtua/unstable_core`:** Right algorithmic footprint (~3.0 kB
  min+gzip), but the core export is explicitly unstable, undocumented, and 0.x,
  making it unsuitable beneath compiler-generated Custom Element output.
- **Depend on `@lit-labs/virtualizer`:** Coupled to Lit's `render`/`repeat`
  model, dormant since February 2025, and uses anchor-relative approximations
  that drift far from the anchor.
- **Rely solely on `content-visibility: auto`:** Zero JS and preserves native
  find-in-page, but does not reduce DOM node count, memory, or JS reconciliation
  cost beyond ~5–10k simple rows. Reserved as a potential future hybrid mode.

## Consequences

- `@naos-ui/virtual` enters the coordinated public release inventory
  (`scripts/release-set.mjs`, `release-please-config.json`,
  `docs/npm-publishing.md`) as a foundation package.
- Naos owns correctness across Chromium, Firefox, and WebKit, which requires
  real-browser Playwright tests alongside pure mathematical unit/property tests.
- CI enforces the min+gzip ceilings on every change so accidental bloat is
  caught immediately.

## Addendum (December 2026): No `/internal` Entry

Unlike `@naos-ui/runtime`, `@naos-ui/virtual` gets no `/internal` entry:
generated code only imports functions that hand-written lists need too. What only
the drivers and layouts share isn't exported at all.

## Addendum (2026-12-31): No Hybrid Mode

The hybrid mode with `content-visibility: auto`, which the alternatives above
kept in reserve, won't be built. Part 4 of
[RFC 0013](../rfcs/0013-grids-sparse-paging-scaled-scrolling-and-modes.md) has
the reasons.

## Related Milestones

- Tracking Issue #255 (Built-in list virtualization)
- RFC 0011 (`docs/rfcs/0011-list-virtualization.md`)
