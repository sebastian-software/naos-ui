# RFC 0011: List Virtualization

Status: Draft
Date: 2026-12-04

## Summary

Naos should virtualize long lists out of the box. The goal is that long
autosuggest results, selects, listboxes and data tables only keep the rows near
the viewport in the DOM, and authors do not have to reach for a third-party
library to get there.

The RFC proposes three layers:

1. **`@naos-ui/virtual`.** A new foundation package containing a small,
   framework-free windowing engine. It is written in-house and borrows its
   algorithms from virtua (MIT). It does not depend on TanStack Virtual or Lit.
2. **`<For each virtual={…}>`.** A compiler opt-in that windows the existing
   keyed list loop and writes the matching ARIA attributes. It follows the same
   pattern as `<For motion="flip">`, which imports from `@naos-ui/motion`.
3. **A data-backed collection path for primitives.** Combobox, select and
   listbox can then virtualize, because navigation, typeahead and
   active-descendant no longer depend on every option existing in the DOM.

This RFC decides layers 1 and 2 and sets the direction for layer 3. Layer 3
needs its own RFC once the engine has landed.

Background research, including the market survey, platform status, sources and
sizes, lives in
[`docs/research/virtualization-landscape.md`](../research/virtualization-landscape.md).

## Motivation

- **Today every row is in the DOM.**
  - `emit_list_control` (`crates/naos-core/src/codegen.rs:2334`) walks the
    whole `each` array on every list update.
  - It creates or patches a record for each item and reconciles all nodes.
  - At 10k+ rows, creation time, memory and update cost grow linearly with the
    data. They should grow with the viewport instead.
- **There is no platform answer.**
  - `<virtual-scroller>` / `std:virtual-scroller` was archived in 2021.
  - No active proposal for a native virtual list exists in WHATWG, CSSWG,
    Open UI or ARIA. w3c/aria#1963 and open-ui#534 both lack a champion.
  - `content-visibility: auto` skips rendering, but it does not reduce DOM size,
    memory use or JavaScript work.
- **Other frameworks leave a gap.**
  - Every mainstream answer is either a React/Vue/Solid adapter around a
    headless core, or a component library delegating to TanStack.
  - We found no engine that is both native to Custom Elements and driven by a
    compiler. Naos can occupy that slot with very little runtime.

## Decision: build our own engine

We evaluated three existing engines. None was adopted as a dependency.

| Option | Why not a dependency |
| --- | --- |
| `@tanstack/virtual-core` | About 10.8 kB min+gz as one class with a large option object, so it barely tree-shakes. Its `onChange → re-render` contract is coarser than the kernel's dirty-source model. |
| `virtua/unstable_core` | It has the best algorithms at about 3.0 kB gz for the list path. But the export is undocumented and 0.x, so it should not sit underneath generated output. |
| `@lit-labs/virtualizer` | It is tied to Lit's `render`/`repeat`. It has been effectively dormant since February 2025. Its anchor-relative offset math is approximate far away from the anchor. |

Instead, `@naos-ui/virtual` ports the *ideas* from virtua's core:

- a Fenwick-tree size cache;
- median size estimation;
- jump/anchor scroll correction;
- separate drivers for container and window scrolling.

The port credits virtua in the source and in `NOTICE`. TanStack Virtual's option
surface serves as the feature checklist, and its Playwright suite can serve as a
benchmark oracle.

**Budget:** ≤ 3 kB min+gz for the fixed-size list path, and ≤ 4.5 kB for the
measured path. The budget is enforced by a size check added with the package.

## Design

### Layer 1: `@naos-ui/virtual`

It is a foundation package. It sits next to `@naos-ui/motion` in
`scripts/dependency-layers.mjs`, has no dependencies and sets
`sideEffects: false`. Every piece is a named export, so a fixed-size list never
pulls in the measured layout.

```ts
// Layouts: pure math, no DOM.
fixedLayout(size: number, options?: { gap?: number; padding?: [number, number] }): Layout
measuredLayout(estimate: number, options?: { gap?: number; padding?: [number, number] }): Layout

// Drivers: bind a layout to a real scroller.
containerDriver(scroller: HTMLElement, options: DriverOptions): Driver
windowDriver(anchor: HTMLElement, options: DriverOptions): Driver
```

**`Layout`**

| Member | Purpose |
| --- | --- |
| `setLength(n, shift?)` | `shift` handles prepends, for chat and reverse lists. |
| `setSize(index, px)` | Records a measured size. Only `measuredLayout` stores sizes. |
| `offset(index)` | Start offset of an item. |
| `total()` | Total content size. |
| `findIndex(px)` | Item index at a given offset. |
| `range(start, end)` | Items covering an offset range. |

`fixedLayout` is pure arithmetic.

`measuredLayout`:

- stores sizes in a `Float64Array` with a `-1` "unmeasured" sentinel;
- keeps prefix sums in a 1-indexed Fenwick tree, so an update costs O(log n);
- finds an index by binary search over the prefix sums;
- once measured content exceeds the viewport, switches the default estimate to
  the median of the measured sizes and rebuilds the tree.

**`Driver`** owns scroll state and correction:

- **Range:** computed from `scrollTop`/`scrollLeft`, coalesced to one
  `requestAnimationFrame`. IntersectionObserver sentinels are not used, because
  fast flings jump past them.
- **Overscan:** depends on scroll direction. It adds about a third of a viewport
  ahead of the scroll direction and a small fixed buffer behind it.
- **ResizeObserver:** one observer per driver, watching the viewport and the
  mounted rows. Rows are watched only when the layout is measured. Reads are
  batched before writes.
- **Scroll correction:**
  - When a row above the anchor changes size, the delta is added to a `jump`
    and applied as a single scroll adjustment.
  - While iOS momentum scrolling or a programmatic smooth scroll is in
    progress, the jump is deferred until `scrollend`.
  - The driver sets `overflow-anchor: none` on the scroller so native anchoring
    in Chromium and Firefox does not fight the manual correction. Safari has no
    native anchoring at all.
- **Persisted indices:** a set of indices that always stay mounted regardless
  of the window. The focused row, the active descendant and sticky headers go
  here.
- **`scrollToIndex(i, { align: "start" | "center" | "end" | "nearest" })`:**
  estimates the position, scrolls, then re-measures and corrects.
- **Teardown:** all observers and listeners are tied to an `AbortSignal`. The
  compiler passes the kernel's `lifecycleSignal`
  (`packages/runtime/src/internal.ts:268`).

**Output.** The driver exposes `start`, `end` and `total` and calls one
`onRange()` callback when they change. It never renders anything. Rendering
stays in generated code.

### Layer 2: compiler opt-in

```tsx
<ul role="listbox" part="list">
  <For each={results()} virtual={{ size: 36 }}>
    {item => <li role="option">{item.label}</li>}
  </For>
</ul>

<tbody>
  <For each={rows()} virtual={{ estimate: 40, overscan: 6 }}>
    {row => <tr>…</tr>}
  </For>
</tbody>
```

**Authoring surface**

- `ForProps<T>` gains `virtual?: true | VirtualOptions`
  (`packages/core/src/index.ts:42`).
- `VirtualOptions` is
  `{ size?: number; estimate?: number; overscan?: number; scroller?: "self" | "parent" | "window" }`.
- `size` selects `fixedLayout`. `estimate` selects `measuredLayout`.
- The default `scroller` is `"parent"`: the list container's nearest scrolling
  ancestor.
- Plain `virtual` means `{ estimate: 32 }`.

**Lowering**

- `virtual` joins `each` and `motion` in the `<For>` attribute whitelist
  (`crates/naos-core/src/ast.rs:799`).
- `TemplateList` gains `virtual: Option<TemplateListVirtual>`
  (`crates/naos-core/src/model.rs:130`).
- Only literal option objects are accepted. Dynamic options are rejected with a
  diagnostic, so codegen can choose the layout statically.
- `virtual` together with `motion="flip"` is rejected in the first slice.
- `<Index>` and keyed `.map()` stay non-virtual for now.

**Codegen changes** in `emit_list_control`:

- The update loop currently runs over `[0, items.length)`. It instead iterates
  over `[start, end) ∪ persisted`. Records, row prototype cloning, keyed
  selectors, row refs, disposal and `reconcileKeyedNodes` are reused unchanged.
  Updates that only change the data become cheaper too, because they patch only
  the window.
- **Positioning:** rows stay in normal flow between two `aria-hidden` spacer
  elements whose block sizes are `offset(start)` and `total() - offset(end)`.
  This keeps DOM order equal to logical order, which assistive technology
  depends on, and it lets `<tbody>` rows remain real table rows. Absolute
  positioning with transforms is not used in the first slice.
- **Container:** the sole-child case writes rows straight into the parent
  element (`<tbody>`, `<ul>`). In that case the spacers are siblings of the
  rows. For a `<tbody>`, each spacer is a `<tr aria-hidden="true">` with a
  single cell.
- **Measurement:** with `size`, no ResizeObserver is emitted and no rows are
  measured. With `estimate`, each mounted row is registered with the driver
  through the row ref mechanism (`createRowRef`). The ref observes the row on
  mount and unobserves it on removal.
- **ARIA**, chosen from the static container:

  | Container | Generated attributes |
  | --- | --- |
  | `role="listbox"`, `"menu"`, `"tree"` or `"list"`, or `<ul>`/`<ol>` | `aria-setsize` and `aria-posinset` on each row |
  | `<tbody>`, `<table>`, `role="grid"`, `"table"` or `"treegrid"` | `aria-rowcount` on the closest table/grid ancestor the compiler can see; `aria-rowindex` on each row, counting header rows the compiler can see in the same template |

  When the container's role cannot be resolved statically, the compiler emits a
  diagnostic and writes no attributes.
- **Invalidation:**
  - The driver's `onRange` marks a dedicated list source dirty and schedules a
    normal flush.
  - The new source key looks like `#vlist:<node>`. Today `markDirty`
    (`internal.ts:471`) also clears the computed cache. A range change cannot
    affect any authored `computed`, so the RFC adds a
    `markStructuralDirty(kernel, source)` helper that skips that clear.
  - The list renderer's dependency set is extended with this source. Nothing
    else depends on it.
- **Imports:**
  - Generated modules import the driver and layout from `@naos-ui/virtual`
    only when a virtual list exists. This follows the
    `flipMovedElements` precedent (`codegen.rs:929`).
  - Apps that use no virtual lists pay nothing.
  - The `@naos-ui/runtime` kernel itself grows only by
    `markStructuralDirty`.

**Test and SSR behaviour**

- When the scroller reports zero size, because the DOM has no layout (jsdom or
  happy-dom), the driver renders the first `overscan * 2` items and logs nothing.
  A `data-naos-virtual="off"` attribute on the scroller renders everything,
  which gives tests an escape hatch.
- Lists are not prerendered into Declarative Shadow DOM today (`codegen.rs:4463`).
  That stays true. Hydration renders the first window.

**Focus and active-descendant safety**

- A row that contains `document.activeElement` (including within shadow roots
  rendered by the row) is added to the persisted indices before the window
  shifts. It stays mounted until focus leaves it.
- Primitives and authors can add their own persisted keys through a
  package-private `persist(key)` hook on the host. This hook is the basis for
  layer 3.

### Layer 3: primitives (direction only)

Today `bindOptions` (`packages/primitives/src/internal/ui-sdk/options.ts`)
discovers `naos-*-item` children with `querySelectorAll` and a MutationObserver.
It then delegates navigation, typeahead and `aria-activedescendant` to
`@ui-sdk/core` over DOM elements that are bound to it. That model cannot work
when most options are not in the DOM.

A follow-up RFC will add a **data-backed collection path**:

- `items` with `key`, `textValue` and `disabled`, rendered internally through a
  virtual `<For>`;
- navigation and typeahead over logical indices;
- the active option persisted and rendered *before* `aria-activedescendant`
  points at it;
- result counts announced through `ariaNotify()`, with a live-region fallback;
- loader nodes for async loading.

The child-element path stays for short, static lists.

The follow-up RFC must answer one open question: can `@ui-sdk/core` gain an
index-based navigation mode, or does Naos own navigation for virtual
collections?

## Accessibility Requirements

These are acceptance criteria for layer 2. Layer 3 inherits them.

- Every rendered row carries the logical size and position attributes listed
  above. Values have no gaps or duplicates, and they are recomputed when the
  list is filtered, sorted, or items are inserted or removed.
- Spacers are `aria-hidden` and never focusable.
- A focused row is never unmounted or reused for another key while it holds
  focus.
- Keyed reconciliation keeps a stable node per key. Content is never swapped in
  place under a reused key, which avoids the WebKit bug where the VoiceOver
  accessibility tree goes stale.
- `scrollToIndex` respects `prefers-reduced-motion` when `behavior: "smooth"`
  is requested.
- The documentation states the known limits: browser find-in-page and
  screen-reader browse mode only reach rendered rows. Two later modes address
  this. A "hybrid" mode keeps all rows in the DOM and applies
  `content-visibility: auto`. A "searchable" mode adds `hidden="until-found"`
  stubs that hydrate on `beforematch`.

## Benchmarks

The existing `table` benchmark checks every `tbody tr` against the full model
(`benchmarks/runner/page/harness.js`), so a virtual list cannot run under it.
This RFC adds a `virtual-list` benchmark with its own verifier:

| Area | Contents |
| --- | --- |
| Operations | create 10k / 100k / 1M rows, scroll by a page, fling to the end, jump to an index, filter to 10 %, update every 10th row |
| Verifier | The rendered rows match the model slice for the visible range. `aria-*` indices are correct. Spacer heights sum to `total()`. |
| Comparisons | Naos `<For virtual>`; Naos with all rows plus `content-visibility: auto`; TanStack Virtual (vanilla core) as the reference implementation |

The numbers from this benchmark decide whether to recommend a hybrid mode for
lists below a threshold, and where that threshold should sit.

## Alternatives Considered

- **Depend on TanStack virtual-core.** This is the safest dependency, but it
  costs about 3.5× the size budget, and its invalidation is coarser than the
  kernel model. It is kept as the benchmark reference.
- **A `<naos-virtualizer>` element wrapping arbitrary children,** in the style
  of React Aria's `<Virtualizer>`. This needs a renderer abstraction that the
  runtime boundary (`docs/runtime-boundary.md`) disallows. A thin element that
  only emits a range, for consumers outside Naos, can be added later on top of
  the same driver.
- **Only `content-visibility`.** It needs no JavaScript and keeps find-in-page
  and the accessibility tree intact. But it does not scale beyond roughly 10k
  simple rows, and it does nothing for memory or creation time. It is kept as
  the future hybrid mode.
- **DOM recycling with fixed node pools,** as in Vaadin and React Aria. Keyed
  create/destroy already fits the record model, and it avoids leaking per-row
  focus or input state between items. Recycling will be considered only if the
  benchmark shows create/destroy dominating scroll frames.
- **Canvas grids** such as Glide. These are out of scope for a primitives SDK.

## Phasing

1. **Engine and fixed size.**
   - `@naos-ui/virtual` with `fixedLayout`, `containerDriver`, persisted
     indices and `scrollToIndex`.
   - `<For virtual={{ size }}>` lowering with generated ARIA and
     `markStructuralDirty`.
   - The `virtual-list` benchmark and the size check.
2. **Measured sizes.**
   - `measuredLayout`, jump correction, iOS deferral, `windowDriver`.
   - Prepends via `shift`, and `anchor: "end"` for chat and streaming.
3. **Primitives.** The follow-up RFC for data-backed collections, followed by
   virtual combobox, select and listbox with async loaders.
4. **Grids and modes.**
   - A table/grid primitive with sticky headers, and column virtualization as an
     opt-in.
   - Scaled scrolling beyond about 15 M px.
   - Hybrid and searchable modes.

## Required Document Revisions

- `docs/runtime-boundary.md`: list `markStructuralDirty` under kernel
  mechanics. Note that windowing math lives in `@naos-ui/virtual`, not in the
  kernel.
- `docs/compiler-limitations.md`: document the semantics of `virtual` and the
  combinations it rejects.
- `docs/generated-output-contract.md`: make the spacer elements and the
  generated `aria-*` attributes public contract. Keep the driver internals
  non-semver.
- A new ADR records the decision to build the engine in-house and the size
  budget.

## Open Questions

1. Should `scroller: "self"` turn the list container itself into a scroller
   (setting `overflow: auto` and a required block size)? Or should authors
   always style the scroller themselves?
2. Should the compiler infer `size` from a static block-size in the row's
   stylesheet? That would make the fixed-size path automatic.
3. How should `aria-rowindex` offsets for header rows be expressed when the
   header lives in a different component from the body?
4. Can the focus-persistence check use `focusin`/`focusout` on the container
   alone, or does it need to handle focus that moves within shadow roots?

## Acceptance Criteria (phase 1)

- A `<For each virtual={{ size: 32 }}>` list over 100k items mounts fewer than
  100 row nodes. It scrolls through the whole list with correct content and
  correct `aria-setsize`/`aria-posinset`.
- Filtering, sorting and keyed selection (`isSelected`) work unchanged on the
  windowed list.
- Focus in a row survives scrolling that row out of the window.
- Components without `virtual` produce byte-identical output to before.
- `@naos-ui/virtual`'s fixed-size path is ≤ 3 kB min+gz, enforced in CI.
- Compiler-output tests and conformance fixtures cover accepted and rejected
  `virtual` usages. Runtime tests run in a real browser, because the engine needs
  layout.
