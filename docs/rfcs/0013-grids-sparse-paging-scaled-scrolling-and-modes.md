# RFC 0013: Grids, Sparse Paging, Scaled Scrolling, and Virtualization Modes (RFC 0011 Phase 4)

Status: Closed. Slice 4.1 (horizontal and scaled drivers, #266) and slice 4.2
(`pagedWindowResource()`, #268) were released in 1.2.0. Slice 4.3
(`<naos-data-grid>`) and slice 4.4 (`hybrid` and `searchable` modes) were dropped
on 2026-12-31 and won't be built. The notes at the start of Part 3 and Part 4
give the reasons. The `<naos-listbox>`, `<naos-select>` and `<naos-combobox>`
elements mentioned below were removed in 2.0.0 (#589).

As shipped, slice 4.1 differs from this text: `containerDriver()` has no `axis`
option and stays vertical. Horizontal lists use `scaledContainerDriver()` with
`axis: "horizontal"`. The separate `horizontalContainerDriver()` is gone, and
`resolveHorizontalScroller()` is no longer exported.

This text left horizontal lists to code that uses the driver by hand. Since then,
`<For virtual={{ size, axis: "horizontal" }}>` compiles to it. It accepts
`scroller: "parent"` and `"self"`, always scales, and rejects tables, grids and
`scroller: "window"`.
Date: 2026-12-05
Tracking Issue: #255
Predecessors: [RFC 0011: List Virtualization](0011-list-virtualization.md), [RFC 0012: Data-Backed Collections and Async Paging](0012-data-backed-collections-and-async-paging.md)

## Summary

RFC 0011 and RFC 0012 delivered Layers 1–3 of built-in list virtualization (`@naos-ui/virtual`, `<For virtual>`, `onRangeChange`, `paginatedResource()`, and data-backed `<naos-listbox>`, `<naos-select>`, `<naos-combobox>`). This RFC specifies **Phase 4**, completing #255 across four cohesive, independently shippable capabilities:

1. **Horizontal axis & tree-shakeable scaled scrolling (`@naos-ui/virtual`, `@naos-ui/core`, `crates/naos-core`)**:
   - Add an inline-axis driver, `horizontalContainerDriver()`, so the same engine powers horizontal carousels/strips and opt-in column virtualization. `containerDriver()` and `windowDriver()` stay vertical and take no `axis` option.
   - Add explicit, tree-shakeable scaled scrolling (`scaledContainerDriver()` / `virtual={{ size, scaled: true }}`) so lists exceeding browser scroll-height limits (> 10–15M px, e.g., 500k–10M rows) scroll smoothly without clamping while keeping the default fixed-size path strictly `<= 3.00 kB` min+gz.
2. **Sparse random-access paging (`pagedWindowResource()` in `@naos-ui/data`)**:
   - Deliver the sparse offset-paging resource deferred from RFC 0012 for known-`totalCount` server datasets (e.g., 50k–1M rows), with rapid-fling request abort, prefetch band, bounded LRU page cache, and a zero-allocation `rowAt(index)` view compatible with `bindResource()`.
3. **Virtualized Data Grid primitive (`<naos-data-grid>` in `@naos-ui/primitives`)**:
   - Introduce a WAI-ARIA `role="grid"` custom element with sticky headers, row virtualization, opt-in column virtualization, 2D roving keyboard navigation, sorting & selection events, wrapper-owned `renderCell`, and first-class sparse row callbacks (`rowCount` + `getRow`) with zero coupling to `@naos-ui/data`.
4. **Hybrid and searchable `<For virtual>` modes (`mode: "hybrid" | "searchable"`)**:
   - Add explicit `mode: "hybrid"` (`content-visibility: auto` + `contain-intrinsic-block-size`) for medium lists (~200–2,500 rows) that want full native find-in-page and screen-reader browse mode.
   - Add explicit `mode: "searchable"` (`hidden="until-found"` stubs + `beforematch` reveal) requiring an explicit `searchText: (item) => string` extractor so there is zero implicit text scraping.

## Motivation

### Why Phase 3 leaves four real-world gaps

1. **Browser scroll-height ceilings break 500k+ row lists:** Firefox clamps element/scroll heights near ~17.8M px and Chromium/Safari near ~33.5M px. A 500,000-row table with 36 px rows needs 18M px; a 1,000,000-row log viewer needs 36M px. Without coordinate scaling, the browser truncates the bottom of the list.
2. **Cursor pagination cannot jump to row 34,000:** `paginatedResource()` (RFC 0012) excels at sequential infinite scroll and chat prepends, but server-backed tables with a known `totalCount` let users drag the scrollbar straight to an arbitrary offset. That requires offset-window page management with abort-on-fling and LRU eviction.
3. **Enterprise apps need a virtualized 2D data grid:** `@ui-sdk/core` (`0.1.0-beta.14`, audited before this RFC) does not include a table or data-grid component. Without `<naos-data-grid>`, every team re-implements sticky headers, 2D `role="grid"` keyboard navigation, column virtualization, and sparse row skeletons by hand.
4. **Native `Ctrl+F` find-in-page matters for medium and searchable lists:** Standard DOM windowing (`mode: "window"`) cannot be searched by browser find-in-page for unmounted rows. Explicit `hybrid` and `searchable` opt-in modes let authors trade memory vs. searchability deliberately.

## Layer Boundaries

Phase 4 strictly preserves Naos's existing package boundaries (`scripts/dependency-layers.mjs`):

```
@naos-ui/virtual   (foundation) -> axis support, scaledContainerDriver, searchable stub helper
@naos-ui/data      (foundation) -> pagedWindowResource() (HTTP/offset/LRU/AbortSignal)
@naos-ui/core      (foundation) -> VirtualOptions extensions (scaled, mode, searchText)
crates/naos-core   (compiler)   -> lowers scaled, mode: "hybrid" | "searchable", validates diagnostics
@naos-ui/primitives (outward)   -> <naos-data-grid> (depends on @naos-ui/virtual, NEVER @naos-ui/data)
```

## Design

### Part 1: Axis Support & Tree-Shakeable Scaled Scrolling (`@naos-ui/virtual`)

#### 1A. Tree-Shakeable Horizontal Driver (`horizontalContainerDriver()`)

To keep the default vertical fixed-size bundle strictly `<= 3.00 kB` min+gz, horizontal scrolling is exported as a tree-shakeable pair alongside `containerDriver`:

- `horizontalContainerDriver(container, options)` — inline-axis container driver reading `clientWidth`, `scrollLeft`, `scrollWidth`, `overflowX`, and `getBoundingClientRect().left` (delegating to the shared axis-aware driver in `scaled-driver.ts`). In RTL scrollers, where `scrollLeft` runs from 0 to negative values, it negates `scrollLeft` and measures offsets from the right edge. With `measuredLayout`, it records column widths (`inlineSize`).
- `resolveHorizontalScroller(container, target)` and `syncHorizontalSpacer(container, existing, size)` — inline-axis scrollport resolution and `inlineSize` / `flexShrink: "0"` spacer helper.
- `scaledContainerDriver()` also accepts `axis?: "vertical" | "horizontal"`.

#### 1B. Tree-Shakeable Scaled Scrolling (`scaledContainerDriver()`)

Because `@naos-ui/virtual`'s fixed vertical path currently sits at **2.98 kB / 3.00 kB** min+gz, scaled scrolling is shipped as an explicit, tree-shakeable entry point (`scaledContainerDriver`) rather than unconditionally inflating `containerDriver`:

```ts
export type NaosVirtualScaledDriverOptions = NaosVirtualDriverOptions & {
  /** Maximum DOM scroll container size in pixels. Defaults to `10_000_000` (safe under Firefox's ~17.8M px cap). */
  maxScrollSize?: number
}

export function scaledContainerDriver(
  container: HTMLElement,
  options: NaosVirtualScaledDriverOptions,
): NaosVirtualDriver<HTMLElement>
```

Coordinate mapping invariants:
- Let `logicalTotal = layout.total()`, `domTotal = Math.min(logicalTotal, maxScrollSize)`.
- When `logicalTotal <= maxScrollSize`, the driver behaves identically to `containerDriver` (1:1 coordinates).
- When `logicalTotal > maxScrollSize`:
  - `maxDomScroll = Math.max(1, domTotal - viewportSize)`
  - `maxLogicalScroll = Math.max(1, logicalTotal - viewportSize)`
  - The ratio `logicalScroll = (domScroll / maxDomScroll) * maxLogicalScroll` anchors the logical position, but the driver keeps that position as state instead of recomputing it from every DOM scroll:
    - Scroll steps up to two viewports (arrow keys, wheel notches, Page Up/Down, touch) move the logical position 1:1, so keyboard and wheel users can read row by row.
    - Larger jumps (scrollbar drags) move by the distance the ratio maps them to, and reaching the DOM start or end snaps to the list start or end.
    - The first and last two viewports of the DOM range map 1:1, so the rows around the viewport always fit between the DOM edges and the viewport. The ratio applies in between.
    - A smooth `scrollToIndex` interpolates between its start and the exact target, frame by frame.
    - On `scrollend`, the DOM position moves back onto the ratio for the current logical position. Rows follow in the same frame, so nothing moves on screen, and 1:1 steps have room again in both directions.
    - A length change keeps the logical position, so appends and live feeds don't move the rows under the viewport.
    - Content outside the list (a page header or footer) scrolls 1:1. Measurement corrections and `scrollToIndex` with `align: "nearest"` count a reader there by their distance past the list edge, so a correction leaves them where they are instead of moving them to the edge.
  - `scrollToIndex(index, { align })` computes the logical target offset `L`, sets `domScroll = (L / maxLogicalScroll) * maxDomScroll` and keeps `L` itself as the logical position, so browser rounding of `scrollTop` can't move the target row.
  - Mounted rows render at **exact 1:1 pixel height** (never squished).
  - Leading spacer size is computed in DOM scroll space so mounted rows align with `domScroll`:
    `leading = clamp(domScroll - (logicalScroll - layout.offset(start)), 0, domTotal)`
  - Trailing spacer size fills the exact remainder:
    `trailing = Math.max(0, domTotal - leading - renderedSize)`
  - Result: `leading + renderedSize + trailing === domTotal` holds on every frame, keeping the native scrollbar proportional across 1M–10M+ rows.

Compiler integration (`<For virtual>`):

```tsx
<For each={millionRows()} virtual={{ size: 36, scaled: true }}>
  {(row) => <li key={row.id}>{row.label}</li>}
</For>
```

- `scaled?: boolean | { maxSize?: number }` on `VirtualOptions`.
- When `scaled` is omitted or `false`, `crates/naos-core` emits `containerDriver` (zero bytes added to the 3.00 kB fixed bundle).
- When `scaled` is `true` or `{ maxSize }`, `crates/naos-core` imports and emits `scaledContainerDriver`.

---

### Part 2: `pagedWindowResource()` (`@naos-ui/data`)

> **Changed on 2026-12-31.** The snapshot has one array of all rows, `rows`,
> instead of `rowAt()` and `slice()`. `<For virtual>` takes it as it is, and it
> stays the same array until a row or the count changes. Reloaded pages stay
> visible until the new ones arrive. See [Data resources](../data.md#sparse-windowed-paging).

Sparse offset-based random-access resource for datasets with a known `totalCount`:

```ts
export type NaosPagedWindowRow<Item> =
  | { readonly kind: "item"; readonly index: number; readonly item: Item }
  | { readonly kind: "placeholder"; readonly index: number }

export type NaosPagedWindowPageResult<Item> = {
  readonly items: readonly Item[]
  /** Optional updated total count returned by the server. */
  readonly totalCount?: number
}

export type NaosPagedWindowFetchContext = {
  readonly pageIndex: number
  readonly offset: number
  readonly limit: number
  readonly signal: AbortSignal
}

export type NaosPagedWindowFetcher<Item, Key extends NaosEnabledResourceKey> = (
  key: Key,
  context: NaosPagedWindowFetchContext,
) => Promise<NaosPagedWindowPageResult<Item>>

export type NaosPagedWindowResourceOptions = {
  readonly totalCount: number
  readonly pageSize?: number // default 100
  readonly prefetchPages?: number // default 1
  readonly maxCachedPages?: number // default 20 (LRU)
  readonly debounce?: number // default 0
  readonly retry?: NaosResourceRetryOptions
  readonly lazy?: boolean // default true
}

export type NaosPagedWindowState<Item, Error = unknown> = {
  readonly status: "pending" | "success" | "error"
  readonly totalCount: number
  readonly pageSize: number
  readonly range: { readonly start: number; readonly end: number }
  readonly fetchingPages: readonly number[]
  readonly loadedPageCount: number
  readonly error?: Error
  rowAt(index: number): NaosPagedWindowRow<Item>
  slice(start: number, end: number): readonly NaosPagedWindowRow<Item>[]
}

export type NaosPagedWindowResource<Item, Error = unknown> = {
  readonly key: string | undefined
  snapshot(): NaosPagedWindowState<Item, Error>
  subscribe(callback: () => void): () => void
  setRange(range: { start: number; end: number }): void
  invalidatePage(pageIndex: number): void
  refetch(): Promise<void>
  dispose(): void
}

export function pagedWindowResource<Item, Key extends NaosResourceKey>(
  key: Key,
  fetcher: NaosPagedWindowFetcher<Item, Exclude<Key, NaosDisabledResourceKey>>,
  options: NaosPagedWindowResourceOptions,
): NaosPagedWindowResource<Item, unknown>
```

Key guarantees:
- **Abort-on-fling:** Whenever `setRange({ start, end })` shifts the active window + `prefetchPages` band, any in-flight page fetch outside that band is immediately aborted via its `AbortController` so rapid scrollbar flings never saturate the network.
- **LRU page cache:** Retains at most `maxCachedPages` pages, touching pages on range access and never evicting pages inside the currently active range.
- **Zero-allocation sparse view:** `rowAt(index)` resolves in `O(1)` from `pageIndex = Math.floor(index / pageSize)` and `index % pageSize`, returning `{ kind: "item", index, item }` or `{ kind: "placeholder", index }` without ever allocating a `totalCount`-length array.
- **Works with `bindResource()`:** Implements `{ snapshot, subscribe, dispose }`, with an overload in `bindResource()` matching `paginatedResource()`.
- **Disabled keys (`null | undefined | false`):** Safely yields `totalCount: 0` and issues zero requests.

---

### Part 3: `<naos-data-grid>` Primitive (`@naos-ui/primitives/data-grid`)

> **Dropped on 2026-12-31.** Selection and form widgets moved to
> [htmlplus](https://github.com/sebastian-software/htmlplus) in 2.0.0 (#589), and
> a grid widget would belong there too. Naos shows how to build a table with
> `<For virtual>` instead: the
> [virtualization guide](../../sites/docs/app/routes/guide/virtualization.mdx#tables-and-grids)
> has the short version, and `examples/counter/src/virtual-table-demo.wc.tsx` a
> complete one with a sticky header, sorting, selection and the keyboard support
> described below. The rest of this part is the original plan.

#### Public Contract

Additive new primitive export `@naos-ui/primitives/data-grid` (registered as `<naos-data-grid>`):

```ts
export type NaosDataGridAlign = "start" | "center" | "end"

export type NaosDataGridSort = {
  readonly columnId: string
  readonly direction: "asc" | "desc"
}

export type NaosDataGridColumn<Row = Record<string, unknown>> = {
  readonly id: string
  readonly header: string
  readonly width?: number // px; defaults to 160
  readonly minWidth?: number
  readonly align?: NaosDataGridAlign
  readonly sortable?: boolean
  readonly field?: keyof Row | ((row: Row) => string | number | null | undefined)
  /**
   * Wrapper-owned cell content renderer (`Node | string`, never `innerHTML`).
   * The grid owns `<div part="cell" role="gridcell">`, ARIA, focus, and events.
   * Never re-invoked on focus or selection changes.
   */
  readonly renderCell?: (
    row: Row,
    column: NaosDataGridColumn<Row>,
    rowIndex: number,
  ) => Node | string
}

export type NaosDataGridProps<Row = Record<string, unknown>> = {
  columns?: readonly NaosDataGridColumn<Row>[]
  /** In-memory row array. Mutually exclusive with `rowCount` + `getRow`. */
  rows?: readonly Row[]
  /** Sparse total row count for server-paged datasets (e.g. `pagedWindowResource()`). */
  rowCount?: number
  /** Sparse row lookup; returning `undefined` renders a skeleton placeholder row (`data-placeholder`). */
  getRow?: (index: number) => Row | undefined
  getRowKey?: (row: Row, index: number) => string
  rowHeight?: number // default 36
  overscan?: number // default 6
  /** Enables scaled scrolling (> 10M px) via `scaledContainerDriver()`. */
  scaled?: boolean
  /** Opt-in horizontal column virtualization via `horizontalContainerDriver()`. */
  virtualColumns?: boolean | { overscan?: number }
  sort?: NaosDataGridSort | null
  selectionMode?: "none" | "single" | "multiple"
  selectedKeys?: readonly string[]
  loading?: boolean
  emptyText?: string
  label?: string
}
```

Events (`bubbles: true, composed: true`):
- **`naos-range-change`** (`{ start: number; end: number; count: number; colStart: number; colEnd: number }`)
- **`naos-sort-change`** (`{ columnId: string; direction: "asc" | "desc" | null }`)
- **`naos-selection-change`** (`{ selectedKeys: readonly string[] }`)
- **`naos-cell-activate`** (`{ rowIndex: number; colIndex: number; rowKey: string; columnId: string }`)

#### Architecture & Accessibility

1. **Sticky header + single scrollport:** One Shadow DOM scroll container (`part="viewport"`) houses a `position: sticky; top: 0` header row (`part="header" role="row" aria-rowindex="1"`) above the virtualized body (`part="body"`). Horizontal scrolling moves header and body columns in lockstep without scroll-sync lag.
2. **Row virtualization + opt-in column virtualization:**
   - Vertical axis uses `fixedLayout(rowHeight)` + `containerDriver` (or `scaledContainerDriver` when `scaled` is true).
   - When `virtualColumns` is enabled, horizontal axis uses a second layout (`measuredLayout` / column-width prefix sums or `fixedLayout`) + `horizontalContainerDriver(container, { scroller: viewport })`, inserting leading/trailing inline spacers inside both the sticky header and each mounted row so column alignment stays pixel-exact.
3. **WAI-ARIA APG Grid semantics & 2D keyboard navigation:**
   - `role="grid"`, `aria-label={label}`, `aria-rowcount={totalRows + 1}`, `aria-colcount={columns.length}`, `aria-busy={loading}`.
   - Header cells: `role="columnheader"`, `aria-colindex={colIndex + 1}`, `aria-sort="ascending" | "descending" | "none"` (when `sortable`).
   - Body rows: `role="row"`, `aria-rowindex={rowIndex + 2}`, `aria-selected` (when `selectionMode !== "none"`).
   - Body cells: `role="gridcell"`, `aria-colindex={colIndex + 1}`, roving `tabindex="0" | "-1"`.
   - Keyboard: `ArrowUp/Down/Left/Right`, `Home`/`End` (first/last column), `Ctrl/Meta+Home`/`End` (first/last cell in grid), `PageUp`/`PageDown`, `Space` (toggle row selection when enabled), `Enter` (emit `naos-cell-activate`). Moving focus to an unmounted row or column calls `scrollToIndex` first, mounts the target cell synchronously, and then transfers focus.
4. **Styling parts:** `part="viewport"`, `part="header"`, `part="header-cell"`, `part="sort-indicator"`, `part="body"`, `part="row"`, `part="cell"`, `part="placeholder"`, `part="status"`.

---

### Part 4: Hybrid and Searchable Modes (`<For virtual>`)

> **Dropped on 2026-12-31**, after a prototype of both modes in Chromium, Firefox
> and WebKit:
>
> - **Hybrid.** `content-visibility: auto` on each row hides text from screen
>   readers: of 500 rows, only 42 had text in Chromium's accessibility tree and
>   only 16 in Firefox's. It also hardly helps in WebKit, the slowest of the three.
>   In a simple test with two elements per row, 5,000 rows took about 300 ms there,
>   with and without it. 2,000 rows in a plain `<For>` took about 100 ms in WebKit
>   and 30 to 50 ms in the other two, so lists of that size don't need a mode. The
>   numbers depend on the work per row.
> - **Searchable, one stub per row.** 30,000 `until-found` stubs take 5 seconds
>   in WebKit.
> - **Searchable, one stub per block of rows.** It relies on browser behavior that
>   no specification covers.
>
> The [virtualization guide](../../sites/docs/app/routes/guide/virtualization.mdx#find-in-page)
> says what to do instead: leave `virtual` out for shorter lists, and add a search
> field to longer ones. The rest of this part is the original plan.

Extend `VirtualOptions` in `@naos-ui/core`:

```ts
export type VirtualMode = "window" | "hybrid" | "searchable"

export type VirtualOptions<T = unknown> = {
  size?: number
  estimate?: number
  overscan?: number
  scroller?: "self" | "parent" | "window"
  anchor?: "start" | "end"
  headerRows?: number
  scaled?: boolean | { maxSize?: number }
  mode?: VirtualMode // defaults to "window"
  /** Required when `mode: "searchable"`. Extracts plain searchable text per item for off-screen `hidden="until-found"` stubs. */
  searchText?: (item: T) => string
  onRangeChange?: (range: VirtualRange) => void
}
```

#### 4A. `mode: "hybrid"` (`content-visibility: auto`)

- Renders all keyed rows without spacers or a scroll driver.
- Stamps `content-visibility: auto; contain-intrinsic-block-size: auto <size|estimate>px` on each rendered row.
- Preserves native browser `Ctrl+F` find-in-page and screen-reader browse mode.
- Recommended for ~200–2,500 rows (per RFC 0011 benchmark data showing `content-visibility` degrades beyond ~3k–10k rows).
- Compiler rejects incompatible combinations (`scaled: true` or `anchor: "end"` with `mode: "hybrid"`).

#### 4B. `mode: "searchable"` (`hidden="until-found"`)

- Keeps full virtual DOM windowing (`containerDriver` + spacers) for visible rows.
- Requires an explicit `searchText: (item) => string` function; the compiler emits a structured error diagnostic if `mode: "searchable"` is set without `searchText` (no implicit `JSON.stringify` or hidden text scraping).
- Maintains a lightweight off-screen stub container (`<div data-naos-search-stubs>`) containing `<div hidden="until-found" data-naos-search-index={i}>{searchText(item)}</div>` elements for unmounted indices.
- Listens for the standard `beforematch` event on the container:
  1. Reads `data-naos-search-index` from the matched stub.
  2. Scrolls the virtual driver to that index (`scrollToIndex(index, { align: "center" })`) and synchronously flushes the real row into the DOM so the user lands directly on the mounted item.
- **Browser support note:** `hidden="until-found"` and `beforematch` work natively in Chromium and Firefox (139+); browsers without `beforematch` degrade gracefully to standard `"window"` virtualization with zero runtime errors.

## Resolved Decisions

All four Phase 4 architecture questions were resolved upfront:

1. **Scope & Phasing — Option A (Accepted):** Ship RFC 0013 followed by four clean vertical slices (4.1 Axis + Scaled Scrolling, 4.2 `pagedWindowResource()`, 4.3 `<naos-data-grid>`, 4.4 Hybrid & Searchable modes + Docs/Playground).
2. **Grid Element Name — Option A (Accepted):** `<naos-data-grid>` (`role="grid"`, 2D focus, sticky headers, sort/selection, opt-in column virtualization), clearly distinct from static HTML `<table>`.
3. **Scaled Scrolling & Fixed Size Budget — Option B (Accepted):** Explicit, tree-shakeable opt-in (`scaledContainerDriver()` / `virtual={{ size, scaled: true }}`) so standard lists pay zero extra bytes and the `<= 3.00 kB` min+gz fixed budget stays intact.
4. **Hybrid & Searchable Modes — Option A (Accepted):** Explicit `mode?: "window" | "hybrid" | "searchable"` on `<For virtual>`, with mandatory explicit `searchText: (item) => string` for `"searchable"` (zero implicit scraping) and documented graceful fallback.

## Implementation Plan (Phased)

1. **Slice 4.1 — Axis support & Scaled Scrolling (`@naos-ui/virtual`, `@naos-ui/core`, `crates/naos-core`):**
   - Add `horizontalContainerDriver()` and `syncHorizontalSpacer()` for the inline axis (`containerDriver` and `syncSpacer` stay vertical).
   - Implement tree-shakeable `scaledContainerDriver()` with unit + real-browser tests across 1,000,000 rows (> 36M px logical height).
   - Wire `scaled?: boolean | { maxSize?: number }` in `@naos-ui/core` and `crates/naos-core`.
   - Verify `pnpm check-virtual-size` stays `<= 3.00 kB` (fixed) and `<= 4.50 kB` (measured).
2. **Slice 4.2 — `pagedWindowResource()` (`@naos-ui/data`):**
   - Implement `pagedWindowResource()` with offset calculation, prefetch band, abort-on-fling, LRU cache eviction, `invalidatePage()`, `refetch()`, and `bindResource()` overload.
   - Add comprehensive Vitest unit tests (rapid scrollbar fling abort, LRU eviction, stale-response safety, disabled keys, `bindResource()`).
3. **Slice 4.3 — `<naos-data-grid>` (`@naos-ui/primitives`, demos, E2E):**
   - Implement `<naos-data-grid>` with sticky headers, fixed row virtualization, opt-in scaled scrolling, opt-in horizontal column virtualization, 2D keyboard navigation, sorting, selection, wrapper-owned `renderCell`, and sparse `rowCount` + `getRow` support.
   - Update `public-contract-baseline.json`, `sites/shared/component-examples.ts`, and `packages/primitives/package.json`.
   - Add live 50,000-row sparse server-paged `<naos-data-grid>` demo (combining `pagedWindowResource()` + `<naos-data-grid>`) and 3-browser Playwright E2E tests.
4. **Slice 4.4 — Hybrid & Searchable Modes + Docs & Playground:**
   - Implement `mode: "hybrid"` (`content-visibility: auto`) and `mode: "searchable"` (`hidden="until-found"` + `beforematch` + mandatory `searchText`) in `crates/naos-core`, `@naos-ui/core`, and `@naos-ui/virtual`.
   - Add conformance tests, unit/browser tests, Playground examples, and update `sites/docs/app/routes/guide/virtualization.mdx` & `reference/api.mdx`.
