# Virtualization Landscape

Status: Research note
Date: 2026-12-04

This note backs [RFC 0011: List Virtualization](../rfcs/0011-list-virtualization.md).
It brings together four investigations:

- headless virtualization engines;
- web platform primitives;
- how component libraries and data grids virtualize;
- the current Naos codebase.

Claims marked **[unverified]** could not be checked against a primary source.
Sizes are min+gzip. They were measured with esbuild and `gzip -9` against the
current npm versions, with frameworks left out of the bundle.

## Summary

- **There is no standard solution.**
  - `<virtual-scroller>` (`std:virtual-scroller`, Chrome 2018–2019) was archived
    in 2021.
  - Browsers shipped primitives instead: `content-visibility`,
    `hidden="until-found"`, ResizeObserver, `scrollend` and `ariaNotify`.
  - No active proposal exists for a native virtual list. w3c/aria#1963 and
    open-ui#534 both have no champion.
- **The windowing engine stays in userland.**
  - **virtua** has the strongest design: a Fenwick tree over measured sizes,
    median estimation and jump-based anchoring, in about 3 kB.
  - **TanStack virtual-core** is the most mature, but costs about 10.8 kB and
    barely tree-shakes.
  - **@lit-labs/virtualizer** is native to Web Components, but has been dormant
    since February 2025.
- **The real benchmark sits one layer up, in React Aria.**
  - The collection (data), the renderer (virtualized or not) and the layout are
    separate.
  - Focused keys stay mounted.
  - Keyboard navigation computes over the layout instead of the DOM.
  - `aria-setsize` and `aria-posinset` are built in.
- **The market has a gap.** We found no engine that is native to Web Components
  and driven by a compiler or signals at the same time. Naos can occupy that
  slot.

## 1. What the platform provides

| Primitive | Status | Use for virtualization |
| --- | --- | --- |
| `content-visibility: auto` + `contain-intrinsic-size: auto <len>` | Baseline (Safari 18) | Skips style, layout and paint offscreen and remembers sizes. Content stays in the accessibility tree and in find-in-page. **It does not reduce DOM nodes, memory or JS work.** It complements virtualization; it does not replace it. |
| `hidden="until-found"` + `beforematch` | Baseline since Dec 2025 | The only standard hook that lets find-in-page and fragment navigation reach content that isn't rendered ("searchable stubs"). |
| ResizeObserver | Baseline | Measures rows with variable size. |
| IntersectionObserver | Baseline | Only for load-more sentinels. Compute the range from `scrollTop`, because flings skip past sentinels. |
| `scrollend` | Baseline since Dec 2025 (Safari 26.2) | Post-scroll work and an "is scrolling" state. |
| `overflow-anchor` | **Not in Safari** | Set `overflow-anchor: none` and correct scroll position manually. |
| `scrollbar-gutter: stable` | Widely available | Prevents width jumps when the scrollbar appears. |
| `ariaNotify()` | Baseline since Sep 2026 | Announces result counts and loading. |
| ARIA `setsize`/`posinset`, `rowcount`/`rowindex`/`colindex` | Standard | Logical size and position for virtual sets. |

**Correction (2026-12-31).** The first row is wrong about the accessibility tree.
In a prototype with 500 rows, only 42 had text in Chromium's accessibility tree
and only 16 in Firefox's, so screen readers can't read the skipped ones. It also
hardly helps where long lists are slowest: in a simple test, 5,000 rows took about
300 ms in WebKit, with and without it. The rule of thumb below no longer
recommends it. See Part 4 of
[RFC 0013](../rfcs/0013-grids-sparse-paging-scaled-scrolling-and-modes.md).

**Hard limits.**

- Maximum element height is about 33.5 M px in Chrome and Safari, and about
  17.9 M px in Firefox.
- At 32 px rows, Firefox therefore stops at about 560k rows.
- Beyond that, the options are scaled scrolling or paging. A safe cap across
  browsers is about 15 M px.

**Native `<select>` and `<datalist>` have no virtualization story.**

- Customizable select (`appearance: base-select`) renders every option as real
  DOM.
- `<datalist>` can't be styled and has no async loading.

**Rule of thumb (estimated, not measured):**

- Up to about 2,000 simple rows: all rows in the DOM are often enough. Until
  2026-12-31, this said 5–10k rows plus `content-visibility`.
- From about 100k rows: true windowing is required.
- At 1M rows: windowing plus a workaround for the maximum element height.

The `virtual-list` benchmark proposed in RFC 0011 should confirm these numbers.

## 2. Engines

| Engine | Sizes | Offset structure | Anchoring | min+gz | State |
| --- | --- | --- | --- | --- | --- |
| **virtua 0.56** | Fixed or measured, median estimate | **Fenwick tree**, O(log n) | `jump`/`pendingJump`, direction-aware, iOS deferral, `shift` for prepends | **~3.0 kB** (list), 7.9 kB (full) | Active, 0.x, `unstable_core` undocumented |
| **TanStack virtual-core 3.19** | Estimate + ResizeObserver, lanes | `Float64Array` prefix sums, rebuilt from the dirty index | Correction on forward scroll only, `anchorTo: 'end'` | ~10.8 kB | Very active, ~57M/week, Lit adapter |
| **@lit-labs/virtualizer 2.1** | Measured, average estimate | Anchor-relative (imprecise far from the anchor) | `_scrollError` | ~8.7 kB + Lit | **Dormant** since Feb 2025 |
| Angular CDK 22 | Fixed only when stable; autosize experimental | Arithmetic | – | – | Lesson: fixed by default, measured as an opt-in |
| @solid-primitives/virtual | Fixed, function or measured | Arithmetic | None | ~0.7 kB | **Closest model for a signal-native API** |
| Ember vertical-collection | Static or dynamic | Skip list | Occlusion padding | – | Alive |
| react-window 2.x | Fixed, function or dynamic | Cache | Basic | ~6.5 kB | **ARIA attributes built in** |
| react-virtuoso 4.x | Automatic | Range tree | Strong (chat is commercial) | ~20.8 kB | Active |
| Vaadin (iron-list lineage) | Running average | Pool + index offset above ~100k | Long list of workarounds | – | Web Components, **DOM recycling** |

**Convergence.** Modern engines have arrived at the same recipe:

- headless math;
- prefix sums over a size cache;
- ResizeObserver measurement;
- deferred scroll correction that depends on scroll direction;
- special handling for iOS momentum scrolling;
- anchoring to the end for chat and streaming;
- snapshot and restore.

## 3. The component layer

### React Aria, the main reference

1. **The collection is always complete as data.** Each node has `key`, `type`,
   `textValue`, `index` and `parentKey`. Typeahead, Home/End, select-all and set
   size all run on the collection, not the DOM.
2. **`<Virtualizer layout={ListLayout}>` only swaps the renderer through
   context.** The component API stays the same. ComboBox and Select virtualize
   because their popover contains a ListBox.
3. **Layout classes double as the keyboard delegate.** They expose
   `getVisibleLayoutInfos(rect)`, `getLayoutInfo(key)` and `getContentSize()`,
   so PageUp/PageDown and grid navigation never measure the DOM.
4. **Persisted keys.** The focused item and its ancestors, sticky headers and
   loaders always stay mounted.
5. **Recycling.** FIFO pools per view type. DOM reordering is deferred until
   scrolling ends.
6. **Overscan.** One third of the viewport, in the direction of travel.
7. **Loaders.** Loader nodes are part of the collection and are placed at their
   estimated offset.
8. **Selection** is `'all' | Set<Key>`.

### Other libraries

- **Base UI, Headless UI, Reka, Kobalte, Ark** all delegate to TanStack. Their
  shared lesson: virtualized components need **data, not children**. That means
  `textValue`/`textContent` for typeahead, and `disabled(option)` because
  options that aren't mounted can't report it.
- **Radix, Bits/Melt, Shoelace/Web Awesome, Material Web:** no built-in
  virtualization.
- **Ionic:** removed `ion-virtual-scroll`. It only ever worked in Angular.
- **UI5:** has an experimental table virtualizer with a mandatory `rowHeight`.

### Data grids

- **AG Grid, MUI X, Handsontable** virtualize the DOM by rows and by columns.
  - Column virtualization conflicts with variable row height, Tab order and
    screen-reader header association everywhere it exists.
  - So it is always opt-in.
- **Glide Data Grid** renders to canvas, plus a hidden ARIA table. It scales,
  but gives up component cells and find-in-page.
- **regular-table (FINOS)** uses an async slice model:
  `(x0, y0, x1, y1) → data`.
- **AG Grid's infinite row model** is the async reference:
  - `cacheBlockSize`
  - LRU purging
  - `lastRow = -1` for an unknown row count
  - placeholder rows

**Recycling or create/destroy?** No rigorous public benchmark exists.

- With fine-grained reactivity, rebinding a recycled row is cheap.
- Recycling risks carrying focus, input or animation state over to another item.
- Recommendation: start with keyed create/destroy, which fits the existing record
  model, and recycle only if measurements justify it.

## 4. The current Naos codebase

- **List rendering.**
  - `<For>`, `<Index>` and keyed `.map()` compile, in `emit_list_control`
    (`crates/naos-core/src/codegen.rs`), to a loop over the **whole** array.
  - The loop uses records, row prototype cloning, `reconcileKeyedNodes` (LIS
    plus `moveBefore`) and disposal.
- **No per-row reactive scopes.** Any change to a list dependency walks the
  whole array again.
- **Keyed selectors and row refs already fit virtualization.** They are indexed
  by data key and tolerate rows that come and go.
- **Reactivity.**
  - A per-instance dirty set of static source names, flushed in a microtask.
  - There is **no** scroll-, ResizeObserver- or rAF-driven invalidation yet.
  - `markDirty` also clears the computed cache.
- **Precedent.** `<For motion="flip">` makes the compiler import from
  `@naos-ui/motion` only when it is used, instead of growing the kernel.
- **Primitives.** Combobox, listbox, select and menu discover their items with
  `querySelectorAll` and a MutationObserver, and their navigation, typeahead and
  active descendant run through `@ui-sdk/core` on bound DOM elements. **This is
  the largest change.** Virtualization needs a data-backed collection model.
- **No table or grid primitive yet.** `<For>` inside `<tbody>` already renders
  straight into the container.
- **Benchmarks.** The `table` verifier checks every `tr` against the full model,
  so a separate `virtual-list` benchmark is needed.
- **SSR.** Lists are not prerendered, so there is no hydration contract to keep.

## 5. Accessibility checklist

- [ ] Listbox, tree and menu items carry `aria-setsize` (or `-1`) and
      `aria-posinset` on every rendered item.
- [ ] Grids and tables carry `aria-rowcount`/`aria-colcount` on the container
      and gap-free `aria-rowindex` (1-based, counting header rows) on every
      rendered row. Add `aria-colindex` when columns are virtualized.
- [ ] Header rows and header columns are always rendered.
- [ ] `aria-activedescendant` only ever points at a mounted option. Render the
      target first, then set the attribute.
- [ ] The focused or active item is never unmounted or recycled.
- [ ] Arrow keys, Home/End, Ctrl+Home/End, PageUp/PageDown and typeahead work on
      the whole dataset.
- [ ] Focus moves with `focus({ preventScroll: true })` and an explicit scroll.
      Focus never falls back to `<body>`.
- [ ] Item ids are stable. Content is never swapped in place under a reused id,
      which avoids a VoiceOver bug.
- [ ] Result counts and "loading more" are announced through `ariaNotify`, with a
      live-region fallback. The container has `aria-busy` while loading.
- [ ] The scroller uses `scrollbar-gutter: stable`. Programmatic smooth
      scrolling respects `prefers-reduced-motion`.
- [ ] Manual screen-reader matrix:
      - NVDA with Firefox and Chrome
      - JAWS with Chrome
      - VoiceOver with Safari on macOS and iOS
      - TalkBack

      How current screen readers handle virtualized content is barely
      documented.

## Sources

- WICG virtual-scroller (archived): https://github.com/WICG/virtual-scroller
- ARIA "Virtualize content": https://github.com/w3c/aria/issues/1963
- Open UI selectmenu virtualization: https://github.com/openui/open-ui/issues/534
- content-visibility Baseline: https://web.dev/blog/css-content-visibility-baseline
- Nolan Lawson on content-visibility: https://nolanlawson.com/2024/09/18/improving-rendering-performance-with-css-content-visibility/
- `beforematch`: https://developer.mozilla.org/docs/Web/API/Element/beforematch_event
- Maximum element heights: https://meyerweb.com/eric/thoughts/2025/08/07/infinite-pixels/
- APG grid and table properties: https://www.w3.org/WAI/ARIA/apg/practices/grid-and-table-properties/
- TanStack Virtual: https://tanstack.com/virtual/latest/docs/api/virtualizer, https://tanstack.com/blog/tanstack-virtual-perf-and-ios
- virtua: https://github.com/inokawa/virtua
- lit-virtualizer: https://github.com/lit/lit/tree/main/packages/labs/virtualizer
- react-window: https://github.com/bvaughn/react-window
- React Aria Virtualizer: https://react-aria.adobe.com/Virtualizer, https://github.com/adobe/react-spectrum/blob/main/packages/react-stately/src/virtualizer/Virtualizer.ts
- Vaadin Virtualizer: https://github.com/vaadin/web-components/tree/main/packages/component-base/src
- AG Grid DOM virtualisation: https://www.ag-grid.com/javascript-data-grid/dom-virtualisation/
- Glide Data Grid: https://github.com/glideapps/glide-data-grid
- regular-table: https://github.com/finos/regular-table
- NVIDIA Elements virtual list: https://nvidia.github.io/elements/docs/foundations/virtual-list/
- Chrome infinite scroller: https://developer.chrome.com/blog/infinite-scroller
