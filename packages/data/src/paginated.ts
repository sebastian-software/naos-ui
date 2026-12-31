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

/** Which page a paginated fetch loads. */
export type NaosPageDirection = "initial" | "next" | "previous"

/** One page returned by a page fetcher. A `null` or missing cursor ends that direction. */
export type NaosPageResult<Item, Cursor = string> = {
  readonly items: readonly Item[]
  readonly nextCursor?: Cursor | null
  readonly prevCursor?: Cursor | null
  readonly totalCount?: number
}

/** Second argument of a page fetcher. */
export type NaosPageFetchContext<Cursor = string> = {
  readonly signal: AbortSignal
  readonly cursor: Cursor | undefined
  readonly direction: NaosPageDirection
}

/** Loads one page for a key and cursor. */
export type NaosPageFetcher<Item, Key extends NaosEnabledResourceKey, Cursor = string> = (
  key: Key,
  context: NaosPageFetchContext<Cursor>,
) => NaosPageResult<Item, Cursor> | Promise<NaosPageResult<Item, Cursor>>

/** Options for {@link paginatedResource}. */
export type NaosPaginatedResourceOptions<Item> = {
  /**
   * Lazy resources start their initial fetch on first `subscribe()` (or an
   * explicit `refetch()`). Pass `false` to fetch eagerly at creation.
   * Defaults to `true`.
   */
  lazy?: boolean
  /** Optional debounce delay (ms) applied before starting the initial fetch. */
  debounce?: number
  /** Retry failed page fetches with optional attempt count and backoff delay. */
  retry?: NaosResourceRetryOptions
  /** Optional key extractor to skip duplicate items across overlapping cursor pages. */
  dedupeBy?: (item: Item) => unknown
}

/** Snapshot of a paginated resource: the loaded items plus paging flags. */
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

/** Handle returned by {@link paginatedResource}. */
export type NaosPaginatedResource<Item, Error = unknown> = {
  readonly key: string | undefined
  snapshot(): NaosPaginatedState<Item, Error>
  subscribe(callback: () => void): () => void
  loadMore(): Promise<void>
  loadPrevious(): Promise<void>
  refetch(): Promise<void>
  dispose(): void
}

const EMPTY_ITEMS: readonly never[] = Object.freeze([])

const DISABLED_STATE: NaosPaginatedState<never, never> = Object.freeze({
  status: "pending",
  items: EMPTY_ITEMS,
  hasMore: false,
  hasPrevious: false,
  fetching: false,
  fetchingMore: false,
  fetchingPrevious: false,
})

function hasCursor<Cursor>(cursor: Cursor | null | undefined): cursor is Cursor {
  return cursor !== null && cursor !== undefined
}

function mergePageItems<Item>(
  existing: readonly Item[],
  incoming: readonly Item[],
  direction: NaosPageDirection,
  dedupeBy: ((item: Item) => unknown) | undefined,
  seenKeys: Set<unknown> | undefined,
): readonly Item[] {
  if (!dedupeBy || !seenKeys) {
    if (incoming.length === 0) return existing
    return direction === "next" ? [...existing, ...incoming] : [...incoming, ...existing]
  }

  const uniqueIncoming: Item[] = []
  const addedKeys: unknown[] = []
  try {
    for (const item of incoming) {
      const k = dedupeBy(item)
      if (seenKeys.has(k)) continue
      seenKeys.add(k)
      addedKeys.push(k)
      uniqueIncoming.push(item)
    }
  } catch (error) {
    for (const k of addedKeys) seenKeys.delete(k)
    throw error
  }
  if (uniqueIncoming.length === 0) return existing
  return direction === "next" ? [...existing, ...uniqueIncoming] : [...uniqueIncoming, ...existing]
}

function runPageFetchWithRetry<Item, Key extends NaosEnabledResourceKey, Cursor>(
  fetcher: NaosPageFetcher<Item, Key, Cursor>,
  argument: Key,
  context: NaosPageFetchContext<Cursor>,
  retry: NaosResourceRetryOptions | undefined,
): Promise<NaosPageResult<Item, Cursor>> {
  return runWithRetry(
    () => fetcher(argument, context),
    context.signal,
    retry,
    "The page fetch was aborted during a retry delay.",
  )
}

function disabledPaginatedResource<Item, Error = unknown>(): NaosPaginatedResource<Item, Error> {
  return {
    key: undefined,
    snapshot: () => DISABLED_STATE as NaosPaginatedState<Item, Error>,
    subscribe: () => () => {},
    loadMore: () => Promise.resolve(),
    loadPrevious: () => Promise.resolve(),
    refetch: () => Promise.resolve(),
    dispose() {},
  }
}

/**
 * Creates an explicit cursor-based paginated resource supporting bidirectional
 * infinite scrolling (`loadMore` and `loadPrevious`), abort-on-dispose/refetch,
 * optional initial debounce, retry, and item deduplication.
 *
 * The key only identifies the resource: pages live in the resource itself, not
 * in `NaosResourceCache`, so two resources with the same key fetch on their
 * own.
 *
 * @example
 * ```ts
 * const feed = paginatedResource(
 *   ["events", topic],
 *   async ([, topic], { cursor, direction, signal }) => {
 *     const response = await fetch(
 *       `/api/events?topic=${topic}&cursor=${cursor ?? ""}&dir=${direction}`,
 *       { signal },
 *     )
 *     return response.json() as Promise<NaosPageResult<EventItem>>
 *   },
 *   { dedupeBy: (item) => item.id },
 * )
 * effect(() => bindResource(feed, (state) => events.set(state.items)))
 * // Later, for example from <For virtual={{ onRangeChange }}>:
 * void feed.loadMore()
 * ```
 */
export function paginatedResource<Item, Key extends NaosResourceKey, Cursor = string>(
  key: Key,
  fetcher: NaosPageFetcher<
    Item,
    Exclude<Key, NaosDisabledResourceKey> & NaosEnabledResourceKey,
    Cursor
  >,
  options: NaosPaginatedResourceOptions<Item> = {},
): NaosPaginatedResource<Item> {
  const normalized = normalizeResourceKey(key)
  if (normalized.disabled) {
    return disabledPaginatedResource<Item>()
  }

  const resourceKey = normalized.key
  const resourceArgument = normalized.argument as Exclude<Key, NaosDisabledResourceKey> &
    NaosEnabledResourceKey
  const listeners = new Set<() => void>()
  let seenKeys = options.dedupeBy ? new Set<unknown>() : undefined
  const debounceMs = Math.max(0, options.debounce ?? 0)

  let state: NaosPaginatedState<Item> = {
    status: "pending",
    items: EMPTY_ITEMS,
    hasMore: false,
    hasPrevious: false,
    fetching: false,
    fetchingMore: false,
    fetchingPrevious: false,
  }

  let nextCursor: Cursor | undefined
  let prevCursor: Cursor | undefined
  let generation = 0
  let started = false
  let disposed = false

  let debounceTimer: ReturnType<typeof setTimeout> | undefined
  let initialController: AbortController | undefined
  let nextController: AbortController | undefined
  let prevController: AbortController | undefined
  let nextPromise: Promise<void> | undefined
  let prevPromise: Promise<void> | undefined

  function setState(patch: Partial<NaosPaginatedState<Item>>): void {
    state = { ...state, ...patch }
    notifyListeners(Array.from(listeners))
  }

  function clearDebounce(): void {
    if (debounceTimer !== undefined) {
      clearTimeout(debounceTimer)
      debounceTimer = undefined
    }
  }

  function abortAll(): void {
    clearDebounce()
    initialController?.abort()
    initialController = undefined
    nextController?.abort()
    nextController = undefined
    nextPromise = undefined
    prevController?.abort()
    prevController = undefined
    prevPromise = undefined
  }

  function executeInitial(): Promise<void> {
    if (disposed) return Promise.resolve()
    generation += 1
    const runGen = generation
    abortAll()

    const controller = new AbortController()
    initialController = controller
    setState({
      fetching: true,
      fetchingMore: false,
      fetchingPrevious: false,
      error: undefined,
    })

    const fail = (error: unknown): void => {
      if (disposed || runGen !== generation || controller.signal.aborted) return
      initialController = undefined
      setState({ status: "error", fetching: false, error })
    }

    return runPageFetchWithRetry(
      fetcher,
      resourceArgument,
      { signal: controller.signal, cursor: undefined, direction: "initial" },
      options.retry,
    ).then((result) => {
      if (disposed || runGen !== generation || controller.signal.aborted) return
      // Merging runs `dedupeBy` and sharing may run getters of the items. Both
      // can throw: commit nothing before them.
      const nextKeys = options.dedupeBy ? new Set<unknown>() : undefined
      let merged: readonly Item[]
      try {
        merged = mergePageItems(EMPTY_ITEMS, result.items, "initial", options.dedupeBy, nextKeys)
        const shared = replaceEqualDeep(state.items, merged)
        // An old item can have another key than its equal new one, such as an
        // object or its serialized form. Then the new items have to stay.
        const keys = Array.from(nextKeys ?? [])
        const keepsKeys = shared.every(
          (item, i) =>
            item === merged[i] || !options.dedupeBy || options.dedupeBy(item) === keys[i],
        )
        if (keepsKeys) merged = shared
      } catch (error) {
        fail(error)
        return
      }
      seenKeys = nextKeys
      initialController = undefined
      nextCursor = hasCursor(result.nextCursor) ? result.nextCursor : undefined
      prevCursor = hasCursor(result.prevCursor) ? result.prevCursor : undefined
      setState({
        status: "success",
        items: merged,
        hasMore: nextCursor !== undefined,
        hasPrevious: prevCursor !== undefined,
        fetching: false,
        totalCount: result.totalCount,
        error: undefined,
      })
    }, fail)
  }

  function ensureStarted(): void {
    if (started || disposed) return
    started = true
    if (debounceMs > 0) {
      setState({ fetching: true, error: undefined })
      debounceTimer = setTimeout(() => {
        debounceTimer = undefined
        void executeInitial()
      }, debounceMs)
      const candidate = debounceTimer as unknown as { unref?: () => void }
      if (typeof candidate.unref === "function") candidate.unref()
      return
    }
    void executeInitial()
  }

  function loadMore(): Promise<void> {
    if (disposed || !state.hasMore || state.fetching || nextCursor === undefined) {
      return nextPromise ?? Promise.resolve()
    }
    if (nextPromise) return nextPromise

    const runGen = generation
    const cursor = nextCursor
    const controller = new AbortController()
    nextController = controller
    setState({ fetchingMore: true, error: undefined })

    const fail = (error: unknown): void => {
      if (disposed || runGen !== generation || controller.signal.aborted) return
      nextController = undefined
      nextPromise = undefined
      setState({ status: "error", fetchingMore: false, error })
    }

    const promise = runPageFetchWithRetry(
      fetcher,
      resourceArgument,
      { signal: controller.signal, cursor, direction: "next" },
      options.retry,
    ).then((result) => {
      if (disposed || runGen !== generation || controller.signal.aborted) return
      let merged: readonly Item[]
      try {
        merged = mergePageItems(state.items, result.items, "next", options.dedupeBy, seenKeys)
      } catch (error) {
        fail(error)
        return
      }
      nextController = undefined
      nextPromise = undefined
      nextCursor = hasCursor(result.nextCursor) ? result.nextCursor : undefined
      setState({
        status: "success",
        items: merged,
        hasMore: nextCursor !== undefined,
        fetchingMore: false,
        totalCount: result.totalCount ?? state.totalCount,
        error: undefined,
      })
    }, fail)

    nextPromise = promise
    return promise
  }

  function loadPrevious(): Promise<void> {
    if (disposed || !state.hasPrevious || state.fetching || prevCursor === undefined) {
      return prevPromise ?? Promise.resolve()
    }
    if (prevPromise) return prevPromise

    const runGen = generation
    const cursor = prevCursor
    const controller = new AbortController()
    prevController = controller
    setState({ fetchingPrevious: true, error: undefined })

    const fail = (error: unknown): void => {
      if (disposed || runGen !== generation || controller.signal.aborted) return
      prevController = undefined
      prevPromise = undefined
      setState({ status: "error", fetchingPrevious: false, error })
    }

    const promise = runPageFetchWithRetry(
      fetcher,
      resourceArgument,
      { signal: controller.signal, cursor, direction: "previous" },
      options.retry,
    ).then((result) => {
      if (disposed || runGen !== generation || controller.signal.aborted) return
      let merged: readonly Item[]
      try {
        merged = mergePageItems(state.items, result.items, "previous", options.dedupeBy, seenKeys)
      } catch (error) {
        fail(error)
        return
      }
      prevController = undefined
      prevPromise = undefined
      prevCursor = hasCursor(result.prevCursor) ? result.prevCursor : undefined
      setState({
        status: "success",
        items: merged,
        hasPrevious: prevCursor !== undefined,
        fetchingPrevious: false,
        totalCount: result.totalCount ?? state.totalCount,
        error: undefined,
      })
    }, fail)

    prevPromise = promise
    return promise
  }

  function refetch(): Promise<void> {
    if (disposed) {
      return Promise.reject(new Error("Cannot refetch a disposed paginated resource."))
    }
    started = true
    return executeInitial()
  }

  if (options.lazy === false) {
    ensureStarted()
  }

  return {
    key: resourceKey,
    snapshot: () => state,
    subscribe(callback) {
      if (disposed) return () => {}
      listeners.add(callback)
      ensureStarted()
      return () => {
        listeners.delete(callback)
      }
    },
    loadMore,
    loadPrevious,
    refetch,
    dispose() {
      if (disposed) return
      disposed = true
      abortAll()
      seenKeys?.clear()
      listeners.clear()
    },
  }
}
