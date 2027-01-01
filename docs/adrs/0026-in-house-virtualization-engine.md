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
     **≤ 4.8 kB min+gzip**, enforced by an automated CI size check.
   - Measured-size list path: **≤ 6.4 kB min+gzip**, enforced by the same
     check.
   - The limits were 3 kB and 4.5 kB until lists started to keep the reader's
     place when rows change above it, and 3.6 kB and 5.1 kB until they learned to
     measure spacing (see the second addendum).
4. **Explicit static authoring over implicit magic:**
   - Authors own scroller layout and `overflow` in CSS; the driver only sets
     `overflow-anchor: none`.
   - The compiler does not infer `size` from CSS rules. The drivers do measure
     the spacing between rendered rows, see the second addendum.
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
- CI enforces both min+gzip ceilings on every change so accidental bloat is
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

## Addendum (2026-12-31): Drivers Measure The Spacing Between Rows

`size` is the height of one row, and authors give it in the template. The space
between rows comes from CSS: margins, `gap`, or the default `border-spacing` of
a table. The engine ignored it, so jumps landed beside their row and rows
shifted on screen while the reader scrolled.

The drivers now read where the rendered rows are and pass the distance between
them to the layout. This fits the rule that the compiler does not infer `size`
from CSS: nobody interprets CSS rules, the driver measures their result, as it
already did for the start of the list and for rows with an `estimate`. It reads
after the first render, on a resize, when a scroll ends, and after a scroll of
its own, but not on every `scroll` event. Chromium ends a scroll after each step
of a mouse wheel, so there the driver measures after each step.

What CSS puts next to a spacer can differ from what it puts between two rows:
margins collapse, `li + li` doesn't match, and a `gap` counts on both sides. If
the distance between rows is new, the driver puts two spacers between two of
them, reads where everything is, and removes the spacers again, all before the
browser paints. The rows keep their places in the DOM. Nothing has to be
remembered from earlier renders, so it works at any scroll position. A list
without spacing doesn't get this far.

A `gap` option was the alternative. It would repeat a number from the
stylesheet, and it could not follow a theme or a media query. The `gap` and
`padding` options of `fixedLayout()` and `measuredLayout()` are gone for the same
reason.

Together with keeping `anchor: "end"` lists at their end on a resize, this adds
about 0.7 kB. The budgets went from 3.6 kB to 4.35 kB and from 5.1 kB to
5.85 kB.

A jump also keeps the CSS `scroll-padding` of the scroll container free, as
`scrollIntoView()` does, so no row stops behind a sticky header. When other rows
change, the row that stays in place is the first one below the header. The driver
reads the padding when a jump runs and when the viewport changes size, but not
when measured rows resize the list, because that happens while the reader
scrolls. Padding that leaves no room for rows doesn't count: browsers disagree on
it, and the row has to be in the DOM after the jump. This adds about 0.2 kB, and
the budgets went to 4.5 kB and 6 kB.

A smooth jump ends early when the reader scrolls away from its target. One that
replaces another jump can also move away at first, because browsers keep the old
direction for a while. All drivers now tell the two apart by the same rule. It
only adds about 30 B, but the budgets had no room left, so they went to 4.6 kB
and 6.1 kB. Leave at least 20 B of them free: CI measures up to that much more
than some local Node.js builds, which bring another version of zlib.

Lists also work with CSS `zoom` on the scroll container or on anything around
it, such as the `<body>`. Client rects contain the `zoom`, but sizes and scroll
positions of elements don't, so these lists used to show the wrong rows or none
at all. The drivers now divide client rects by the `zoom`, and for lists on the
page also the position and size of the page. They read it when the viewport
changes size, before a jump and when a scroll ends, but never during a scroll.

The `zoom` is the product of the computed values of the list and everything
around it. `currentCSSZoom` would be shorter, but WebKit on Linux doesn't have it.
It also doesn't say whether client rects contain the `zoom`: before Chrome 128
and Safari 26.4 they didn't, and apps built for an older iOS still get the old
ones. So the drivers compare the client rect of the list with its `offsetWidth`.
One case stays wrong: lists on the page in Safari before 26.4, which mixes both
kinds of pixels in one client rect.

WebKit rounds positions twice with `zoom`, so smooth jumps and scaled lists allow
for a bit more there. The `scroll-padding` of the page always counts in pixels of
the list, so rows stay clear of a sticky header that has the same `zoom` as they
do. A `zoom` on the list itself, inside its scroll container, isn't covered: the
list and the container would then count in different pixels everywhere. All this
adds almost 0.2 kB, and the budgets went to 4.7 kB and 6.2 kB.

Two browser bugs could leave a smooth jump short of the end of a list, and the
drivers took both for a reader who scrolls away:

- On the way, newly measured rows can move the end up and down again. WebKit, and
  sometimes Firefox, then end the jump where the end was a few frames before. So a
  jump also counts when it ends exactly at one of the last five ends. Anywhere
  else, the reader stopped it: no browser ended a jump between two ends in
  thousands of runs.
- An instant scroll stops a smooth one. If that was about to arrive, Chromium can
  go back to its old target one frame later. This happens in plain HTML too, but
  only on a busy page. A chat that got a new message then hid part of it and
  stopped following its end. So when a driver stops a smooth jump, it remembers
  where that was going. If the list is at exactly that position shortly after,
  the driver scrolls again, but only once: the next time, it's the reader or
  another script.

This adds less than 0.1 kB, and 0.15 kB for lists with measured rows. The budgets
are now 4.8 kB and 6.4 kB.

## Related Milestones

- Tracking Issue #255 (Built-in list virtualization)
- RFC 0011 (`docs/rfcs/0011-list-virtualization.md`)
