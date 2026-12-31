import type {
  NaosDisabledResourceKey,
  NaosEnabledResourceKey,
  NaosResourceKey,
  NaosResourceRetryOptions,
} from "./index.js"
import { normalizeResourceKey } from "./index.js"
import { notifyListeners } from "./notify.js"
import { runWithRetry } from "./retry.js"
import { replaceEqualDeep } from "./structural-sharing.js"

/** Half-open row range: `start` inclusive, `end` exclusive. */
export type NaosPagedWindowRange = {
  readonly start: number
  readonly end: number
}

/** A loaded row, or a placeholder for a row whose page isn't loaded yet. */
export type NaosPagedWindowRow<Item> =
  | { readonly kind: "item"; readonly index: number; readonly item: Item }
  | { readonly kind: "placeholder"; readonly index: number }

/** One page returned by a paged-window fetcher. */
export type NaosPagedWindowPageResult<Item> = {
  readonly items: readonly Item[]
  /** Optional updated total row count returned by the backend. */
  readonly totalCount?: number
}

/** Second argument of a paged-window fetcher. */
export type NaosPagedWindowFetchContext = {
  readonly pageIndex: number
  readonly offset: number
  readonly limit: number
  readonly signal: AbortSignal
}

/** Loads one offset page for a key. */
export type NaosPagedWindowFetcher<Item, Key extends NaosEnabledResourceKey> = (
  key: Key,
  context: NaosPagedWindowFetchContext,
) => NaosPagedWindowPageResult<Item> | Promise<NaosPagedWindowPageResult<Item>>

/** Options for {@link pagedWindowResource}. */
export type NaosPagedWindowResourceOptions = {
  /**
   * Known total item count on the server (non-negative integer). Pass `0` when
   * the count is unknown: the resource then fetches page 0 to discover it from
   * the page result's `totalCount`.
   */
  readonly totalCount: number
  /** Number of items per fetched page. Defaults to `100`. */
  readonly pageSize?: number
  /** Extra pages prefetched on each side of the active range. Defaults to `1`. */
  readonly prefetchPages?: number
  /**
   * Maximum number of pages retained in the LRU cache. Pages in the active
   * window and its prefetch band are never evicted. Defaults to `20`.
   */
  readonly maxCachedPages?: number
  /** Optional debounce delay (ms) before firing new page fetches after `setRange()`. Defaults to `0`. */
  readonly debounce?: number
  /** Retry failed page fetches with optional attempt count and backoff delay. */
  readonly retry?: NaosResourceRetryOptions
  /**
   * Lazy resources start fetching on first `subscribe()` (or explicit `refetch()`).
   * Pass `false` to fetch eagerly at creation. Defaults to `true`.
   */
  readonly lazy?: boolean
  /** Initial visible range before the first `setRange()` call. Defaults to the first page. */
  readonly initialRange?: NaosPagedWindowRange
}

/** Snapshot of a paged window. */
export type NaosPagedWindowState<Item, Error = unknown> = {
  readonly status: "pending" | "success" | "error"
  readonly totalCount: number
  readonly pageSize: number
  readonly range: NaosPagedWindowRange
  readonly fetchingPages: readonly number[]
  readonly loadedPageCount: number
  /** Pages whose last fetch failed and that have not loaded since. */
  readonly failedPages: readonly number[]
  /** The most recent error among `failedPages`. */
  readonly error?: Error
  /**
   * All `totalCount` rows, with placeholders for those that aren't loaded. Rows
   * are created when they are read, so `<For virtual>` can take it as it is. It
   * is the same array until a row or the count changes, and never changes itself.
   */
  readonly rows: readonly NaosPagedWindowRow<Item>[]
}

/** Handle returned by {@link pagedWindowResource}. */
export type NaosPagedWindowResource<Item, Error = unknown> = {
  readonly key: string | undefined
  snapshot(): NaosPagedWindowState<Item, Error>
  subscribe(callback: () => void): () => void
  setRange(range: NaosPagedWindowRange): void
  invalidatePage(pageIndex: number): void
  refetch(): Promise<void>
  dispose(): void
}

const DEFAULT_PAGE_SIZE = 100
const DEFAULT_PREFETCH_PAGES = 1
const DEFAULT_MAX_CACHED_PAGES = 20
// Count changes a page result may answer with an immediate re-sync before the
// next range, invalidatePage() or refetch().
const MAX_COUNT_RESYNCS = 8
// Placeholders to create before looking for ones that nothing refers to anymore.
const MIN_PLACEHOLDER_SWEEP = 1024
const EMPTY_PAGES: readonly number[] = Object.freeze([])
const EMPTY_RANGE: NaosPagedWindowRange = Object.freeze({ start: 0, end: 0 })

function clampRange(range: NaosPagedWindowRange, totalCount: number): NaosPagedWindowRange {
  if (totalCount <= 0) return EMPTY_RANGE
  const start = Math.max(0, Math.min(totalCount, Math.floor(range.start)))
  const end = Math.max(start, Math.min(totalCount, Math.ceil(range.end)))
  return { start, end }
}

function runWindowPageFetchWithRetry<Item, Key extends NaosEnabledResourceKey>(
  fetcher: NaosPagedWindowFetcher<Item, Key>,
  argument: Key,
  context: NaosPagedWindowFetchContext,
  retry: NaosResourceRetryOptions | undefined,
): Promise<NaosPagedWindowPageResult<Item>> {
  return runWithRetry(
    () => fetcher(argument, context),
    context.signal,
    retry,
    "The paged window fetch was aborted during a retry delay.",
  )
}

type Placeholder = Extract<NaosPagedWindowRow<never>, { kind: "placeholder" }>

/** Keeps each placeholder the same object for as long as something refers to it. */
class Placeholders {
  readonly #references = new Map<number, WeakRef<Placeholder>>()
  #sweepSize = MIN_PLACEHOLDER_SWEEP

  get(index: number): Placeholder {
    const references = this.#references
    const existing = references.get(index)?.deref()
    if (existing !== undefined) return existing
    if (references.size >= this.#sweepSize) {
      for (const [key, reference] of references) {
        if (reference.deref() === undefined) references.delete(key)
      }
      this.#sweepSize = Math.max(MIN_PLACEHOLDER_SWEEP, references.size * 2)
    }
    const row: Placeholder = { kind: "placeholder", index }
    references.set(index, new WeakRef(row))
    return row
  }
}

/**
 * An array of `count` rows that reads them from `pages` on demand. It lives
 * outside the resource, so an old array doesn't keep pages that load later.
 */
function createRows<Item>(
  count: number,
  pageSize: number,
  pages: ReadonlyMap<number, { readonly rows: readonly NaosPagedWindowRow<Item>[] }>,
  placeholders: Placeholders,
): readonly NaosPagedWindowRow<Item>[] {
  const rowAt = (index: number): NaosPagedWindowRow<Item> =>
    pages.get(Math.floor(index / pageSize))?.rows[index % pageSize] ?? placeholders.get(index)
  const indexOf = (property: string | symbol): number => {
    const index = typeof property === "string" ? Number(property) : -1
    return index >= 0 && index < count && String(Math.floor(index)) === property ? index : -1
  }
  return new Proxy<NaosPagedWindowRow<Item>[]>([], {
    get(target, property, receiver) {
      if (property === "length") return count
      const index = indexOf(property)
      return index < 0 ? Reflect.get(target, property, receiver) : rowAt(index)
    },
    has: (target, property) => indexOf(property) >= 0 || Reflect.has(target, property),
    ownKeys: () => [...Array.from({ length: count }, (_, index) => String(index)), "length"],
    getOwnPropertyDescriptor(target, property) {
      // The array under the proxy has a writable length, so this one must be
      // too. `set` refuses to write it all the same.
      if (property === "length") {
        return { value: count, writable: true, enumerable: false, configurable: false }
      }
      const index = indexOf(property)
      return index < 0
        ? Reflect.getOwnPropertyDescriptor(target, property)
        : { value: rowAt(index), writable: false, enumerable: true, configurable: true }
    },
    set: () => false,
    defineProperty: () => false,
    deleteProperty: () => false,
    preventExtensions: () => false,
    setPrototypeOf: () => false,
  })
}

function disabledPagedWindowResource<Item, Error = unknown>(
  pageSize: number,
): NaosPagedWindowResource<Item, Error> {
  const disabledState: NaosPagedWindowState<Item, Error> = Object.freeze({
    status: "pending",
    totalCount: 0,
    pageSize,
    range: EMPTY_RANGE,
    fetchingPages: EMPTY_PAGES,
    loadedPageCount: 0,
    failedPages: EMPTY_PAGES,
    rows: Object.freeze([]),
  })
  return {
    key: undefined,
    snapshot: () => disabledState,
    subscribe: () => () => {},
    setRange() {},
    invalidatePage() {},
    refetch: () => Promise.resolve(),
    dispose() {},
  }
}

/**
 * Creates a sparse offset-paged window resource for server-backed tables and
 * grids with a known `totalCount`. Consumes `{ start, end }` from
 * `<For virtual={{ onRangeChange }}>`, aborts skipped
 * in-flight page fetches during rapid scrollbar flings, and bounds memory with
 * an LRU page cache instead of a dense `totalCount`-length array.
 *
 * `snapshot().rows` is an array of all rows for `<For virtual>`, with
 * placeholders for those that aren't loaded. `refetch()` and
 * `invalidatePage()` keep showing the rows in view until the new ones arrive,
 * and rows whose data didn't change stay the same objects. The key only
 * identifies the resource; pages aren't shared through `NaosResourceCache`.
 *
 * @example
 * ```ts
 * const orders = pagedWindowResource(
 *   ["orders", sort],
 *   async ([, sort], { offset, limit, signal }) => {
 *     const response = await fetch(
 *       `/api/orders?sort=${sort}&offset=${offset}&limit=${limit}`,
 *       { signal },
 *     )
 *     return response.json() as Promise<NaosPagedWindowPageResult<Order>>
 *   },
 *   { totalCount: 50_000, pageSize: 100 },
 * )
 * effect(() => bindResource(orders, (state) => rows.set(state.rows)))
 * // Feed it the visible rows, for example from <For virtual={{ onRangeChange }}>:
 * orders.setRange({ start: 34_000, end: 34_040 })
 * ```
 */
export function pagedWindowResource<Item, Key extends NaosResourceKey>(
  key: Key,
  fetcher: NaosPagedWindowFetcher<
    Item,
    Exclude<Key, NaosDisabledResourceKey> & NaosEnabledResourceKey
  >,
  options: NaosPagedWindowResourceOptions,
): NaosPagedWindowResource<Item> {
  const rawPageSize = options.pageSize ?? DEFAULT_PAGE_SIZE
  if (!Number.isFinite(rawPageSize) || rawPageSize <= 0) {
    throw new RangeError(`pagedWindowResource pageSize must be positive, received ${rawPageSize}`)
  }
  const pageSize = Math.floor(rawPageSize)

  if (!Number.isFinite(options.totalCount) || options.totalCount < 0) {
    throw new RangeError(
      `pagedWindowResource totalCount must be non-negative, received ${options.totalCount}`,
    )
  }

  const rawPrefetch = options.prefetchPages ?? DEFAULT_PREFETCH_PAGES
  if (!Number.isFinite(rawPrefetch) || rawPrefetch < 0) {
    throw new RangeError(
      `pagedWindowResource prefetchPages must be non-negative, received ${rawPrefetch}`,
    )
  }
  const prefetchPages = Math.floor(rawPrefetch)

  const rawMaxCached = options.maxCachedPages ?? DEFAULT_MAX_CACHED_PAGES
  if (!Number.isFinite(rawMaxCached) || rawMaxCached < 1) {
    throw new RangeError(
      `pagedWindowResource maxCachedPages must be at least 1, received ${rawMaxCached}`,
    )
  }
  const maxCachedPages = Math.floor(rawMaxCached)

  const normalized = normalizeResourceKey(key)
  if (normalized.disabled) {
    return disabledPagedWindowResource<Item>(pageSize)
  }

  const resourceKey = normalized.key
  const resourceArgument = normalized.argument as Exclude<Key, NaosDisabledResourceKey> &
    NaosEnabledResourceKey
  const debounceMs = Math.max(0, options.debounce ?? 0)
  const listeners = new Set<() => void>()

  let totalCount = Math.floor(options.totalCount)
  // The range as last requested, so it can widen again when totalCount grows.
  let requestedRange: NaosPagedWindowRange = options.initialRange ?? { start: 0, end: pageSize }
  let range: NaosPagedWindowRange = clampRange(requestedRange, totalCount)

  type Row = NaosPagedWindowRow<Item>
  type LoadedRow = Extract<Row, { kind: "item" }>
  // Each page remembers the limit it was requested with, so a page cut short
  // by an older, smaller totalCount is fetched again once the count grows.
  type CachedPage = {
    /** At most `limit` rows. */
    readonly rows: readonly LoadedRow[]
    readonly limit: number
    /** Shown until its reload arrives. */
    stale?: boolean
  }
  const pages = new Map<number, CachedPage>()
  const placeholders = new Placeholders()
  const inFlight = new Map<number, { controller: AbortController; promise: Promise<void> }>()
  // Failed pages and their errors, in failure order, until each page loads.
  const failedPages = new Map<number, unknown>()

  let status: "pending" | "success" | "error" = "pending"
  let lastError: unknown = undefined
  let generation = 0
  let started = false
  let disposed = false
  // Pages that wait for `debounce`. `finish` settles those who wait for them.
  let delayed:
    | {
        readonly pages: Set<number>
        readonly timer: ReturnType<typeof setTimeout>
        readonly promise: Promise<void>
        readonly finish: () => void
      }
    | undefined
  let countResyncs = 0
  // Calls of `refetch()` that haven't settled yet.
  let refetches = 0

  // `snapshot().rows`, until a page or the count changes.
  let currentRows: readonly Row[] | undefined

  function dropPage(pageIndex: number): boolean {
    const page = pages.get(pageIndex)
    if (page === undefined) return false
    pages.delete(pageIndex)
    if (page.rows.length > 0) currentRows = undefined
    return true
  }

  function buildSnapshot(): NaosPagedWindowState<Item> {
    const fetching =
      inFlight.size > 0 ? Array.from(inFlight.keys()).sort((a, b) => a - b) : EMPTY_PAGES
    return {
      status,
      totalCount,
      pageSize,
      range,
      fetchingPages: fetching,
      loadedPageCount: pages.size,
      failedPages:
        failedPages.size > 0 ? Array.from(failedPages.keys()).sort((a, b) => a - b) : EMPTY_PAGES,
      error: lastError,
      rows: (currentRows ??= createRows<Item>(totalCount, pageSize, new Map(pages), placeholders)),
    }
  }

  let currentSnapshot: NaosPagedWindowState<Item> = buildSnapshot()

  function emit(): void {
    currentSnapshot = buildSnapshot()
    notifyListeners(Array.from(listeners))
  }

  function computeBands(): {
    visMin: number
    visMax: number
    bandMin: number
    bandMax: number
    orderedPages: number[]
  } {
    if (totalCount <= 0) {
      // The count is unknown (or the list is empty): page 0 discovers it.
      return { visMin: 0, visMax: 0, bandMin: 0, bandMax: 0, orderedPages: [0] }
    }
    if (range.end <= range.start) {
      if (requestedRange.end > requestedRange.start) {
        // The requested rows lie past the end: keep the last page loaded, so
        // its count can show the rows coming back.
        const last = Math.floor((totalCount - 1) / pageSize)
        return { visMin: last, visMax: last, bandMin: last, bandMax: last, orderedPages: [last] }
      }
      return { visMin: 0, visMax: -1, bandMin: 0, bandMax: -1, orderedPages: [] }
    }
    const maxPage = Math.floor((totalCount - 1) / pageSize)
    const visMin = Math.max(0, Math.min(maxPage, Math.floor(range.start / pageSize)))
    const visMax = Math.max(0, Math.min(maxPage, Math.floor((range.end - 1) / pageSize)))
    const bandMin = Math.max(0, visMin - prefetchPages)
    const bandMax = Math.min(maxPage, visMax + prefetchPages)

    const orderedPages: number[] = []
    for (let p = visMin; p <= visMax; p += 1) orderedPages.push(p)
    for (let offset = 1; offset <= prefetchPages; offset += 1) {
      if (visMax + offset <= bandMax) orderedPages.push(visMax + offset)
      if (visMin - offset >= bandMin) orderedPages.push(visMin - offset)
    }
    return { visMin, visMax, bandMin, bandMax, orderedPages }
  }

  function pageLimit(pageIndex: number, count = totalCount): number {
    if (count === 0) return pageIndex === 0 ? pageSize : 0
    return Math.min(pageSize, Math.max(0, count - pageIndex * pageSize))
  }

  function isComplete(pageIndex: number): boolean {
    const page = pages.get(pageIndex)
    return page !== undefined && !page.stale && page.limit >= pageLimit(pageIndex)
  }

  function needsFetch(pageIndex: number): boolean {
    return !inFlight.has(pageIndex) && !isComplete(pageIndex)
  }

  function refreshStatus(): void {
    if (failedPages.size > 0) {
      status = "error"
      lastError = Array.from(failedPages.values()).at(-1)
    } else {
      lastError = undefined
      if (status === "error") status = pages.size > 0 ? "success" : "pending"
    }
  }

  function touchPage(pageIndex: number): void {
    const existing = pages.get(pageIndex)
    if (existing !== undefined) {
      pages.delete(pageIndex)
      pages.set(pageIndex, existing)
    }
  }

  function evictOverflow(protectedMin: number, protectedMax: number): boolean {
    if (pages.size <= maxCachedPages) return false
    let evicted = false
    for (const cachedPage of Array.from(pages.keys())) {
      if (pages.size <= maxCachedPages) break
      if (cachedPage >= protectedMin && cachedPage <= protectedMax) continue
      dropPage(cachedPage)
      evicted = true
    }
    return evicted
  }

  function clearDebounce(): void {
    if (delayed === undefined) return
    clearTimeout(delayed.timer)
    delayed.finish()
    delayed = undefined
  }

  /** Node may exit before a delayed run, but not while someone waits for a `refetch()`. */
  function letNodeExit(): void {
    const timer = delayed?.timer as unknown as { unref?: () => void } | undefined
    if (refetches === 0 && typeof timer?.unref === "function") timer.unref()
  }

  function abortOutOfBand(bandMin: number, bandMax: number): boolean {
    let abortedAny = false
    for (const [pageIndex, entry] of Array.from(inFlight.entries())) {
      if (pageIndex < bandMin || pageIndex > bandMax) {
        inFlight.delete(pageIndex)
        entry.controller.abort()
        abortedAny = true
      }
    }
    // A failed page that left the band is retried once it comes back into it.
    for (const pageIndex of Array.from(failedPages.keys())) {
      if (pageIndex < bandMin || pageIndex > bandMax) {
        failedPages.delete(pageIndex)
        abortedAny = true
      }
    }
    if (abortedAny) refreshStatus()
    return abortedAny
  }

  function abortAll(): void {
    clearDebounce()
    for (const entry of inFlight.values()) {
      entry.controller.abort()
    }
    inFlight.clear()
  }

  /**
   * The count and the page a result leads to. Comparing it with the old rows can
   * run code of the items, such as getters, so nothing changes until it's done.
   */
  function readResult(
    result: NaosPagedWindowPageResult<Item>,
    pageIndex: number,
    limit: number,
  ): { count: number; page: CachedPage } {
    let count = totalCount
    if (
      result.totalCount !== undefined &&
      Number.isFinite(result.totalCount) &&
      result.totalCount >= 0
    ) {
      count = Math.floor(result.totalCount)
    } else if (totalCount === 0 && pageIndex === 0) {
      // Discovery without a reported count: trust what page 0 returned.
      count = result.items.length
    }
    // A page only counts as complete up to what the count allowed when it
    // arrived: a shrinking count may have cut the response short.
    const stored = Math.min(limit, pageLimit(pageIndex, count))
    // After a reload, rows with the same data stay the same objects.
    const old = pages.get(pageIndex)?.rows ?? []
    const items = replaceEqualDeep(
      old.map((row) => row.item),
      result.items.slice(0, stored),
    )
    const offset = pageIndex * pageSize
    const rows = Array.from(items, (item, i): LoadedRow => {
      const row = old[i]
      return row !== undefined && Object.is(row.item, item)
        ? row
        : { kind: "item", index: offset + i, item }
    })
    return { count, page: { rows, limit: stored } }
  }

  function fetchPage(pageIndex: number, runGen: number): Promise<void> {
    const existing = inFlight.get(pageIndex)
    if (existing) return existing.promise

    const controller = new AbortController()
    const offset = pageIndex * pageSize
    const limit = pageLimit(pageIndex)
    if (limit <= 0) return Promise.resolve()

    // The delayed run has nothing left to do once all of its pages were fetched.
    if (delayed?.pages.delete(pageIndex) && delayed.pages.size === 0) clearDebounce()

    const isObsolete = (): boolean => disposed || runGen !== generation || controller.signal.aborted

    const fail = (error: unknown): void => {
      if (isObsolete()) return
      inFlight.delete(pageIndex)
      failedPages.delete(pageIndex)
      // The count may have shrunk while this fetch ran, so that the cached
      // page is complete after all: nothing failed that still needs loading.
      if (!isComplete(pageIndex)) failedPages.set(pageIndex, error)
      refreshStatus()
      emit()
    }

    const loaded = runWindowPageFetchWithRetry(
      fetcher,
      resourceArgument,
      { pageIndex, offset, limit, signal: controller.signal },
      options.retry,
    ).then((result) => {
      if (isObsolete()) return
      let next: ReturnType<typeof readResult>
      try {
        next = readResult(result, pageIndex, limit)
      } catch (error) {
        fail(error)
        return
      }
      const { count, page } = next
      inFlight.delete(pageIndex)
      failedPages.delete(pageIndex)

      const countChanged = count !== totalCount
      if (countChanged) {
        currentRows = undefined
        totalCount = count
        range = clampRange(requestedRange, totalCount)
        for (const [cachedIndex, cached] of Array.from(pages.entries())) {
          const allowed = pageLimit(cachedIndex)
          if (cachedIndex * pageSize >= totalCount) {
            pages.delete(cachedIndex)
          } else if (cached.limit > allowed) {
            // Rows past the new count are gone: if the count grows again,
            // this page is short and loads the new rows.
            pages.set(cachedIndex, {
              ...cached,
              rows: cached.rows.slice(0, allowed),
              limit: allowed,
            })
          }
        }
        for (const failedPage of Array.from(failedPages.keys())) {
          if (pageLimit(failedPage) === 0 || isComplete(failedPage)) {
            failedPages.delete(failedPage)
          }
        }
      }

      if (offset < totalCount || pageIndex === 0) {
        const old = pages.get(pageIndex)?.rows ?? []
        if (page.rows.length !== old.length || page.rows.some((row, i) => row !== old[i])) {
          currentRows = undefined
        }
        pages.delete(pageIndex)
        pages.set(pageIndex, page)
      }
      // Protect the whole band: evicting a prefetched page as it arrives
      // would make every count change fetch it again.
      const { bandMin, bandMax } = computeBands()
      evictOverflow(bandMin, bandMax)
      status = "success"
      refreshStatus()
      emit()
      // A new count can extend the band, and this page or others may be
      // short for it. Chain those fetches, so refetch() waits for them too.
      // The budget stops a server whose pages disagree about the count
      // from bouncing between them forever; another range, invalidatePage()
      // and refetch() renew it.
      if ((countChanged || page.limit < pageLimit(pageIndex)) && countResyncs < MAX_COUNT_RESYNCS) {
        countResyncs += 1
        syncActiveBand(true)
        return bandSettled()
      }
    }, fail)
    // A fetcher may ignore the signal, but nobody should wait for it after that.
    const aborted = new Promise<void>((resolve) => {
      controller.signal.addEventListener("abort", () => resolve(), { once: true })
    })
    const promise = Promise.race([loaded, aborted])

    inFlight.set(pageIndex, { controller, promise })
    return promise
  }

  // Settles once no page of the active band is being fetched or waits for its
  // `debounce`, including those that a count change or a listener adds meanwhile.
  async function bandSettled(): Promise<void> {
    for (;;) {
      const waits = computeBands().orderedPages.flatMap(
        (pageIndex) => inFlight.get(pageIndex)?.promise ?? [],
      )
      if (delayed !== undefined) waits.push(delayed.promise)
      if (waits.length === 0) return
      await Promise.all(waits)
    }
  }

  function syncActiveBand(immediate: boolean, suppressEmit = false): Promise<void>[] {
    if (disposed) return []
    // This run replaces a delayed one, also when it finds nothing to load.
    clearDebounce()
    const { bandMin, bandMax, orderedPages } = computeBands()
    const aborted = abortOutOfBand(bandMin, bandMax)

    for (const p of orderedPages) {
      touchPage(p)
    }
    // The band may have moved off pages that only it kept over the limit.
    const abortedAny = evictOverflow(bandMin, bandMax) || aborted

    const missing = orderedPages.filter(needsFetch)
    if (missing.length === 0) {
      if (abortedAny && !suppressEmit) emit()
      return []
    }

    const wanted = new Set(missing)
    const startMissing = (shouldEmit: boolean): Promise<void>[] => {
      if (disposed) return []
      const runGen = generation
      const active = computeBands()
      const promises: Promise<void>[] = []
      for (const pageIndex of active.orderedPages) {
        if (wanted.has(pageIndex) && needsFetch(pageIndex)) {
          promises.push(fetchPage(pageIndex, runGen))
        }
      }
      if (promises.length > 0 && shouldEmit) {
        emit()
      }
      return promises
    }

    if (!immediate && debounceMs > 0) {
      if (abortedAny && !suppressEmit) emit()
      let finish = (): void => {}
      const promise = new Promise<void>((resolve) => (finish = resolve))
      const timer = setTimeout(() => {
        delayed = undefined
        startMissing(true)
        finish()
      }, debounceMs)
      delayed = { pages: wanted, timer, promise, finish }
      letNodeExit()
      return []
    }

    return startMissing(!suppressEmit)
  }

  function ensureStarted(): void {
    if (started || disposed) return
    started = true
    syncActiveBand(true)
  }

  function setRange(nextRange: NaosPagedWindowRange): void {
    if (disposed) return
    const isRepeated =
      nextRange.start === requestedRange.start && nextRange.end === requestedRange.end
    const retriesPage = Array.from(failedPages.keys()).some((page) => !inFlight.has(page))
    if (!isRepeated || retriesPage) {
      countResyncs = 0
    } else if (countResyncs >= MAX_COUNT_RESYNCS) {
      // A listener may report the same range after every page. With pages that
      // disagree about the count, that would load them forever.
      return
    }
    requestedRange = { start: nextRange.start, end: nextRange.end }
    const clamped = clampRange(nextRange, totalCount)
    if (clamped.start === range.start && clamped.end === range.end) {
      if (started) syncActiveBand(false)
      return
    }
    range = clamped
    if (started) {
      syncActiveBand(false, true)
    }
    if (!disposed) emit()
  }

  function markStale(pageIndex: number): void {
    const page = pages.get(pageIndex)
    if (page) page.stale = true
  }

  function invalidatePage(pageIndex: number): void {
    if (disposed || !Number.isInteger(pageIndex) || pageIndex < 0) return
    countResyncs = 0
    const existing = inFlight.get(pageIndex)
    if (existing) {
      inFlight.delete(pageIndex)
      existing.controller.abort()
    }
    const { bandMin, bandMax } = computeBands()
    if (started && pageIndex >= bandMin && pageIndex <= bandMax) {
      markStale(pageIndex)
      fetchPage(pageIndex, generation)
      emit()
    } else if (dropPage(pageIndex) || existing) {
      emit()
    }
  }

  function refetch(): Promise<void> {
    if (disposed) return Promise.resolve()
    started = true
    generation += 1
    countResyncs = 0
    refetches += 1
    abortAll()
    const { bandMin, bandMax } = computeBands()
    for (const pageIndex of Array.from(pages.keys())) {
      if (pageIndex >= bandMin && pageIndex <= bandMax) markStale(pageIndex)
      else dropPage(pageIndex)
    }
    // Failed pages keep reporting their error until they load again.
    status = pages.size > 0 ? "success" : "pending"
    refreshStatus()
    if (syncActiveBand(true).length === 0) emit()
    return bandSettled().finally(() => {
      refetches -= 1
      letNodeExit()
    })
  }

  function dispose(): void {
    if (disposed) return
    disposed = true
    abortAll()
    listeners.clear()
  }

  if (options.lazy === false) {
    ensureStarted()
  }

  return {
    key: resourceKey,
    snapshot: () => currentSnapshot,
    subscribe(callback: () => void): () => void {
      if (disposed) return () => {}
      listeners.add(callback)
      ensureStarted()
      return () => {
        listeners.delete(callback)
      }
    },
    setRange,
    invalidatePage,
    refetch,
    dispose,
  }
}
