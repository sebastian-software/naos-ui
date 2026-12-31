import type { NaosPaginatedResource, NaosPaginatedState } from "./paginated.js"
import type { NaosPagedWindowResource, NaosPagedWindowState } from "./paged-window.js"
import { notifyListeners, reportListenerError } from "./notify.js"
import { runWithRetry } from "./retry.js"
import { isPlainObject, replaceEqualDeep } from "./structural-sharing.js"

export { replaceEqualDeep } from "./structural-sharing.js"

export {
  paginatedResource,
  type NaosPageDirection,
  type NaosPageFetchContext,
  type NaosPageFetcher,
  type NaosPageResult,
  type NaosPaginatedResource,
  type NaosPaginatedResourceOptions,
  type NaosPaginatedState,
} from "./paginated.js"
export {
  pagedWindowResource,
  type NaosPagedWindowFetchContext,
  type NaosPagedWindowFetcher,
  type NaosPagedWindowPageResult,
  type NaosPagedWindowRange,
  type NaosPagedWindowResource,
  type NaosPagedWindowResourceOptions,
  type NaosPagedWindowRow,
  type NaosPagedWindowState,
} from "./paged-window.js"

/** Keys that disable a resource: it stays `pending` and never fetches. */
export type NaosDisabledResourceKey = null | undefined | false

/** Keys that identify a resource: a string, or a tuple or object normalized to a stable string. */
export type NaosEnabledResourceKey = string | readonly unknown[] | Record<string, unknown>

/** Any resource key, enabled or disabled. */
export type NaosResourceKey = NaosEnabledResourceKey | NaosDisabledResourceKey

/** Result of {@link normalizeResourceKey}. */
export type NaosNormalizedResourceKey<Key extends NaosResourceKey = NaosResourceKey> =
  | {
      readonly disabled: true
      readonly argument: Key
      readonly key: undefined
    }
  | {
      readonly disabled: false
      readonly argument: Exclude<Key, NaosDisabledResourceKey>
      readonly key: string
    }

/**
 * Snapshot of a resource. `stale` marks data kept while revalidating;
 * `fetching` marks a fetch in flight.
 */
export type NaosResourceState<Data, Error = unknown> =
  | {
      readonly status: "pending"
      readonly data?: Data
      readonly error?: undefined
      readonly stale?: boolean
      readonly fetching?: boolean
    }
  | {
      readonly status: "success"
      readonly data: Data
      readonly error?: undefined
      readonly stale?: boolean
      readonly fetching?: boolean
    }
  | {
      readonly status: "error"
      readonly data?: Data
      readonly error: Error
      readonly stale?: boolean
      readonly fetching?: boolean
    }

/** Options for `resource.mutate()` and `cache.mutate()`. */
export type NaosResourceMutateOptions<Data, MutationData = Data> = {
  /** Data shown while the mutation runs. */
  optimisticData?: Data | ((current: Data | undefined) => Data)
  /** Write the mutation result into the cache (default `true`), or map it to cache data. */
  populateCache?: boolean | ((result: MutationData, current: Data | undefined) => Data)
  /** Refetch after the mutation. Only fetch resources can refetch. */
  revalidate?: boolean
  /** Restore the previous data when the mutation fails. Defaults to `true`. */
  rollbackOnError?: boolean | ((error: unknown) => boolean)
}

/** Options for a direct cache-write mutation whose result is written as `Data`. */
export type NaosResourceDirectMutateOptions<Data> = {
  /** Data shown while the mutation runs. */
  optimisticData?: Data | ((current: Data | undefined) => Data)
  /** Write the mutation result directly into the cache (default `true`). */
  populateCache?: true
  /** Refetch after the mutation. Only fetch resources can refetch. */
  revalidate?: boolean
  /** Restore the previous data when the mutation fails. Defaults to `true`. */
  rollbackOnError?: boolean | ((error: unknown) => boolean)
}

/**
 * Options for a mutation whose result isn't cache data (a created item for a
 * list resource, say). The result can't be written to the cache as-is, so
 * `populateCache` must skip the write (`false`) or map it into cache data.
 */
export type NaosResourceForeignMutateOptions<Data, MutationData = Data> = Omit<
  NaosResourceMutateOptions<Data, MutationData>,
  "populateCache"
> & {
  /** Skip writing the mutation result (`false`) or map it into cache data. */
  populateCache: false | ((result: MutationData, current: Data | undefined) => Data)
}

/** What `mutate()` accepts as `next`: a value, a promise, or an updater of the current data. */
export type NaosResourceMutation<Data, MutationData = Data> =
  | MutationData
  | Promise<MutationData>
  | ((current: Data | undefined) => MutationData | Promise<MutationData>)

// Excludes `unknown` (and stays deferred for generic `Data` type parameters),
// so `NaosResource<unknown>` and generic wrappers `<Data, Sub extends Data>`
// bypass the literal-contextualizing overload and land on the generic overload.
type ConcreteResourceData<Data> = unknown extends Data ? never : Data

// Restores the mutable/union cache type when `<const MutationData extends Data>`
// only narrowed literals (`"active"` -> `Filter`, `{ status: "open" }[]` -> `Item[]`,
// `{ status: "idle" }` -> `View`), while preserving richer subtypes (`User & { token }`,
// `User` on `User | null`).
type DirectMutationResult<Data, MutationData> = [MutationData] extends [
  string | number | boolean | bigint | symbol | readonly unknown[],
]
  ? Data
  : [keyof MutationData] extends [keyof Data]
    ? Data
    : MutationData

/** A cached resource handle. Call `dispose()` when no longer needed. */
export type NaosResource<Data, Error = unknown> = {
  /** Normalized cache key, `undefined` for a disabled resource. */
  readonly key: string | undefined
  /** Current state. */
  snapshot(): NaosResourceState<Data, Error>
  /** Listen for state changes. Returns the unsubscribe function. A lazy fetch resource starts here. */
  subscribe(callback: () => void): () => void
  /** Fetch again, even when cached data is fresh. Fetch resources only. */
  refetch?(): Promise<Data>
  /**
   * Change the cached data, optionally optimistically. Resolves to the mutation result.
   * When the mutation result isn't assignable to `Data`, pass `populateCache: false`
   * or a `populateCache` mapper function.
   */
  mutate?<const MutationData extends ConcreteResourceData<Data> = ConcreteResourceData<Data>>(
    next: unknown extends Data ? never : NaosResourceMutation<Data, MutationData>,
    options?: NaosResourceDirectMutateOptions<Data>,
  ): Promise<DirectMutationResult<Data, MutationData> | undefined>
  /** Change the cached data from a foreign or mapped mutation result. */
  mutate?<MutationData = Data>(
    next: NaosResourceMutation<Data, MutationData>,
    options: NaosResourceForeignMutateOptions<Data, MutationData>,
  ): Promise<MutationData | undefined>
  /** Change the cached data with a result assignable to `Data`. */
  mutate?<MutationData extends Data>(
    next: NaosResourceMutation<Data, MutationData>,
    options?: NaosResourceMutateOptions<Data, MutationData>,
  ): Promise<MutationData | undefined>
  /** Release this handle's hold on the cache entry and its fetch or subscription. */
  dispose(): void
}

/** Second argument of a fetcher. Abort work when `signal` aborts. */
export type NaosResourceFetchContext = {
  readonly signal: AbortSignal
}

/** Retry policy for failed fetches. */
export type NaosResourceRetryOptions = {
  /**
   * Number of retries after the initial failed attempt. Defaults to 0.
   * `Number.POSITIVE_INFINITY` retries until the resource is released.
   */
  attempts?: number
  /**
   * Delay before each retry in milliseconds, or a function of the 1-based
   * attempt. Defaults to 0, or, with unbounded `attempts`, to an exponential
   * backoff from one second up to 30 seconds.
   */
  delay?: number | ((attempt: number) => number)
}

/** Fetch options shared by fetch resources and `cache.startFetch()`. */
export type NaosResourceFetchOptions<Data> = {
  /** Data to show before the first fetch settles. */
  initialData?: Data
  /**
   * How long (in milliseconds) loaded data counts as fresh. A resource that
   * starts within that time shows the cached data and doesn't fetch. `0`
   * always fetches, `Number.POSITIVE_INFINITY` reuses loaded data of any age.
   * Defaults to the cache's `staleTime`.
   */
  staleTime?: number
  /** Retry failed fetches. */
  retry?: NaosResourceRetryOptions
  /**
   * Reuse unchanged sub-object and array references across refetches via
   * {@link replaceEqualDeep}. Defaults to the cache's `structuralSharing`
   * setting (`true`).
   */
  structuralSharing?: boolean
}

/** Options for {@link fetchResource}. */
export type NaosFetchResourceOptions<Data> = NaosResourceFetchOptions<Data> & {
  /** Cache to use. Defaults to {@link defaultNaosResourceCache}; pass a request cache on the server. */
  cache?: NaosResourceCache
  /**
   * Lazy resources start their first fetch on first `subscribe()` (or an
   * explicit `refetch()`). Pass `false` to fetch eagerly at creation.
   * Defaults to `true`.
   */
  lazy?: boolean
}

/** Loads the data for a key. */
export type NaosResourceFetcher<Data, Key extends NaosEnabledResourceKey> = (
  key: Key,
  context: NaosResourceFetchContext,
) => Data | Promise<Data>

/** Push an error, or data (or an updater) to a subscription resource. */
export type NaosResourceSubscriptionNext<Data, Error = unknown> = (
  error: Error | null | undefined,
  data?: Data | ((current: Data | undefined) => Data),
) => void

/** Second argument of a subscriber. */
export type NaosResourceSubscriptionContext<Data, Error = unknown> = {
  readonly next: NaosResourceSubscriptionNext<Data, Error>
  readonly signal: AbortSignal
}

/** Starts a push subscription for a key and returns its unsubscribe function. */
export type NaosResourceSubscriber<Data, Key extends NaosEnabledResourceKey, Error = unknown> = (
  key: Key,
  context: NaosResourceSubscriptionContext<Data, Error>,
) => () => void

/** Options for {@link NaosResourceCache.attachSubscription}. */
export type NaosResourceSubscriptionOptions<Data = unknown> = {
  /** Data to show before the first push arrives. */
  initialData?: Data
  /**
   * Overrides the cache's `subscriptionKeepAlive` (in milliseconds) for this
   * subscription. `0` tears down immediately when the last handle disposes.
   */
  subscriptionKeepAlive?: number
  /**
   * Reuse unchanged sub-object and array references across subscription pushes
   * via {@link replaceEqualDeep}. Defaults to the cache's `structuralSharing`
   * setting (`true`).
   */
  structuralSharing?: boolean
}

/** Options for {@link subscriptionResource}. */
export type NaosSubscriptionResourceOptions<Data> = NaosResourceSubscriptionOptions<Data> & {
  /** Cache to use. Defaults to {@link defaultNaosResourceCache}; pass a request cache on the server. */
  cache?: NaosResourceCache
}

/** Options for {@link NaosResourceCache}. */
export type NaosResourceCacheOptions = {
  /**
   * How long (in milliseconds) an idle cache entry — one with no listeners, no
   * in-flight fetch, and no active subscription — stays cached before it is
   * evicted. `0` evicts immediately, `Number.POSITIVE_INFINITY` never evicts.
   * Defaults to five minutes.
   */
  keepAlive?: number
  /**
   * The `staleTime` of resources that don't set their own. Without it, every
   * resource that starts fetches again, unless `hydrate()` restored its entry.
   */
  staleTime?: number
  /**
   * How long (in milliseconds) a push subscription stays open after its last
   * handle is disposed before tearing down the upstream subscription.
   * Re-attaching to the same key within this window reuses the live
   * subscription without churning the transport. `0` tears down immediately;
   * `Number.POSITIVE_INFINITY` keeps it open until `delete()`, `clear()`, or
   * `dispose()`. Defaults to `500` ms (capped at `keepAlive` when `keepAlive`
   * is shorter).
   */
  subscriptionKeepAlive?: number
  /**
   * Reuse unchanged sub-object and array references across refetches and
   * subscription updates via {@link replaceEqualDeep}. Set to `false` if
   * callers mutate cached objects in place. Defaults to `true`.
   */
  structuralSharing?: boolean
}

const defaultKeepAlive = 300_000
const defaultSubscriptionKeepAlive = 500
const MAX_TIMEOUT_MS = 2_147_483_647

type CacheEntry<Data, Error> = {
  state: NaosResourceState<Data, Error>
  listeners: Set<() => void>
  retains: number
  /** Bumped by `delete()`, so mutations started before it never write. */
  epoch: number
  pendingMutations: number
  /** Clock value of the latest commit. */
  lastCommit: number
  /** Start clock value of the most recently started mutation that committed. */
  newestCommitted: number
}

type InflightFetch<Data> = {
  controller: AbortController
  promise: Promise<Data>
  references: number
  /** Clock value when the fetch started, compared with mutation commits. */
  startedAt: number
  /** Still running after a newer fetch took over the key. */
  superseded: boolean
  settled: boolean
}

type ActiveSubscription = {
  controller: AbortController
  dispose: () => void
  references: number
  teardownTimer?: ReturnType<typeof setTimeout>
}

type OptimisticMutation = {
  previous: NaosResourceState<unknown, unknown>
  /** Clock value when the mutation started; a higher one started later. */
  sequence: number
}

/**
 * Holds resource state, in-flight fetches and active subscriptions by key.
 * Use one per app, test or server request; resources share entries with equal keys.
 */
export class NaosResourceCache {
  readonly #entries = new Map<string, CacheEntry<unknown, unknown>>()
  readonly #restored = new Set<string>()
  readonly #fetches = new Map<string, InflightFetch<unknown>>()
  // Replaced fetches that still run for their own holders, per key.
  readonly #superseded = new Map<string, Set<InflightFetch<unknown>>>()
  readonly #subscriptions = new Map<string, ActiveSubscription>()
  readonly #optimistic = new Map<string, OptimisticMutation[]>()
  /**
   * When the data of a state was fetched, pushed or set, in milliseconds since
   * the epoch. It belongs to the state, so a rollback brings it back. Initial,
   * optimistic and `stale` data has none, nor has data that a mutation left
   * outdated.
   */
  readonly #loadedAt = new WeakMap<NaosResourceState<unknown, unknown>, number>()
  // Insertion-ordered idle eviction deadlines (all entries share `#keepAlive`).
  readonly #evictions = new Map<string, number>()
  #evictionTimer: ReturnType<typeof setTimeout> | undefined
  readonly #keepAlive: number
  readonly #staleTime: number | undefined
  readonly #subscriptionKeepAlive: number
  readonly #structuralSharing: boolean
  // Logical clock ordering fetch starts, mutation starts and commits.
  #clock = 0

  constructor(options: NaosResourceCacheOptions = {}) {
    const keepAlive = options.keepAlive ?? defaultKeepAlive
    this.#keepAlive = Number.isNaN(keepAlive) ? defaultKeepAlive : Math.max(0, keepAlive)
    this.#staleTime = options.staleTime
    const fallbackSubscriptionKeepAlive = Math.min(defaultSubscriptionKeepAlive, this.#keepAlive)
    const subscriptionKeepAlive = options.subscriptionKeepAlive ?? fallbackSubscriptionKeepAlive
    this.#subscriptionKeepAlive = Number.isNaN(subscriptionKeepAlive)
      ? fallbackSubscriptionKeepAlive
      : Math.max(0, subscriptionKeepAlive)
    this.#structuralSharing = options.structuralSharing ?? true
  }

  /** Export settled successful entries for an app hydration snapshot. */
  dehydrate(): ReadonlyArray<readonly [string, unknown]> {
    return [...this.#entries].flatMap(([key, entry]) =>
      entry.state.status === "success" && !entry.state.stale && !entry.state.fetching
        ? [[key, entry.state.data] as const]
        : [],
    )
  }

  /**
   * Restore validated entries before creating resources on the client. With
   * `keepAlive: 0`, a restored entry stays until a resource first uses it:
   * resources are usually created after hydration, and evicting the entries
   * on the spot would make the snapshot useless.
   */
  hydrate(entries: ReadonlyArray<readonly [string, unknown]>): void {
    for (const [key, data] of entries) {
      this.set(key, { status: "success", data })
      this.#restored.add(key)
      if (this.#keepAlive !== 0) this.#scheduleEviction(key)
    }
  }

  /** State of a key, `pending` when nothing is cached. */
  snapshot<Data, Error = unknown>(key: string | undefined): NaosResourceState<Data, Error> {
    if (key === undefined) {
      return { status: "pending" }
    }

    return (
      (this.#entries.get(key)?.state as NaosResourceState<Data, Error> | undefined) ?? {
        status: "pending",
      }
    )
  }

  /** Replace the state of a key and notify its listeners. */
  set<Data, Error = unknown>(key: string, state: NaosResourceState<Data, Error>): void {
    this.#set(key, state, this.#structuralSharing)
  }

  #set<Data, Error = unknown>(
    key: string,
    state: NaosResourceState<Data, Error>,
    structuralSharing: boolean,
    isOutdated = state.status !== "success" || state.stale === true,
  ): void {
    this.#optimistic.delete(key)
    this.#restored.delete(key)
    // The state of another key, say, keeps its own age.
    const own = this.#loadedAt.has(state) ? { ...state } : state
    this.#write(key, own, structuralSharing, isOutdated ? undefined : Date.now())
  }

  #write<Data, Error = unknown>(
    key: string,
    state: NaosResourceState<Data, Error>,
    structuralSharing = this.#structuralSharing,
    loadedAt = this.#loadedAt.get(state),
  ): void {
    this.#restored.delete(key)
    const isIdle = this.#evictions.has(key)
    const entry = this.#entry<Data, Error>(key)
    try {
      let nextState = state
      if (structuralSharing && state.data !== undefined && entry.state.data !== undefined) {
        const sharedData = replaceEqualDeep(entry.state.data, state.data)
        if (!Object.is(sharedData, state.data)) {
          nextState = { ...state, data: sharedData } as NaosResourceState<Data, Error>
        }
      }
      const isUnchanged = statesEqual(entry.state, nextState)
      // Data that wasn't loaded has no age, even if it equals the loaded data.
      const keepsState = isUnchanged && (loadedAt !== undefined || !this.#loadedAt.has(entry.state))
      if (!keepsState) entry.state = nextState
      if (loadedAt !== undefined) this.#loadedAt.set(entry.state, loadedAt)
      if (isUnchanged) return
      notifyListeners(entry.listeners)
    } finally {
      // Nobody releases an idle entry again, so its window starts over here,
      // unless code that ran during the write replaced the entry.
      if (isIdle && this.#entries.get(key) === entry) this.#scheduleEviction(key)
    }
  }

  /** Listen for changes to a key. Returns the unsubscribe function. */
  subscribe(key: string | undefined, callback: () => void): () => void {
    if (key === undefined) {
      return () => {}
    }

    const entry = this.#entry(key)
    entry.listeners.add(callback)
    return () => {
      entry.listeners.delete(callback)
      if (entry.listeners.size === 0) {
        this.#scheduleEviction(key)
      }
    }
  }

  /** Keep a key from being evicted until the returned release function runs. */
  retain(key: string | undefined): () => void {
    if (key === undefined) {
      return () => {}
    }

    const entry = this.#entry(key)
    entry.retains += 1
    let released = false
    return () => {
      if (released) {
        return
      }
      released = true
      entry.retains -= 1
      this.#scheduleEviction(key)
    }
  }

  /** Drop a key: abort its fetches and subscription and reset held entries to `pending`. */
  delete(key: string): void {
    this.#restored.delete(key)
    this.#optimistic.delete(key)
    // Replaced fetches still run for their own holders; deleting the key ends
    // them too.
    for (const older of this.#superseded.get(key) ?? []) older.controller.abort()
    this.#superseded.delete(key)
    this.#abortFetch(key)
    this.#abortSubscription(key)

    const entry = this.#entries.get(key)
    if (!entry) {
      this.#cancelEviction(key)
      return
    }

    this.#cancelEviction(key)
    // Mutations started before the delete no longer count for this entry.
    entry.epoch += 1
    entry.pendingMutations = 0
    if (entry.listeners.size === 0 && entry.retains === 0) {
      this.#entries.delete(key)
      return
    }

    entry.state = { status: "pending" }
    notifyListeners(entry.listeners)
  }

  /** {@link NaosResourceCache.delete | Delete} every key and cancel pending timers. */
  clear(): void {
    this.#evictions.clear()
    this.#clearEvictionTimer()
    const keys = new Set([
      ...this.#entries.keys(),
      ...this.#fetches.keys(),
      ...this.#superseded.keys(),
      ...this.#subscriptions.keys(),
    ])
    for (const key of keys) {
      this.delete(key)
    }
  }

  /** Release every entry, in-flight fetch, active subscription, and pending timer. */
  dispose(): void {
    this.clear()
  }

  /**
   * Change the data of a key. `next` is a value, a promise, or a function of
   * the current data. Optimistic data rolls back on failure unless
   * `rollbackOnError` is `false`.
   *
   * When the mutation result isn't assignable to `Data`, pass `populateCache: false`
   * or a `populateCache` mapper function.
   */
  mutate<Data, MutationData = Data>(
    key: string,
    next: NaosResourceMutation<Data, MutationData>,
    options: NaosResourceForeignMutateOptions<Data, MutationData>,
  ): Promise<MutationData | undefined>
  mutate<Data>(
    key: string,
    next: NaosResourceMutation<Data, Data>,
    options?: NaosResourceDirectMutateOptions<Data>,
  ): Promise<Data | undefined>
  mutate<Data, MutationData extends Data>(
    key: string,
    next: NaosResourceMutation<Data, MutationData>,
    options?: NaosResourceMutateOptions<Data, MutationData>,
  ): Promise<MutationData | undefined>
  async mutate<Data, MutationData = Data>(
    key: string,
    next: NaosResourceMutation<Data, MutationData>,
    options: NaosResourceMutateOptions<Data, MutationData> = {},
  ): Promise<MutationData | undefined> {
    const previous = this.snapshot<Data>(key)
    const current = stateData(previous)
    const rollbackOnError = options.rollbackOnError ?? true
    let mutation: OptimisticMutation | undefined
    let mutationStarted = false
    // Fetches overlapping this mutation can't overwrite what it writes; see
    // startFetch(). A newer mutation or a delete() supersedes this one.
    const existing = this.#entries.get(key)
    // An entry a resource used or was evicting follows the eviction rules
    // again once the mutation ends; one only the cache API ever wrote doesn't.
    const managed =
      existing !== undefined &&
      (this.#evictions.has(key) || existing.listeners.size > 0 || existing.retains > 0)
    const entry = this.#entry(key)
    const epoch = entry.epoch
    const sequence = ++this.#clock
    entry.pendingMutations += 1
    let finished = false
    // Ends this mutation's claim on the entry before anything it writes
    // notifies listeners, so a listener that revalidates sees the commit.
    const finish = (committed: boolean): void => {
      if (finished) return
      finished = true
      if (this.#entries.get(key) !== entry || entry.epoch !== epoch) return
      entry.pendingMutations -= 1
      if (committed) {
        entry.lastCommit = ++this.#clock
        entry.newestCommitted = Math.max(entry.newestCommitted, sequence)
      }
    }

    try {
      if (options.optimisticData !== undefined) {
        const optimistic =
          typeof options.optimisticData === "function"
            ? (options.optimisticData as (current: Data | undefined) => Data)(current)
            : options.optimisticData
        mutation = { previous, sequence }
        const mutations = this.#optimistic.get(key) ?? []
        mutations.push(mutation)
        this.#optimistic.set(key, mutations)
        this.#write(key, { data: optimistic, status: "success" })
      }

      const pending =
        typeof next === "function"
          ? (next as (current: Data | undefined) => MutationData | Promise<MutationData>)(current)
          : next
      mutationStarted = true
      const result = await pending
      // Deleted or evicted meanwhile: never resurrect the entry.
      if (this.#entries.get(key) !== entry || entry.epoch !== epoch) return result
      // A later mutation that committed already wrote a newer result, and a
      // later optimistic one still pending owns the shown data: this result
      // becomes what that one rolls back to. Later mutations that rolled back
      // don't count.
      const newerCommitted = entry.newestCommitted > sequence
      const later = newerCommitted
        ? undefined
        : this.#optimistic.get(key)?.find((other) => other.sequence > sequence)
      if (newerCommitted || later) {
        // Pending optimistic mutations that started earlier, and the next later
        // one, now roll back to this result. Mutations after that one keep
        // their rollback state: it holds the optimistic values beneath them.
        const base =
          later && options.populateCache !== false
            ? {
                data:
                  typeof options.populateCache === "function"
                    ? options.populateCache(
                        result,
                        stateData(later.previous as NaosResourceState<Data>),
                      )
                    : (result as unknown as Data),
                status: "success" as const,
              }
            : undefined
        finish(true)
        if (options.populateCache === false && !newerCommitted) this.#outdate(key)
        if (base) {
          this.#loadedAt.set(base, Date.now())
          for (const other of this.#optimistic.get(key) ?? []) {
            if (other.sequence < sequence || other === later) other.previous = base
          }
        }
        if (mutation) this.#settleOptimistic(key, mutation, false)
        return result
      }
      if (options.populateCache !== false) {
        const latest = stateData(this.snapshot<Data>(key))
        const data =
          typeof options.populateCache === "function"
            ? options.populateCache(result, latest)
            : (result as unknown as Data)
        finish(true)
        this.set(key, { data, status: "success" })
      } else {
        finish(true)
        this.#outdate(key)
        if (mutation) this.#settleOptimistic(key, mutation, false)
      }
      return result
    } catch (error) {
      if (!mutationStarted) await Promise.resolve()
      let shouldRollback = false
      try {
        shouldRollback =
          typeof rollbackOnError === "function" ? rollbackOnError(error) : rollbackOnError
      } finally {
        // An optimistic value left in place counts as committed, unless a
        // cache write already replaced it.
        finish(
          mutation !== undefined &&
            !shouldRollback &&
            this.#optimistic.get(key)?.includes(mutation) === true,
        )
        if (mutation) this.#settleOptimistic(key, mutation, shouldRollback)
      }
      throw error
    } finally {
      finish(false)
      // Writing to the key cancelled any pending eviction; put it back if the
      // entry is idle now. A replacement entry is none of this mutation's
      // business.
      if (managed && this.#entries.get(key) === entry) this.#scheduleEviction(key)
    }
  }

  /** The data of a key, also what mutations roll back to, no longer counts as loaded. */
  #outdate(key: string): void {
    this.#restored.delete(key)
    this.#loadedAt.delete(this.snapshot(key))
    for (const { previous } of this.#optimistic.get(key) ?? []) this.#loadedAt.delete(previous)
  }

  #settleOptimistic(key: string, mutation: OptimisticMutation, rollback: boolean): void {
    const mutations = this.#optimistic.get(key)
    const index = mutations?.indexOf(mutation) ?? -1
    if (!mutations || index < 0) return
    let restore: NaosResourceState<unknown, unknown> | undefined
    if (rollback) {
      const next = mutations[index + 1]
      if (next) next.previous = mutation.previous
      else restore = mutation.previous
    }
    if (rollback) mutations.splice(index, 1)
    else mutations.splice(0, index + 1)
    if (mutations.length === 0) this.#optimistic.delete(key)
    if (restore) this.#write(key, restore)
  }

  #isFresh(key: string, staleTime = this.#staleTime): boolean {
    if (staleTime === undefined) return this.#restored.has(key)
    // A negative age means that the clock was set back.
    const age = Date.now() - (this.#loadedAt.get(this.snapshot(key)) ?? Number.NEGATIVE_INFINITY)
    return age >= 0 && age < staleTime
  }

  /**
   * Start or join the fetch for a key. Equal keys share one in-flight fetch,
   * and data that is still fresh (see `staleTime`) needs none. Call `release()`
   * when the caller no longer needs it.
   */
  startFetch<Data, Error, Key extends NaosEnabledResourceKey>(
    key: string,
    argument: Key,
    fetcher: NaosResourceFetcher<Data, Key>,
    options: NaosResourceFetchOptions<Data> = {},
  ): { promise: Promise<Data>; release: () => void } {
    // A fetch that started before a committed mutation can't answer for the
    // key anymore: start a fresh one instead of joining it.
    const existing = this.#fetches.get(key) as InflightFetch<Data> | undefined
    if (existing && !this.#committedSince(key, existing.startedAt)) {
      existing.references += 1
      return {
        promise: existing.promise,
        release: once(() => this.#releaseFetch(key, existing)),
      }
    }

    const previous = this.snapshot<Data, Error>(key)
    if (previous.status === "success" && this.#isFresh(key, options.staleTime)) {
      return {
        promise: Promise.resolve(previous.data),
        release: this.retain(key),
      }
    }

    const controller = new AbortController()
    let settle!: { resolve: (data: Data) => void; reject: (error: unknown) => void }
    const promise = new Promise<Data>((resolve, reject) => {
      settle = { resolve, reject }
    })
    promise.catch(() => {})

    // Register the record before notifying listeners, so a listener that
    // synchronously starts another consumer of this key joins this fetch.
    const record: InflightFetch<Data> = {
      controller,
      promise,
      references: 1,
      settled: false,
      startedAt: ++this.#clock,
      superseded: false,
    }
    if (existing) {
      existing.superseded = true
      const superseded = this.#superseded.get(key) ?? new Set()
      superseded.add(existing)
      this.#superseded.set(key, superseded)
    }
    this.#fetches.set(key, record)

    // Publish the fetching state before invoking the fetcher, so synchronous
    // cache writes made by the fetcher itself are not overwritten.
    // `null` is data too: only a missing value falls back to initialData.
    const previousData = stateData(previous)
    const initialData = previousData !== undefined ? previousData : options.initialData
    if (initialData !== undefined) {
      this.#write<Data, Error>(key, {
        data: initialData,
        fetching: true,
        stale: true,
        status: "success",
      })
    } else {
      this.#write<Data, Error>(key, { fetching: true, status: "pending" })
    }

    // A fetch only owns the key while its record is the one registered for it:
    // a superseded (aborted and replaced) fetch must neither write its result
    // nor remove the newer fetch's record when it settles.
    const owns = () => !controller.signal.aborted && this.#fetches.get(key) === record
    // A fetch overlapping a mutation must not replace the optimistic or
    // mutated data, unless the key has no data to show at all. While the
    // mutation is pending, the result becomes its rollback base instead.
    const overlapsMutation = () =>
      (this.#entries.get(key)?.pendingMutations ?? 0) > 0 ||
      this.#committedSince(key, record.startedAt)
    const keepsNewerData = () =>
      overlapsMutation() && stateData(this.snapshot<Data, Error>(key)) !== undefined
    const structuralSharing = options.structuralSharing ?? this.#structuralSharing
    const run = controller.signal.aborted
      ? Promise.reject(new DOMException("The fetch was aborted before it started.", "AbortError"))
      : runWithRetry(
          () => fetcher(argument, { signal: controller.signal }),
          controller.signal,
          options.retry,
          "The fetch was aborted during a retry delay.",
        )
    run
      .then((data) => {
        if (owns()) {
          if (keepsNewerData()) {
            const loaded = { data, status: "success" } as const
            this.#loadedAt.set(loaded, Date.now())
            this.#settleOutdated(key, record.startedAt, () => loaded)
          } else {
            this.#set<Data, Error>(
              key,
              { data, status: "success" },
              structuralSharing,
              this.#committedSince(key, record.startedAt),
            )
          }
        }
        return data
      })
      .catch((error: Error) => {
        if (owns() && keepsNewerData()) {
          this.#settleOutdated(key, record.startedAt, (base) =>
            base.data === undefined
              ? { error, status: "error" }
              : { data: base.data, error, status: "error" },
          )
        } else if (owns()) {
          const data = stateData(this.snapshot<Data, Error>(key))
          this.#write<Data, Error>(
            key,
            data === undefined ? { error, status: "error" } : { data, error, status: "error" },
            structuralSharing,
          )
        }
        throw error
      })
      .finally(() => {
        record.settled = true
        this.#forgetSuperseded(key, record)
        if (this.#fetches.get(key) === record) {
          this.#fetches.delete(key)
        }
      })
      .then(settle.resolve, settle.reject)

    return {
      promise,
      release: once(() => this.#releaseFetch(key, record)),
    }
  }

  /** Start or join the push subscription for a key. Returns the detach function. */
  attachSubscription<Data, Error, Key extends NaosEnabledResourceKey>(
    key: string,
    argument: Key,
    subscriber: NaosResourceSubscriber<Data, Key, Error>,
    options: NaosResourceSubscriptionOptions<Data> = {},
  ): () => void {
    const keepAlive = this.#resolveSubscriptionKeepAlive(options.subscriptionKeepAlive)
    const structuralSharing = options.structuralSharing ?? this.#structuralSharing
    // Seed only an entry without data: a running shared subscription (or a
    // hydrated entry) already holds newer data than the seed.
    const { initialData } = options
    if (initialData !== undefined && stateData(this.snapshot(key)) === undefined) {
      this.#write(key, { data: initialData, status: "success" })
    }
    const existing = this.#subscriptions.get(key)
    if (existing) {
      if (existing.teardownTimer !== undefined) {
        clearTimeout(existing.teardownTimer)
        existing.teardownTimer = undefined
      }
      existing.references += 1
      return once(() => this.#releaseSubscription(key, existing, keepAlive))
    }

    // Each connection attempt gets its own signal, so a failed attempt's
    // callbacks are cut off before another attempt takes over the key.
    const nextFor =
      (signal: AbortSignal): NaosResourceSubscriptionNext<Data, Error> =>
      (error, data) => {
        if (signal.aborted) {
          return
        }

        if (error !== null && error !== undefined) {
          const previousData = stateData(this.snapshot<Data, Error>(key))
          this.#write<Data, Error>(
            key,
            previousData === undefined
              ? { error, status: "error" }
              : { data: previousData, error, status: "error" },
            structuralSharing,
          )
          return
        }

        if (typeof data === "function") {
          const previousData = stateData(this.snapshot<Data, Error>(key))
          const nextData = (data as (current: Data | undefined) => Data)(previousData)
          // The updater may have deleted the key, which ends this attempt.
          if (signal.aborted) return
          this.#set<Data, Error>(key, { data: nextData, status: "success" }, structuralSharing)
          return
        }

        if (data !== undefined) {
          this.#set<Data, Error>(key, { data, status: "success" }, structuralSharing)
        }
      }

    // Register the record before invoking the subscriber, so a listener that
    // opens another subscription for this key during a synchronous emit joins
    // this one instead of starting a second upstream subscription.
    const record: ActiveSubscription = {
      controller: new AbortController(),
      dispose: () => {},
      references: 1,
    }
    this.#subscriptions.set(key, record)
    const connect = (): void => {
      const { signal } = record.controller
      const dispose = subscriber(argument, { next: nextFor(signal), signal })
      if (signal.aborted) {
        // Released or deleted while the subscriber was still starting up.
        dispose()
      } else {
        record.dispose = dispose
      }
    }
    try {
      connect()
    } catch (error) {
      // The caller gets no handle; invalidate the failed attempt. Consumers
      // that joined while the subscriber was starting already hold handles to
      // this record, so connect once more on their behalf, as each would have
      // done had it not joined.
      record.references -= 1
      // The attempt may have pushed a value before it failed. Only that entry
      // goes with it, not one that an abort handler puts in its place.
      const ownEntry = (): CacheEntry<unknown, unknown> | undefined =>
        this.#subscriptions.get(key) === record ? this.#entries.get(key) : undefined
      let entry = ownEntry()
      // Unregister an unreferenced record before aborting it, so an abort
      // handler that opens a fallback subscription for this key starts a
      // fresh one instead of joining (and retrying) the failed attempt.
      if (record.references === 0 && this.#subscriptions.get(key) === record) {
        this.#subscriptions.delete(key)
      }
      record.controller.abort()
      let connected = false
      if (record.references > 0 && this.#subscriptions.get(key) === record) {
        record.controller = new AbortController()
        try {
          connect()
          connected = true
        } catch (retryError) {
          entry = ownEntry()
          // The caller gets its own error below; this one belongs to the
          // joined consumers, which have no call to throw it from.
          reportListenerError(retryError)
        }
      }
      if (!connected) {
        if (this.#subscriptions.get(key) === record) {
          this.#subscriptions.delete(key)
        }
        record.controller.abort()
        if (entry && this.#entries.get(key) === entry) this.#scheduleEviction(key)
      }
      throw error
    }
    return once(() => this.#releaseSubscription(key, record, keepAlive))
  }

  #resolveSubscriptionKeepAlive(override: number | undefined): number {
    if (override === undefined || Number.isNaN(override)) {
      return this.#subscriptionKeepAlive
    }
    return Math.max(0, override)
  }

  #entry<Data, Error = unknown>(key: string): CacheEntry<Data, Error> {
    let entry = this.#entries.get(key)
    if (!entry) {
      entry = {
        epoch: 0,
        lastCommit: 0,
        listeners: new Set(),
        newestCommitted: 0,
        pendingMutations: 0,
        retains: 0,
        state: { status: "pending" },
      }
      this.#entries.set(key, entry)
    }
    this.#cancelEviction(key)
    return entry as CacheEntry<Data, Error>
  }

  // Handles release the record they joined, not whatever is registered under
  // the key at release time: once that record settled or was replaced, a late
  // release must not drop a newer consumer's reference.
  #releaseFetch(key: string, record: InflightFetch<unknown>): void {
    const fetch = this.#fetches.get(key)
    if (fetch === record) {
      fetch.references -= 1
      if (fetch.references > 0) {
        return
      }
      this.#abortFetch(key)
    } else if (record.superseded && !record.settled) {
      // Replaced while still running: abort it once its last holder leaves.
      record.references -= 1
      if (record.references === 0) {
        record.controller.abort()
        this.#forgetSuperseded(key, record)
      }
    }
    this.#scheduleEviction(key)
  }

  #releaseSubscription(key: string, record: ActiveSubscription, keepAlive: number): void {
    const subscription = this.#subscriptions.get(key)
    if (subscription === record) {
      subscription.references -= 1
      if (subscription.references > 0) {
        return
      }
      if (keepAlive === 0) {
        this.#abortSubscription(key)
        this.#scheduleEviction(key)
        return
      }
      if (!Number.isFinite(keepAlive)) {
        return
      }
      if (subscription.teardownTimer !== undefined) {
        clearTimeout(subscription.teardownTimer)
      }
      const expiresAt = Date.now() + keepAlive
      const scheduleTeardown = (waitMs: number): void => {
        const timer = setTimeout(() => {
          if (subscription.teardownTimer === timer) {
            subscription.teardownTimer = undefined
          }
          if (subscription.references !== 0 || this.#subscriptions.get(key) !== subscription) {
            return
          }
          const remaining = expiresAt - Date.now()
          if (remaining > 0) {
            scheduleTeardown(Math.min(MAX_TIMEOUT_MS, remaining))
            return
          }
          this.#abortSubscription(key)
          this.#scheduleEviction(key)
        }, waitMs)
        unrefTimer(timer)
        subscription.teardownTimer = timer
      }
      scheduleTeardown(Math.min(MAX_TIMEOUT_MS, keepAlive))
      return
    }
    this.#scheduleEviction(key)
  }

  #abortFetch(key: string): void {
    const fetch = this.#fetches.get(key)
    if (!fetch) {
      return
    }
    this.#fetches.delete(key)
    fetch.controller.abort()

    // The aborted fetch will never write a settled state, so drop the
    // in-flight marker for listeners that outlive the fetch handle, unless an
    // abort handler already started a replacement fetch that owns it now.
    if (!this.#fetches.has(key)) this.#clearFetching(key)
  }

  // Drops the in-flight marker from the shown state and from the state a
  // pending optimistic mutation would roll back to.
  #clearFetching(key: string): void {
    for (const mutation of this.#optimistic.get(key) ?? []) {
      if (mutation.previous.fetching) {
        const { fetching: _fetching, ...rest } = mutation.previous
        mutation.previous = rest as NaosResourceState<unknown, unknown>
      }
    }
    const entry = this.#entries.get(key)
    if (entry?.state.fetching) {
      const { fetching: _fetching, ...rest } = entry.state
      this.#write(key, rest as NaosResourceState<unknown, unknown>)
    }
  }

  #forgetSuperseded(key: string, record: InflightFetch<unknown>): void {
    const superseded = this.#superseded.get(key)
    if (superseded?.delete(record) && superseded.size === 0) this.#superseded.delete(key)
  }

  #committedSince(key: string, startedAt: number): boolean {
    return (this.#entries.get(key)?.lastCommit ?? 0) > startedAt
  }

  // A fetch overlapping a mutation leaves the shown data alone. Unless a
  // mutation committed since it started, its outcome becomes the base that
  // pending optimistic mutations roll back to.
  #settleOutdated(
    key: string,
    startedAt: number,
    rebase: (base: NaosResourceState<unknown, unknown>) => NaosResourceState<unknown, unknown>,
  ): void {
    const oldest = this.#optimistic.get(key)?.[0]
    if (oldest && !this.#committedSince(key, startedAt)) oldest.previous = rebase(oldest.previous)
    this.#clearFetching(key)
  }

  #abortSubscription(key: string): void {
    const subscription = this.#subscriptions.get(key)
    if (!subscription) {
      return
    }
    if (subscription.teardownTimer !== undefined) {
      clearTimeout(subscription.teardownTimer)
      subscription.teardownTimer = undefined
    }
    this.#subscriptions.delete(key)
    subscription.controller.abort()
    subscription.dispose()
  }

  #scheduleEviction(key: string): void {
    const entry = this.#entries.get(key)
    if (
      !entry ||
      entry.listeners.size > 0 ||
      entry.retains > 0 ||
      this.#fetches.has(key) ||
      this.#subscriptions.has(key)
    ) {
      return
    }

    if (this.#keepAlive === 0) {
      this.#cancelEviction(key)
      this.#optimistic.delete(key)
      this.#entries.delete(key)
      this.#restored.delete(key)
      return
    }

    if (!Number.isFinite(this.#keepAlive) || this.#evictions.has(key)) {
      return
    }

    const wasEmpty = this.#evictions.size === 0
    this.#evictions.set(key, Date.now() + this.#keepAlive)
    if (wasEmpty) {
      this.#armEvictionTimer()
    }
  }

  #cancelEviction(key: string): void {
    // The timer stays when the first deadline goes away. It then finds nothing
    // due and arms itself for the next one. Asking for the first entry here
    // would step over all the ones deleted before.
    if (this.#evictions.delete(key) && this.#evictions.size === 0) this.#clearEvictionTimer()
  }

  #clearEvictionTimer(): void {
    if (this.#evictionTimer !== undefined) {
      clearTimeout(this.#evictionTimer)
      this.#evictionTimer = undefined
    }
  }

  #armEvictionTimer(): void {
    this.#clearEvictionTimer()
    const head = this.#evictions.entries().next()
    if (head.done) {
      return
    }
    const delay = Math.min(MAX_TIMEOUT_MS, Math.max(0, head.value[1] - Date.now()))
    const timer = setTimeout(() => {
      if (this.#evictionTimer === timer) {
        this.#evictionTimer = undefined
      }
      this.#flushEvictions()
    }, delay)
    unrefTimer(timer)
    this.#evictionTimer = timer
  }

  #flushEvictions(): void {
    const now = Date.now()
    for (const [key, expiresAt] of this.#evictions) {
      if (expiresAt > now) {
        break
      }
      this.#evictions.delete(key)
      const entry = this.#entries.get(key)
      if (
        entry &&
        entry.listeners.size === 0 &&
        entry.retains === 0 &&
        !this.#fetches.has(key) &&
        !this.#subscriptions.has(key)
      ) {
        this.#optimistic.delete(key)
        this.#entries.delete(key)
        this.#restored.delete(key)
      }
    }
    if (this.#evictions.size > 0) {
      this.#armEvictionTimer()
    }
  }
}

/**
 * Process-wide cache used when a resource gets no `cache` option. Fine for
 * browser apps; resources throw if they use it while `renderApp()` runs.
 */
export const defaultNaosResourceCache = new NaosResourceCache()

// Set by `@naos-ui/router`'s renderApp while it renders: the default cache
// lives as long as the process, so a resource using it would share fetches
// and data between concurrent requests (and their users).
const ACTIVE_RENDERS = Symbol.for("@naos-ui/router.activeRenders")

function assertRequestCache(cache: NaosResourceCache): void {
  if (cache !== defaultNaosResourceCache) return
  if ((globalThis as { [ACTIVE_RENDERS]?: number })[ACTIVE_RENDERS]) {
    throw new Error(
      "A resource used the default cache while renderApp is rendering. Pass the request cache as { cache }: the default cache is shared by every request.",
    )
  }
}

/**
 * A resource on the default cache can outlive a request (one created at
 * module level, say), so every use checks for a running render, not only
 * its creation.
 */
function guardDefaultCache<Data, Error>(
  cache: NaosResourceCache,
  resource: NaosResource<Data, Error>,
): NaosResource<Data, Error> {
  if (cache !== defaultNaosResourceCache) return resource
  const guard =
    <Args extends unknown[], Result>(method: (...args: Args) => Result) =>
    (...args: Args): Result => {
      assertRequestCache(cache)
      return method(...args)
    }
  const { mutate, refetch } = resource
  return {
    ...resource,
    snapshot: guard(resource.snapshot),
    subscribe: guard(resource.subscribe),
    ...(refetch ? { refetch: guard(refetch) } : {}),
    ...(mutate ? { mutate: guard(mutate) as typeof mutate } : {}),
  }
}

/**
 * Turn a key into its stable cache key. Strings pass through; tuples and
 * objects become `~` plus a stable JSON form with sorted object keys.
 * `null`, `undefined` and `false` disable the resource.
 *
 * @example
 * ```ts
 * normalizeResourceKey(["profile", "ada"]).key // '~["profile","ada"]'
 * ```
 */
export function normalizeResourceKey<Key extends NaosResourceKey>(
  key: Key,
): NaosNormalizedResourceKey<Key> {
  if (key === null || key === undefined || key === false) {
    return { argument: key, disabled: true, key: undefined }
  }

  // Structured keys carry a "~" prefix, so a plain string key never collides
  // with one. A string that already is a normalized structured key (such as
  // `resource.key` or `convexQueryKey()`) passes through and names the same
  // entry.
  return {
    argument: key as Exclude<Key, NaosDisabledResourceKey>,
    disabled: false,
    key: typeof key === "string" ? key : `~${stableStringify(key, [])}`,
  }
}

/**
 * Create a cached, abortable, stale-while-revalidate resource. Equal keys
 * share one in-flight fetch. Lazy by default: the first `subscribe()` fetches.
 *
 * @param key - Cache key. `null`, `undefined` or `false` disables the resource.
 * @param fetcher - Loads the data; abort work on `context.signal`.
 * @example
 * ```ts
 * const user = fetchResource(["user", id], ([, id], { signal }) =>
 *   fetch(`/api/users/${id}`, { signal }).then((r) => r.json()),
 * )
 * effect(() => bindResource(user, (state) => userState.set(state)))
 * ```
 */
export function fetchResource<Data, Key extends NaosResourceKey>(
  key: Key,
  fetcher: NaosResourceFetcher<
    Data,
    Exclude<Key, NaosDisabledResourceKey> & NaosEnabledResourceKey
  >,
  options: NaosFetchResourceOptions<Data> = {},
): NaosResource<Data> {
  const normalized = normalizeResourceKey(key)
  if (normalized.disabled) {
    return disabledResource<Data>()
  }
  const cache = options.cache ?? defaultNaosResourceCache
  assertRequestCache(cache)

  const resourceKey = normalized.key
  const resourceArgument = normalized.argument as Exclude<Key, NaosDisabledResourceKey> &
    NaosEnabledResourceKey
  const releaseEntry = cache.retain(resourceKey)
  let releaseFetch: () => void = () => {}
  let started = false
  let disposed = false

  // Swaps the held fetch reference for a new one. Starting a fetch notifies
  // listeners synchronously, and a listener may re-enter (refetch, dispose);
  // keep whatever reference it acquired so none is dropped unreleased.
  function startFetch(force: boolean): Promise<Data> {
    const previous = releaseFetch
    releaseFetch = () => {}
    previous()
    // Releasing the previous fetch notifies listeners, which may dispose us.
    if (disposed) {
      return Promise.reject(new Error("Cannot refetch a disposed resource."))
    }
    started = true
    const fetch = cache.startFetch(
      resourceKey,
      resourceArgument,
      fetcher,
      force ? { ...options, staleTime: 0 } : options,
    )
    if (disposed) {
      fetch.release()
      return fetch.promise
    }
    const nested = releaseFetch
    releaseFetch = () => {
      nested()
      fetch.release()
    }
    return fetch.promise
  }

  function ensureStarted(): void {
    if (started || disposed) {
      return
    }
    void startFetch(false)
  }

  function refetch(): Promise<Data> {
    if (disposed) {
      return Promise.reject(new Error("Cannot refetch a disposed resource."))
    }
    return startFetch(true)
  }

  if (options.lazy === false) {
    ensureStarted()
  }

  return guardDefaultCache<Data, unknown>(cache, {
    key: resourceKey,
    dispose() {
      if (disposed) {
        return
      }
      disposed = true
      releaseFetch()
      releaseEntry()
    },
    mutate: ((
      next: NaosResourceMutation<Data, unknown>,
      mutateOptions?: NaosResourceMutateOptions<Data, unknown>,
    ) =>
      cache
        .mutate<Data, unknown>(
          resourceKey,
          next,
          mutateOptions as NaosResourceForeignMutateOptions<Data, unknown>,
        )
        .then(async (result) => {
          if (mutateOptions?.revalidate) {
            await refetch()
          }
          return result
        })) as NaosResource<Data>["mutate"],
    refetch,
    snapshot() {
      return cache.snapshot<Data>(resourceKey)
    },
    subscribe(callback) {
      ensureStarted()
      return cache.subscribe(resourceKey, callback)
    },
  })
}

/**
 * Binds a resource to a component lifecycle scope: subscribes, delivers the
 * current snapshot immediately, and returns the unsubscribe cleanup. Inside
 * a Naos `effect()` this follows connect/disconnect automatically:
 *
 * ```ts
 * effect(() => bindResource(tasksResource, ({ status, data }) => {
 *   loadState.set(status)
 *   tasks.set(data ?? EMPTY_TASKS)
 * }))
 * ```
 *
 * Hand `onChange` values with stable identity to state (for example the
 * snapshot's `data` reference, with a module-level constant as fallback) so
 * the runtime's equality bail-out can skip redundant flushes.
 */
export function bindResource<Data, Error = unknown>(
  resource: NaosResource<Data, Error>,
  onChange: (state: NaosResourceState<Data, Error>) => void,
): () => void
export function bindResource<Item, Error = unknown>(
  resource: NaosPaginatedResource<Item, Error>,
  onChange: (state: NaosPaginatedState<Item, Error>) => void,
): () => void
export function bindResource<Item, Error = unknown>(
  resource: NaosPagedWindowResource<Item, Error>,
  onChange: (state: NaosPagedWindowState<Item, Error>) => void,
): () => void
export function bindResource<State>(
  resource: {
    snapshot(): State
    subscribe(callback: () => void): () => void
  },
  onChange: (state: State) => void,
): () => void {
  const notify = () => onChange(resource.snapshot())
  const unsubscribe = resource.subscribe(notify)
  notify()
  return () => unsubscribe()
}

/**
 * Create a resource fed by a push source such as a WebSocket. Resources with
 * equal keys share one upstream subscription, which ends when the last of
 * them is disposed.
 *
 * @param subscriber - Starts the subscription, pushes updates through
 *   `context.next`, and returns its unsubscribe function.
 */
export function subscriptionResource<Data, Key extends NaosResourceKey, Error = unknown>(
  key: Key,
  subscriber: NaosResourceSubscriber<
    Data,
    Exclude<Key, NaosDisabledResourceKey> & NaosEnabledResourceKey,
    Error
  >,
  options: NaosSubscriptionResourceOptions<Data> = {},
): NaosResource<Data, Error> {
  const normalized = normalizeResourceKey(key)
  if (normalized.disabled) {
    return disabledResource<Data, Error>()
  }
  const cache = options.cache ?? defaultNaosResourceCache
  assertRequestCache(cache)

  const releaseEntry = cache.retain(normalized.key)
  let releaseSubscription: () => void
  try {
    releaseSubscription = cache.attachSubscription(
      normalized.key,
      normalized.argument as Exclude<Key, NaosDisabledResourceKey> & NaosEnabledResourceKey,
      subscriber,
      {
        initialData: options.initialData,
        structuralSharing: options.structuralSharing,
        subscriptionKeepAlive: options.subscriptionKeepAlive,
      },
    )
  } catch (error) {
    // No handle is returned, so nothing else could ever release the entry.
    releaseEntry()
    throw error
  }
  let disposed = false

  return guardDefaultCache<Data, Error>(cache, {
    key: normalized.key,
    dispose() {
      if (disposed) {
        return
      }
      disposed = true
      releaseSubscription()
      releaseEntry()
    },
    mutate: ((
      next: NaosResourceMutation<Data, unknown>,
      mutateOptions?: NaosResourceMutateOptions<Data, unknown>,
    ) =>
      cache.mutate<Data, unknown>(
        normalized.key,
        next,
        mutateOptions as NaosResourceForeignMutateOptions<Data, unknown>,
      )) as NaosResource<Data, Error>["mutate"],
    snapshot() {
      return cache.snapshot<Data, Error>(normalized.key)
    },
    subscribe(callback) {
      return cache.subscribe(normalized.key, callback)
    },
  })
}

function disabledResource<Data, Error = unknown>(): NaosResource<Data, Error> {
  return {
    key: undefined,
    dispose() {},
    snapshot() {
      return { status: "pending" }
    },
    subscribe() {
      return () => {}
    },
  }
}

function once(callback: () => void): () => void {
  let called = false
  return () => {
    if (called) {
      return
    }
    called = true
    callback()
  }
}

function stateData<Data>(state: NaosResourceState<Data>): Data | undefined {
  return state.data
}

function statesEqual<Data, Error>(
  prev: NaosResourceState<Data, Error>,
  next: NaosResourceState<Data, Error>,
): boolean {
  return (
    prev.status === next.status &&
    prev.stale === next.stale &&
    prev.fetching === next.fetching &&
    Object.is(prev.error, next.error) &&
    Object.is(prev.data, next.data)
  )
}

function unrefTimer(timer: ReturnType<typeof setTimeout>): void {
  const candidate = timer as unknown as { unref?: () => void }
  if (typeof candidate.unref === "function") {
    candidate.unref()
  }
}

function stableStringify(value: unknown, ancestors: object[]): string {
  if (typeof value === "function" || typeof value === "symbol") {
    throw new TypeError("NaosResource keys must be JSON-serializable values.")
  }

  // BigInts (Convex int64, for example) key by their value; JSON output never
  // contains the "n" suffix, so 5n stays apart from 5 and "5".
  if (typeof value === "bigint") {
    return `${value}n`
  }

  if (value === undefined) {
    return "undefined"
  }

  // JSON writes NaN and the infinities as null; these spellings never occur
  // in JSON output, so they stay apart from null and from each other.
  if (typeof value === "number" && !Number.isFinite(value)) {
    return String(value)
  }

  if (value === null || typeof value !== "object") {
    // JSON drops the sign of -0, which some backends (Convex) keep apart.
    return Object.is(value, -0) ? "-0" : JSON.stringify(value)
  }

  if (value instanceof Date) {
    if (!Number.isFinite(value.getTime()))
      throw new TypeError("NaosResource keys must contain valid dates.")
    return `Date(${JSON.stringify(value.toISOString())})`
  }

  if (
    Object.getOwnPropertySymbols(value).some((symbol) =>
      Object.prototype.propertyIsEnumerable.call(value, symbol),
    )
  ) {
    throw new TypeError("NaosResource keys must not contain symbol-keyed properties.")
  }

  // Binary data (Convex bytes, for example) keys by its type and contents.
  if (isBinary(value)) {
    const bytes = ArrayBuffer.isView(value)
      ? new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
      : new Uint8Array(value)
    const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")
    return `${binaryType(value)}(${hex})`
  }

  if (!Array.isArray(value) && !isPlainObject(value)) {
    throw new TypeError(
      "NaosResource keys must contain only arrays, dates, binary data, and plain objects, not Map, Set, or class instances.",
    )
  }

  if (ancestors.includes(value)) {
    throw new TypeError("NaosResource keys must not contain cycles.")
  }

  ancestors.push(value)
  try {
    if (Array.isArray(value)) {
      // Array.from visits holes as undefined, so [] and [,] stay apart.
      return `[${Array.from(value, (item) => stableStringify(item, ancestors)).join(",")}]`
    }

    const record = value as Record<string, unknown>
    return `{${Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableStringify(record[key], ancestors)}`)
      .join(",")}}`
  } finally {
    ancestors.pop()
  }
}

const typedArrayTag = Object.getOwnPropertyDescriptor(
  Object.getPrototypeOf(Uint8Array.prototype) as object,
  Symbol.toStringTag,
)?.get
const arrayBufferByteLength = Object.getOwnPropertyDescriptor(
  ArrayBuffer.prototype,
  "byteLength",
)?.get

// The checks use built-in internal-slot accessors, which work across realms
// (iframes) and can't be spoofed by a toStringTag or a changed prototype.
function isBinary(value: object): value is ArrayBuffer | ArrayBufferView {
  if (ArrayBuffer.isView(value)) return true
  if (Array.isArray(value)) return false
  // The accessor for an ArrayBuffer throws for everything else, which is slow.
  // An ordinary object with keys goes without it. A buffer only looks like one
  // if someone gave it both the prototype and a property of a plain object.
  if (Object.getPrototypeOf(value) === Object.prototype && Object.keys(value).length > 0) {
    return false
  }
  return isArrayBuffer(value)
}

// The byteLength getter throws for anything but an ArrayBuffer, from any realm.
function isArrayBuffer(value: object): value is ArrayBuffer {
  if (!arrayBufferByteLength) return value instanceof ArrayBuffer
  try {
    arrayBufferByteLength.call(value)
    return true
  } catch {
    return false
  }
}

// %TypedArray%.prototype[Symbol.toStringTag] returns the concrete type for
// typed arrays from any realm and undefined for everything else (DataView).
function binaryType(value: ArrayBuffer | ArrayBufferView): string {
  if (isArrayBuffer(value)) return "ArrayBuffer"
  return (typedArrayTag?.call(value) as string | undefined) ?? "DataView"
}
