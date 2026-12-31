# RFC 0012: Data-Backed Collections and Async Paging (RFC 0011 Phase 3)

Status: Implemented (#261, #262, #263) and released in 1.2.0. The data-backed
`<naos-listbox>`, `<naos-select>` and `<naos-combobox>` elements were removed
again in 2.0.0 (#589). `onRangeChange` and the `@naos-ui/data` resources stay.

As shipped, three parts of this text differ from the code:

* `paginatedResource()` (and `pagedWindowResource()` from RFC 0013) keep their
  own state. They are not built on `NaosResourceCache` and take no `cache`
  option, so their keys don't dedupe, hydrate, or share pages.
* There is no `shiftNext()`. `<For virtual>` compares the old and new items and
  keeps the reader's place on its own when rows are added or removed above it.
* There is no host handle at `Symbol.for("naos.virtual")`. `onRangeChange`
  reports the window, and `virtual={{ ref: list }}` gives components
  `list.scrollToIndex()`.

Date: 2026-12-05
Tracking Issue: #255
Predecessor: [RFC 0011: List Virtualization](0011-list-virtualization.md)

## Summary

RFC 0011 delivered Layers 1 and 2 of built-in list virtualization (`@naos-ui/virtual` and `<For virtual>`). This RFC specifies **Layer 3** and the **async paging** seam needed for real-world datasets:

1. **Visible-range notification on `<For virtual>` / `@naos-ui/virtual`.** A tiny, fetch-free hook (`onRangeChange`) reporting `{ start, end, count }` whenever the mounted window shifts, so application code and primitives know when to load the next or previous page.
2. **Explicit async paging helpers in `@naos-ui/data`.** Keep HTTP, cursors, caching, deduplication, retry, and `AbortSignal` inside `@naos-ui/data`—never inside `@naos-ui/virtual` or the compiler. Introduce `paginatedResource()` for cursor/infinite feeds (append and prepend with `shiftNext()`) and define the shape of `pagedWindowResource()` for sparse offset random-access tables in Phase 4.
3. **Data-backed virtualized collections in `@naos-ui/primitives`.** Extend `naos-combobox`, `naos-select`, and `naos-listbox` with an opt-in `items` data path backed by `@ui-sdk/core`'s `createListbox` data mode and `<For virtual>`, while preserving 100% of the existing Light DOM `<naos-*-item>` slot contract.

## Motivation

### Why primitives cannot virtualize today

In `packages/primitives/src/internal/ui-sdk/options.ts`, `naos-combobox`, `naos-select`, and `naos-listbox` share `bindOptions()`. Today `bindOptions()` discovers options exclusively from Light DOM children:

- `element.querySelectorAll("naos-${kind}-item[value]")` plus a subtree `MutationObserver`;
- every option must exist in the DOM to participate in keyboard navigation, typeahead, filtering, and selected-label resolution;
- `ariaActiveDescendantElement` has to bridge Shadow DOM (`<input>` / `<button>`) to Light DOM (`<naos-*-item>`).

At 1,000–50,000 options (country/city selectors, user mentions, product catalogs, server-searched comboboxes), mounting every `<naos-*-item>` defeats virtualization before `<For virtual>` can even help.

### Why real virtual lists need an async paging story

In production applications, large lists rarely arrive as a preloaded 100k array in memory. They arrive in **pages** across two fundamentally different access patterns:

| Pattern | Examples | Known total? | Access pattern |
| --- | --- | --- | --- |
| **Cursor / Infinite Scroll** | Combobox search results, activity feeds, chat history (prepend) | Usually no (`hasMore`, `nextCursor`, `prevCursor`) | Sequential append or prepend near window edges |
| **Sparse Offset Random Access** | Server-backed data tables (`totalCount = 50,000`, `pageSize = 100`) | Yes (`totalCount`) | Arbitrary scrollbar jumps to page `k`; skipped in-flight pages must abort |

Trying to hide both models inside `@naos-ui/virtual` would violate Naos's dependency boundaries (`docs/data.md`, `scripts/dependency-layers.mjs`), bloat the `<= 3.00 kB` / `<= 4.50 kB` virtual engine budget, and introduce implicit fetch magic. Keeping range visibility in `@naos-ui/virtual` and async page management in `@naos-ui/data` keeps both layers small, explicit, and composable.

## Audit: Can `@ui-sdk/core` Navigate by Index?

Issue #255 explicitly asked whether `@ui-sdk/core` (`0.1.0-beta.14`, already a dependency of `@naos-ui/primitives`) can navigate virtualized collections without mounting every option.

**Verified answer: Yes—with three specific caveats.**

Inspecting `@ui-sdk/core/dist/foundation/lists/listbox-behavior.d.ts` and `listbox-engine.js` confirms that `createListbox` already ships a `@stable` data-backed mode designed for virtualizers:

- **`items?: () => ListData<T>`**: When supplied, navigation, `query` filtering, ranking, typeahead, and label resolution read from the data array instead of the DOM registry. `listingInputs()` explicitly avoids re-listing when virtualized rows mount or unmount.
- **`onHighlight?: (key: string | null, details: { index: number; event?: Event }) => void`**: Reports the exact filtered index of the newly highlighted option specifically *"for a virtualizer to scroll to"*—mapping 1:1 to `virtualHandle.scrollToIndex(index, { align: "nearest" })`.
- **`onEnd?: () => void`**: Fires when keyboard navigation reaches the last enabled option—mapping directly to `naos-load-more`.
- **`focus: "virtual"` + `activeId(state)`**: Produces deterministic option IDs (`optionId(id, key)`) independent of whether the option node is currently mounted.

### Three caveats discovered in `@ui-sdk/core@0.1.0-beta.14`

1. **Selected label memory:** `createListboxEngine` tracks `known` labels via `remember()`, but `createListbox` does **not** re-export `remember()`. When a user selects an option on page 1, types a new search query, or scrolls the selected option out of the active async result set, `naos-select` and `naos-combobox` still need its display label. `bindOptions` must maintain a small `Map<string, string>` (or accept `selectedLabel?: string`) for remembered labels.
2. **`stepKey()` is `O(n)` per keystroke:** `listbox-engine.js` filters disabled entries and calls `findIndex` on every arrow press. That takes ~0.2 ms at 10k items (imperceptible) and ~3–10 ms at 100k items. For server-paged collections and typical client collections (<= 50k), this is well within frame budget; if a primitive benchmark later hits > 50k client items with rapid key-repeat, Naos can optimize with a small index-step fast path without changing the public API.
3. **`createAsyncOptions` in `@ui-sdk/core` is too narrow for Naos's general paging layer:** Inspecting `@ui-sdk/core/dist/foundation/lists/async-options.js` shows a 125-line utility supporting only numeric pages (`page: 0, 1, 2...`), with no cursor tokens, no bidirectional prepend (`prevCursor` / `shiftNext()`), no shared `NaosResourceCache`, no retry, no SSR dehydration, and no sparse random-access windowing. It should **not** be exposed as Naos's data-loading abstraction—`@naos-ui/data` owns async loading across Naos (`docs/data.md`).

## Design

### Layer Boundaries

Per `scripts/dependency-layers.mjs`:

- **Foundation:** `@naos-ui/core`, `@naos-ui/runtime`, `@naos-ui/virtual`, `@naos-ui/data` (no dependency between `@naos-ui/virtual` and `@naos-ui/data`).
- **Outward:** `@naos-ui/primitives` may depend on `@naos-ui/virtual` (foundation) and `@ui-sdk/core`, and remains **independent of `@naos-ui/data`** so applications using plain `fetch`, Convex, or other data layers pay zero `@naos-ui/data` bytes.

---

### Part 1: Visible-Range Notification (`@naos-ui/virtual` + Compiler)

Today `<For virtual>` updates the DOM window internally without exposing `[start, end)` to component code.

#### Compiler & Type Addition (`@naos-ui/core` + `crates/naos-core`)

Extend `VirtualOptions` in `packages/core/src/index.ts`:

```ts
export type VirtualRange = {
  readonly start: number
  readonly end: number
  readonly count: number
}

export type VirtualOptions = {
  size?: number
  estimate?: number
  overscan?: number
  scroller?: "parent" | "self" | "window"
  anchor?: "start" | "end"
  headerRows?: number
  onRangeChange?: (range: VirtualRange) => void
}
```

- `onRangeChange` is invoked **only** when `(start, end, count)` actually changes—never on sub-row scroll pixels—and runs after the window reconciles.
- The host handle at `Symbol.for("naos.virtual")` also exposes a synchronous `range(): VirtualRange` getter so imperative callers (and primitives) can inspect the current window without subscribing. This handle is an internal compiler detail, not public API: the [generated output contract](../generated-output-contract.md#internal-details) excludes it from semver, so application docs must not direct app code to it.
- **Size impact:** ~60–90 bytes min+gzip in generated/driver wiring; zero fetch code in `@naos-ui/virtual`, preserving the `<= 3.00 kB` fixed and `<= 4.50 kB` measured budgets.

#### Usage Example (App Code)

```tsx
<ul role="list">
  <For
    each={feed.items()}
    virtual={{
      estimate: 72,
      scroller: "self",
      onRangeChange: ({ end, count }) => {
        if (feed.hasMore() && end >= count - 8) {
          void feed.loadMore()
        }
      },
    }}
  >
    {(item) => <li key={item.id}>{item.title}</li>}
  </For>
</ul>
```

Notice there is no hidden magic: the threshold (`count - 8`), prepend handling (`shiftNext()` + `loadPrevious()`), and error/loading UI are completely explicit.

---

### Part 2: Async Paging Helpers (`@naos-ui/data`)

#### 2A. `paginatedResource()` — Cursor / Infinite Scroll (Phase 3)

Built on `@naos-ui/data`'s existing key normalization, `NaosResourceCache`, `AbortSignal`, retry, and `bindResource()` contract (`docs/data.md`):

```ts
export type NaosPageResult<Item, Cursor = string> = {
  readonly items: readonly Item[]
  readonly nextCursor?: Cursor | null
  readonly prevCursor?: Cursor | null
  readonly totalCount?: number
}

export type NaosPageFetchContext<Cursor = string> = {
  readonly signal: AbortSignal
  readonly cursor: Cursor | undefined
  readonly direction: "initial" | "next" | "previous"
}

export type NaosPaginatedState<Item, Error = unknown> = {
  readonly status: "pending" | "success" | "error"
  readonly items: readonly Item[]
  readonly hasMore: boolean
  readonly hasPrevious: boolean
  readonly fetching: boolean
  readonly fetchingMore: boolean
  readonly fetchingPrevious: boolean
  readonly totalCount?: number
  readonly error?: Error
}

export type NaosPaginatedResource<Item, Error = unknown> = {
  readonly key: string | undefined
  snapshot(): NaosPaginatedState<Item, Error>
  subscribe(callback: () => void): () => void
  loadMore(): Promise<void>
  loadPrevious(): Promise<void>
  refetch(): Promise<void>
  dispose(): void
}

export function paginatedResource<
  Item,
  Key extends NaosResourceKey,
  Cursor = string,
>(
  key: Key,
  fetcher: (
    key: Exclude<Key, NaosDisabledResourceKey>,
    context: NaosPageFetchContext<Cursor>,
  ) => Promise<NaosPageResult<Item, Cursor>>,
  options?: {
    cache?: NaosResourceCache
    lazy?: boolean
    debounce?: number
    retry?: NaosResourceRetryOptions
    /** Optional key extractor to dedupe overlapping items across cursor boundaries. */
    dedupeBy?: (item: Item) => unknown
  },
): NaosPaginatedResource<Item, unknown>
```

Key guarantees:

- **Explicit concurrency rules:** Calling `loadMore()` while `fetchingMore` is `true` or `hasMore` is `false` is a safe no-op returning the in-flight/resolved promise. Calling `refetch()` or switching to a new `key` (e.g. a new combobox query) aborts all in-flight page requests via `AbortSignal` so stale responses can never overwrite newer results.
- **Disabled keys (`null | undefined | false`):** Mirrors `fetchResource()`—for example, `query.trim().length < 2 ? null : ["users", query]` disables fetching cleanly without special `minLength` flags.
- **Bidirectional support (`loadPrevious()`):** Prepends older pages to `items`. Paired with `virtual.shiftNext()` right before updating state, chat/timeline feeds preserve scroll position with zero jump.
- **Stable snapshot identity:** `snapshot().items` keeps referential identity when state hasn't changed, preserving Naos's `Object.is` signal bail-out.
- **Works with `bindResource()`:** Because `NaosPaginatedResource` implements `{ snapshot, subscribe, dispose }`, existing `effect(() => bindResource(resource, ...))` works with zero new runtime primitives.

#### 2B. `pagedWindowResource()` — Sparse Offset Random Access (Deferred to Phase 4)

For server-backed tables with a known `totalCount` (e.g., 50,000 rows, `pageSize: 100`) where users drag the scrollbar straight to row 34,000:

- Consumes `{ start, end }` from `<For virtual={{ onRangeChange }}>`.
- Computes visible page indices `[floor(start / pageSize), floor((end - 1) / pageSize)]` plus optional 1-page prefetch.
- Aborts in-flight page fetches that are no longer within the active window + prefetch band when the user flings rapidly.
- Caps retained pages (`maxCachedPages`, LRU eviction) so memory stays bounded.
- Exposes a sparse indexable view returning either `{ kind: "item", item }` or `{ kind: "placeholder", index }` with stable placeholder keys so `<For virtual>` renders skeletons without tearing down mounted rows.

Keeping `pagedWindowResource()` in Phase 4 alongside the Table/Grid primitive avoids premature API commitments before real grid benchmarks exist, while ensuring Part 1's `onRangeChange` already provides the exact input it needs.

---

### Part 3: Data-Backed Virtualized Primitives (`@naos-ui/primitives`)

#### Scope

Apply the data-backed path to all three collection primitives built on `bindOptions`:

- `naos-combobox` (`packages/primitives/src/combobox.wc.tsx`)
- `naos-select` (`packages/primitives/src/select.wc.tsx`)
- `naos-listbox` (`packages/primitives/src/listbox.wc.tsx`)

#### Public Contract (Additive, Zero Breaking Changes)

Existing Light DOM authoring (`<naos-combobox><naos-combobox-item value="..." label="..." /></naos-combobox>`) stays 100% intact.

New optional properties on `naos-combobox`, `naos-select`, and `naos-listbox`:

```ts
export type NaosCollectionItem = {
  readonly value: string
  readonly label: string
  readonly description?: string
  readonly disabled?: boolean
  readonly keywords?: readonly string[]
  readonly group?: string
}

export type NaosPrimitiveVirtualOptions = {
  size?: number
  estimate?: number
  overscan?: number
}

// Added to NaosComboboxProps / NaosSelectProps / NaosListboxProps:
type DataCollectionProps<T extends NaosCollectionItem = NaosCollectionItem> = {
  /** Data-backed options. When defined, renders inside Shadow DOM instead of scanning <slot name="item">. */
  items?: readonly T[]
  /** Enables <For virtual> for data-backed items. Defaults to { size: 36 } when `true`. */
  virtual?: boolean | NaosPrimitiveVirtualOptions
  /** Client filtering mode (combobox only). Pass `false` for server-side filtering. Defaults to "contains". */
  filter?: "contains" | "startsWith" | false | ((item: T, query: string) => boolean | number)
  /** Shows an accessible loading indicator / busy state on the listbox. */
  loading?: boolean
  /** Enables `naos-load-more` emission near the end of `items`. */
  hasMore?: boolean
  /** Fallback display label when the selected value is not present in the current `items` page. */
  selectedLabel?: string
  /**
   * Optional custom renderer for an option's inner content (`Node | string`, never `innerHTML`).
   * The primitive retains ownership of the `<div part="option" role="option">` wrapper, ARIA,
   * pointer/keyboard wiring, and keyed lifecycle. Highlight/selection state is styled through
   * `[part="option"][data-highlighted]` and `[part="option"][data-state="checked"]`, so arrow-key
   * navigation never re-invokes `renderItem`.
   */
  renderItem?: (item: T) => Node | string
}
```

New event:

- **`naos-load-more`** (`CustomEvent<{ loadedCount: number; query?: string }>`, `bubbles: true, composed: true`): Fired when `hasMore` is `true`, `loading` is `false`, and either:
  - `@ui-sdk/core`'s `createListbox` triggers `onEnd` during keyboard navigation, or
  - `<For virtual>`'s `onRangeChange` reports `end >= count - overscan`.

#### Internal Architecture

1. **Mode selection:** When `items !== undefined`, the primitive renders its options inside its own Shadow DOM `<div part="list" role="listbox">` using `<For each={visibleItems()} virtual={...}>` (or non-virtual `<For>` when `virtual` is falsy/omitted). When `items === undefined`, `<slot name="item" />` and the existing Light DOM `bindOptions()` path run unchanged.
2. **Keyboard & Active-Descendant:**
   - `@ui-sdk/core`'s `createListbox` runs with `items: () => currentItems`, `focus: "virtual"`, `query`, `filter`, `onHighlight`, and `onEnd`.
   - `onHighlight(key, { index })` calls `virtualHandle.scrollToIndex(index, { align: "nearest" })` so keyboard `ArrowDown`, `PageDown`, `Home`, `End`, and typeahead smoothly scroll unmounted options into view.
   - Because Shadow-rendered `<div part="option" role="option" id={optionId}>` elements live in the **same ShadowRoot** as `<input part="input">` / `<button part="trigger">` / `<div part="content" role="listbox">`, standard `aria-activedescendant={activeId}` works natively in **Chromium, Firefox, and WebKit**—avoiding cross-root ARIA quirks entirely.
   - When the active option is temporarily unmounted mid-scroll before the microtask mounts it, `scrollToIndex` synchronously updates the virtual window range and schedules the flush, after which `aria-activedescendant` points at the mounted option node.
3. **ARIA & Busy Semantics:**
   - `<For virtual>` automatically stamps `aria-setsize` and `aria-posinset` on every rendered `role="option"` row.
   - When `loading` is `true`, the listbox sets `aria-busy="true"` and renders a `<div part="status" role="status">` (or `<slot name="loading">`) footer outside the virtual `<For>` loop.
   - When `visibleItems().length === 0 && !loading`, `<slot name="empty">` renders an accessible empty state.
4. **Selected Label Persistence:**
   - A `Map<string, string>` inside the primitive caches `value -> label` whenever an item is chosen or seen in `items`.
   - Resolution order for the displayed label in `naos-select` / `naos-combobox`: current `items` match -> `selectedLabel` prop -> cached `Map` entry -> raw `value` (for `freeText` comboboxes).
5. **Styling Hooks (Shadow DOM Parts):**
   - `part="option"` with `data-state="checked" | "unchecked"`, `data-highlighted`, `data-disabled`
   - `part="option-label"` and optional `part="option-description"`
   - `part="status"` for loading / empty states

#### End-to-End Composition Example (Combobox + `@naos-ui/data`)

```tsx
const query = state("")
const results = computed(() =>
  paginatedResource(
    query().trim().length >= 2 ? ["countries", query().trim()] : null,
    async ([, q], { cursor, signal }) => {
      const res = await fetch(
        `/api/countries?q=${encodeURIComponent(q)}&cursor=${cursor ?? ""}`,
        { signal },
      )
      return res.json()
    },
    { debounce: 150 },
  ),
)

// Bound via effect(() => bindResource(results(), ...)) into state signals:
<naos-combobox
  label="Country"
  items={feedState().items}
  virtual={{ size: 36 }}
  filter={false}
  loading={feedState().fetching || feedState().fetchingMore}
  hasMore={feedState().hasMore}
  onNaosInput={(e) => query.set(e.detail.inputValue)}
  onNaosLoadMore={() => void results().loadMore()}
/>
```

## Alternatives Considered

- **Embed `fetch` / `loader` directly inside `@naos-ui/virtual`:** Rejected. Violates foundation layer boundaries (`@naos-ui/virtual` vs `@naos-ui/data`), busts the `<= 3.00 kB` fixed size gate, and forces one fetch paradigm on every user.
- **Re-export `@ui-sdk/core`'s `createAsyncOptions` as Naos's paging primitive:** Rejected. It lacks cursors, bidirectional prepends, shared caching, retry, and SSR hydration, and would split Naos's data story across two incompatible libraries.
- **Replace `@ui-sdk/core`'s `createListbox` with a custom Naos navigation engine:** Rejected for Phase 3. `@ui-sdk/core` already provides tested data-backed navigation, filtering, ranking, typeahead, `onHighlight(key, { index })`, and `onEnd`. Reusing it keeps primitive maintenance low and aligns with RFC 0010.
- **Virtualize Light DOM `<slot name="item">` children:** Impossible without forcing consumers to mount all Light DOM nodes first (defeating virtualization) or hijacking the host's Light DOM tree. Keeping Light DOM slots for small declarative lists and Shadow DOM `<For virtual>` for `items` gives both ergonomics without compromise.

## Resolved Decisions

All four design questions were resolved before starting Slice 3.1:

1. **Where `onRangeChange` lives — Option A (Accepted):** Declarative `virtual={{ size: 36, onRangeChange }}` compiler option plus a synchronous `range()` getter on `Symbol.for("naos.virtual")`. Keeps infinite-scroll wiring concise without requiring `effect()` + `Symbol.for` boilerplate on every paged list.
2. **Scope of `@naos-ui/data` paging helpers in Phase 3 — Option A (Accepted):** Ship `paginatedResource()` (cursor / bidirectional infinite scroll) in Phase 3 and defer `pagedWindowResource()` (sparse offset random-access) to Phase 4 alongside the Table/Grid primitive.
3. **Async integration surface on `naos-combobox` / `naos-select` / `naos-listbox` — Option A (Accepted):** Pure data/event contract (`items`, `loading`, `hasMore`, `filter={false}`, `naos-input`, `naos-load-more`) with zero coupling to `@naos-ui/data`, keeping primitives explicit, predictable, and compatible with any data source or push subscription.
4. **Custom option markup in data-backed primitives — Option B (Accepted, wrapper-owned):** Keep structured `NaosCollectionItem` (`label`, `description?`) as the zero-config default **and** support `renderItem?: (item: T) => Node | string` from day one for rich rows (avatars, badges, icons, `<mark>` search highlights). The primitive owns the `<div part="option" role="option">` wrapper, ARIA attributes, events, and keyed lifecycle; `renderItem` populates inner content only (no `innerHTML`) and does not re-run on highlight/selection changes.

## Implementation Plan (Phased)

1. **Slice 3.1 — Range hook & `paginatedResource()`:**
   - Add `onRangeChange` + `range()` to `@naos-ui/virtual`, `@naos-ui/core`, and `crates/naos-core` (keeping fixed `<= 3.00 kB`, measured `<= 4.50 kB`).
   - Implement `paginatedResource()` in `@naos-ui/data` with unit tests covering cursors, prepends, abort on query change, dedupe, retry, and `bindResource()`.
   - Add an interactive paged infinite-scroll demo + Playwright test.
2. **Slice 3.2 — Data-backed `naos-listbox` (pilot primitive):**
   - Wire `items`, `virtual`, `loading`, `hasMore`, `naos-load-more` using `@ui-sdk/core`'s `createListbox` data mode + `<For virtual>` inside Shadow DOM.
   - Verify keyboard navigation across 10k unmounted items, `aria-activedescendant`, `aria-setsize`/`aria-posinset`, multi-select, and form submission in Chromium, Firefox, and WebKit.
3. **Slice 3.3 — Data-backed `naos-select` and `naos-combobox`:**
   - Extend `naos-select` and `naos-combobox` with the same data-backed virtual path, remembered selected labels, client vs. `filter={false}` server filtering, and `naos-load-more`.
   - Add a live 10k-option virtual combobox + async paged search demo in `examples/counter` and `sites/playground`.
