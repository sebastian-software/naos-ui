# Data Resources

`@naos-ui/data` is an optional package for loading remote data in Naos and
plain Custom Element applications. It keeps data fetching outside
`@naos-ui/runtime`, `@naos-ui/primitives`, and the compiler while giving components
a normalized state shape for pending, success, and error states.

The base package supports two source types:

* `fetchResource()` for pull-based HTTP or service-client requests.
* `subscriptionResource()` for push-based sources such as WebSockets, database
  subscriptions, including provider adapters such as `@naos-ui/data-convex`.

The package is inspired by SWR's key, cache, revalidation, and mutate model,
but it does not depend on SWR or React.

## Public API Naming

Public data and provider-adapter types use the `Naos` prefix, including
`NaosResource`, `NaosResourceState`, `NaosResourceCache`, and
`NaosConvexQueryClient`. Package-scoped functions remain concise verbs such as
`fetchResource()` and `convexResource()`. The shared cache value is named
`defaultNaosResourceCache`.

## Adapter Modularity

`@naos-ui/data` must stay backend-neutral. It should not depend on Convex,
Firebase, Supabase, SWR, React, or any other data provider package. Apps that
only need `fetchResource()` should not install backend clients or pay their
bundle cost.

Provider integrations live in separate optional packages, such as
`@naos-ui/data-convex`, or in app code built on top of `subscriptionResource()`.
Those adapters can depend on their provider SDKs while keeping the generic
resource package small and usable for fetch-only applications.

## NaosResource State

Every resource exposes the same shape:

```ts
type NaosResourceState<Data, Error = unknown> =
  | { status: "pending"; data?: Data; stale?: boolean; fetching?: boolean }
  | { status: "success"; data: Data; stale?: boolean; fetching?: boolean }
  | { status: "error"; data?: Data; error: Error; stale?: boolean; fetching?: boolean }
```

`fetching` is `true` while a request for the key is in flight — including
background revalidation of stale data — so spinner-on-refetch UI does not have
to infer it from `stale` alone.

Use `snapshot()` to read the current state and `subscribe()` to receive change
notifications. Naos component integration should subscribe for the element
instance lifetime and schedule host updates from the subscription callback.

Calling a resource's idempotent `dispose()` permanently releases the resource
handle. The callback returned by `subscribe()` releases only that subscription.
Fetchers receive a caller-owned `AbortSignal` for asynchronous cancellation;
they do not dispose the resource itself.

## Fetch

Use `fetchResource()` for ordinary HTTP data, static JSON, asset metadata,
third-party APIs, or app service clients.

```ts
import { fetchResource } from "@naos-ui/data"

type Profile = { id: string; name: string }
const userId = "ada"

const profile = fetchResource(["profile", userId], async ([, id], { signal }) => {
  const response = await fetch(`/api/profile/${id}`, { signal })
  if (!response.ok) {
    throw new Error(`Profile request failed: ${response.status}`)
  }
  return response.json() as Promise<Profile>
})
```

Fetch resources:

* accept string, tuple, or object keys;
* treat `null`, `undefined`, and `false` keys as disabled;
* build tuple and object keys from strings, numbers (including `NaN`, the
  infinities and `-0`), booleans, `null`, `undefined`, valid `Date`s, binary
  data (`ArrayBuffer` and typed arrays, keyed by type and contents), arrays,
  and plain objects; anything else (`Map`, `Set`, class instances,
  symbol-keyed properties, cycles) throws a `TypeError` instead of silently
  sharing a cache entry with another key;
* are **lazy by default**: the first fetch starts on the first `subscribe()`
  (or an explicit `refetch()`), so constructing a resource that is never used
  issues no request — pass `lazy: false` to fetch eagerly at creation;
* pass an `AbortSignal` to the fetcher;
* abort when the final resource instance is disposed;
* dedupe equivalent in-flight keys;
* keep cached data as `stale` while revalidating and expose `fetching`;
* fetch again whenever a resource starts, unless its `staleTime` says that the
  cached data is still fresh (see [Fresh Data](#fresh-data));
* retry failed fetches when configured (`retry: { attempts, delay }`, where
  `delay` is milliseconds or a function of the 1-based attempt). `attempts`
  that isn't a non-negative number means no retries; `Infinity` retries until
  the resource is released, backing off from one second to 30 seconds unless
  a `delay` is given, and never retries without yielding to the event loop;
* expose `refetch()`;
* expose `mutate()` for cache updates and optimistic rollback. A fetch that
  overlaps a mutation never overwrites the optimistic or mutated data: while
  the mutation is pending, the fetch result becomes what a failed optimistic
  mutation rolls back to, and once a mutation committed, an older fetch result
  is dropped. A mutation result is dropped when a later mutation already
  committed or the key was deleted in the meantime; while a later optimistic
  mutation is still pending, the result becomes what that one rolls back to.

### Fresh Data

By default a resource shows cached data at once and fetches it again when it
starts. A component that creates its resource when it mounts therefore sends a
request every time it opens, and updates twice for data that is usually the
same. `staleTime` is the time in milliseconds during which loaded data is good
enough:

```ts
import { NaosResourceCache, fetchResource } from "@naos-ui/data"

const cache = new NaosResourceCache({ staleTime: 30_000 })

const countries = fetchResource(
  "countries",
  async (): Promise<string[]> => (await fetch("/api/countries")).json(),
  { cache, staleTime: Number.POSITIVE_INFINITY },
)
```

* A resource uses its own `staleTime`, or else the one of its cache. `0` always
  fetches, `Number.POSITIVE_INFINITY` reuses loaded data of any age.
* The time starts when data arrives: from a fetch, a subscription, `cache.set()`
  or a mutation result. `initialData` and `optimisticData` don't count as
  loaded. When an optimistic mutation rolls back, the data is as old as it was.
* A mutation that keeps its result out of the cache (`populateCache: false`)
  makes the data stale. So do a failed or aborted fetch and `cache.set()` with
  `stale: true`.
* It's checked when a resource starts. Nothing fetches on its own once the time
  is over, and `refetch()` always fetches.
* Entries from `cache.hydrate()` are loaded at that moment. Without a
  `staleTime` they are reused as long as nothing replaces them.

## Component Lifecycle Binding

`bindResource(resource, onChange)` subscribes, delivers the current snapshot
immediately, and returns the unsubscribe cleanup. Inside a Naos `effect()`
this follows the element's connect/disconnect lifecycle automatically, and the
subscription starts a lazy resource's first fetch:

```ts snippet
import { bindResource } from "@naos-ui/data"
import { EMPTY_TASKS, tasksResource } from "./resources.ts"

effect(() =>
  bindResource(tasksResource, ({ status, data }) => {
    loadState.set(status)
    tasks.set(data ?? EMPTY_TASKS)
  })
)
```

Hand `onChange` values with stable identity to state — the snapshot's `data`
reference plus module-level fallback constants — so the runtime's `Object.is`
bail-out can skip redundant flushes. A fresh array or object on every call
would re-trigger the flush loop instead.

## Paginated Resources

Use `paginatedResource()` for cursor-based infinite scrolling and bidirectional
feeds (such as search results, activity timelines, or chat history prepends).
It follows the same key normalization, disabled-key, lazy-by-default, retry,
`AbortSignal`, and `bindResource()` conventions as `fetchResource()`.

Unlike `fetchResource()`, `paginatedResource()` and `pagedWindowResource()`
keep their pages in their own state, not in `NaosResourceCache`. Their keys
only identify the resource (and disable it when falsy): two resources with the
same key fetch independently, don't share pages, and can't be hydrated from a
cache. They take no `cache` option.

```ts
import { paginatedResource } from "@naos-ui/data"

type EventItem = { id: string; title: string }
const topic = "releases"

const feed = paginatedResource(
  ["events", topic],
  async ([, currentTopic], { cursor, direction, signal }) => {
    const res = await fetch(
      `/api/events?topic=${encodeURIComponent(currentTopic)}&cursor=${cursor ?? ""}&dir=${direction}`,
      { signal },
    )
    return res.json() as Promise<{
      items: EventItem[]
      nextCursor?: string | null
      prevCursor?: string | null
      totalCount?: number
    }>
  },
  { dedupeBy: (item) => item.id, debounce: 150 },
)
```

Pair `paginatedResource()` with `<For virtual={{ size: 38, onRangeChange }}>` so
scrolling near the end triggers `feed.loadMore()` explicitly, keeping fetching
logic completely outside `@naos-ui/virtual`. `feed.loadPrevious()` prepends
older history, and the list keeps the rows on screen where they are. Use
`anchor: "end"` for such a feed, so this also holds for a reader who has
scrolled all the way up. The
[virtualization guide](../sites/docs/app/routes/guide/virtualization.mdx#changes-above-the-reader)
has the exact rules.

## Sparse Windowed Paging

Use `pagedWindowResource()` for server-backed tables and grids with a known
`totalCount` where users jump to arbitrary offsets (e.g., dragging a scrollbar
straight to row 34,000 out of 50,000):

```ts
import { pagedWindowResource } from "@naos-ui/data"

type OrderRow = { id: string; total: number }
const sortKey = "createdAt"

const table = pagedWindowResource(
  ["orders", sortKey],
  async ([, sort], { offset, limit, signal }) => {
    const res = await fetch(`/api/orders?sort=${sort}&offset=${offset}&limit=${limit}`, { signal })
    return res.json() as Promise<{ items: OrderRow[]; totalCount?: number }>
  },
  { totalCount: 50_000, pageSize: 100, prefetchPages: 1, maxCachedPages: 20, debounce: 50 },
)
```

Pass the visible `{ start, end }` into `table.setRange({ start, end })`, for
example from `<For virtual={{ onRangeChange }}>`. In-flight pages
outside the active window + prefetch band are aborted immediately via
`AbortSignal`, memory stays bounded by an LRU page cache that protects the
active window and its prefetch band.

`snapshot().rows` is an array of all `totalCount` rows. A loaded row is
`{ kind: "item", index, item }`, any other `{ kind: "placeholder", index }`. The
rows are created when they are read, so it costs nothing to have 50,000 of them,
and `<For virtual>` can take the array as it is:

```tsx
import { For, effect, state } from "@naos-ui/core"
import { bindResource, pagedWindowResource, type NaosPagedWindowRow } from "@naos-ui/data"

type OrderRow = { id: string; title: string }

const table = pagedWindowResource<OrderRow, readonly [string]>(
  ["orders"] as const,
  async (_key, { offset, limit, signal }) => {
    const res = await fetch(`/api/orders?offset=${offset}&limit=${limit}`, { signal })
    return res.json() as Promise<{ items: OrderRow[]; totalCount?: number }>
  },
  { totalCount: 50_000, pageSize: 100, prefetchPages: 1, maxCachedPages: 20, debounce: 50 },
)

export function OrdersTable() {
  const rows = state<readonly NaosPagedWindowRow<OrderRow>[]>(table.snapshot().rows)
  effect(() => bindResource(table, (snap) => rows.set(snap.rows)))

  return (
    <ul>
      <For
        each={rows()}
        virtual={{
          size: 38,
          overscan: 4,
          scroller: "self",
          onRangeChange: ({ start, end }) => table.setRange({ start, end }),
        }}
      >
        {(row) => (
          <li key={row.index}>
            {row.kind === "item" ? row.item.title : `Loading #${row.index + 1}…`}
          </li>
        )}
      </For>
    </ul>
  )
}
```

`examples/counter/src/virtual-window-demo.wc.tsx` has the full component.

`rows` is the same array until a page loads, changes or is dropped, so a new
range or a starting fetch doesn't render the list again. It never changes
itself: an older array still shows what it did. Methods such as `map()` and
`filter()` work, but they read all `totalCount` rows, and so do `Object.keys()`
and test matchers such as `toEqual()`. Use `rows.slice(start, end)` to get a part
of them.

The array creates its rows when they are read. That's why `structuredClone()` and
`postMessage()` refuse it, `Object.freeze()` throws, and the console shows it as
empty. Take a `slice()` for these as well.

Key the rows by `index`, as above. With another key, the list searches all
`totalCount` rows when the focused row is no longer at its old position.

`refetch()` reloads the pages in the active window and its prefetch band, and
drops the others. `invalidatePage(pageIndex)` reloads one page, or drops it if
it's outside the band. Dropped pages load again once they're needed. The rows in
view stay until the new ones arrive, also if that fails, and `fetchingPages`
lists the pages that are on their way. Rows whose data didn't change stay the
same objects, so the list only updates the others.

A page result's `totalCount` updates the count. When it grows, pages that were
cut short by the old count are fetched again and the range widens back to what
was last requested. Pass `totalCount: 0` when the count is unknown (or the list
is empty for now): the resource fetches page 0 to discover it, and `refetch()`
probes again later. Return `totalCount` from that fetch; without it the length
of page 0 becomes the count. When the count shrinks below the requested range,
the last page stays loaded so a growing count is noticed.

Failures are tracked per page. `snapshot().failedPages` lists the pages whose
last fetch failed, `status` stays `"error"` and `error` holds the most recent
failure until those pages load, also while `refetch()` retries them. Failed
pages still in the band are retried on the next `setRange()` or `refetch()`; a
failure is dropped once its page leaves the band.

## Subscriptions

Use `subscriptionResource()` when data arrives from a push source.

```ts
import { subscriptionResource } from "@naos-ui/data"

type Message = { id: string; text: string }
const channel = "general"

const messages = subscriptionResource(["messages", channel], ([, name], { next, signal }) => {
  const socket = new WebSocket(`/api/messages?channel=${name}`)

  socket.addEventListener("message", (event) => {
    next(null, JSON.parse(event.data) as Message[])
  })

  signal.addEventListener("abort", () => socket.close(), { once: true })

  return () => socket.close()
})
```

Equivalent subscription keys are ref-counted. Multiple resources with the same
key share one upstream subscription, and the upstream disposer runs after the
last consumer is disposed.

## Cache Lifetime and Eviction

Cache entries are ref-counted. An entry counts as idle once it has no
subscribed listeners, no in-flight fetch, and no active upstream subscription.
Idle entries are evicted after a configurable keep-alive window so that quick
back-navigation still hits the cache while long-lived apps do not accumulate
one entry per visited key forever.

```ts
import { NaosResourceCache } from "@naos-ui/data"

const cache = new NaosResourceCache({ keepAlive: 60_000 })
```

* `keepAlive` is the idle time in milliseconds before eviction. The default is
  five minutes, `0` evicts immediately, and `Number.POSITIVE_INFINITY` disables
  eviction entirely. The shared `defaultNaosResourceCache` uses the default
  window.
* Subscribing to a key or fetching it within the window cancels the pending
  eviction. Writing to an idle key with `cache.set()` starts the window over.
* Every resource handle retains its entry for the handle's lifetime:
  `fetchResource()` and `subscriptionResource()` call `cache.retain(key)` on
  creation and release it in `dispose()`, so sharing a key across resources
  never evicts data while another handle is still alive. Direct cache users can
  call `retain()` themselves; it returns an idempotent release function.
* `cache.delete(key)` drops the cached state for one normalized key and aborts
  its in-flight fetch and upstream subscription. If listeners are still
  subscribed, the key resets to `pending` and they are notified; the entry is
  evicted once the last listener unsubscribes.
* `cache.clear()` applies the same semantics to every key.
* `delete()` and `clear()` are meant for data no live resource uses, such as
  on sign-out after the views unmounted. They don't restart anything: a live
  `fetchResource()` stays `pending` until you call its `refetch()`, and a live
  `subscriptionResource()` receives no more pushes until you dispose it and
  create a new one.

## Convex Adapter

Convex support lives in `@naos-ui/data-convex`, not inside `@naos-ui/data` itself.
It is a thin adapter over Convex's existing JavaScript browser client APIs, not
a fork. The package declares `convex` as a peer dependency so fetch-only apps do
not install or bundle Convex.

```ts ignore
import { ConvexClient } from "convex/browser"
import { convexMutation, convexResource } from "@naos-ui/data-convex"
import { api } from "../convex/_generated/api"

const convex = new ConvexClient(import.meta.env.VITE_CONVEX_URL)

const tasks = convexResource(convex, api.tasks.list, { projectId })
const createTask = convexMutation(convex, api.tasks.create)
```

The adapter uses the same `NaosResourceState` contract as `fetchResource()` and
`subscriptionResource()`, while leaving Convex client creation and auth
configuration to the app.

## One Mutation Model

Optimistic updates work the same way for fetch and Convex resources: both
route through `cache.mutate()`. For Convex, pass an `optimistic` config to
`convexMutation` — the optimistic value is visible immediately, rolled back
when the mutation rejects, and reconciled by the live query subscription when
the authoritative result arrives (`populateCache` stays off because the
subscription owns the query payload):

```ts ignore
const createTask = convexMutation(convex, api.tasks.create, {
  optimistic: {
    key: ["convex", "tasks:list", { projectId }],
    optimisticData: (current, args) => [...(current ?? []), args.draft],
  },
})
```

Without `optimistic`, `convexMutation` stays a plain passthrough to
`client.mutation(...)`.

Query keys name the function and its arguments, not the client, and
`convexConnectionResource()` uses the fixed key `"convex:connection"`. An app
with more than one `ConvexClient` gives each client its own
`NaosResourceCache` (the `cache` option of the resources and of
`optimistic`); otherwise resources of the second client share the first
client's entries and show its data.

## DSD and Hydration

The first slice is client-side dynamic data. Static Declarative Shadow DOM
output should render the component's pending or fallback UI unless the app
provides initial data. Full async DSD, streaming, and Suspense-like behavior are
separate compiler/runtime design work.
