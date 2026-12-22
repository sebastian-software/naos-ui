import {
  pagedWindowResource,
  type NaosPagedWindowPageResult,
  type NaosPagedWindowResource,
  type NaosPagedWindowRow,
  type NaosPagedWindowState,
} from "@naos-ui/data"

export type WindowSort = "newest" | "priority"

export type WindowOrderItem = {
  readonly id: string
  readonly seq: number
  readonly title: string
  readonly region: string
}

export const WINDOW_TOTAL_COUNT = 50_000
export const WINDOW_PAGE_SIZE = 100

const REGIONS = ["eu-central", "us-east", "ap-northeast", "sa-east"] as const
const PREFIXES: Record<WindowSort, readonly string[]> = {
  newest: ["Order", "Shipment", "Invoice", "Settlement"],
  priority: ["P0 Escalation", "P1 Incident", "P2 Audit", "P3 Follow-up"],
}

const pagedWindowViews = new WeakMap<
  NaosPagedWindowState<unknown>,
  readonly NaosPagedWindowRow<unknown>[]
>()

/**
 * Exposes a `NaosPagedWindowState` as a sparse `readonly NaosPagedWindowRow<Item>[]`
 * for `<For virtual>` without allocating a dense `totalCount`-length array.
 *
 * `Array.isArray(proxy)` is `true` for a `Proxy` targeting `[]`, so `<For virtual>`
 * reads only `.length` and `[index]` for indices in the active visible window.
 * Views are memoized per snapshot object so re-running `bindResource` with an
 * unchanged snapshot keeps referential stability for `state.set()`.
 */
export function createPagedWindowView<Item>(
  snapshot: NaosPagedWindowState<Item>,
): readonly NaosPagedWindowRow<Item>[] {
  const existing = pagedWindowViews.get(snapshot as NaosPagedWindowState<unknown>)
  if (existing) {
    return existing as readonly NaosPagedWindowRow<Item>[]
  }
  const cache = new Map<number, NaosPagedWindowRow<Item>>()
  const view = new Proxy<NaosPagedWindowRow<Item>[]>([], {
    get(target, prop, receiver) {
      if (prop === "length") return snapshot.totalCount
      if (typeof prop === "string" && /^\d+$/u.test(prop)) {
        const index = Number(prop)
        let row = cache.get(index)
        if (!row) {
          row = snapshot.rowAt(index)
          cache.set(index, row)
        }
        return row
      }
      return Reflect.get(target, prop, receiver)
    },
  })
  pagedWindowViews.set(snapshot as NaosPagedWindowState<unknown>, view)
  return view
}

export type WindowFeedHandle = {
  readonly resource: NaosPagedWindowResource<WindowOrderItem>
  readonly fetchedPages: () => number
}

const windowHandles = new Map<WindowSort, WindowFeedHandle>()

export function getPagedWindowHandle(sort: WindowSort): WindowFeedHandle {
  let handle = windowHandles.get(sort)
  if (!handle) {
    handle = createPagedWindowHandle(sort)
    windowHandles.set(sort, handle)
  }
  return handle
}

export function createPagedWindowHandle(sort: WindowSort): WindowFeedHandle {
  let fetchCount = 0
  const resource = pagedWindowResource<WindowOrderItem, readonly [string, WindowSort]>(
    ["virtual-window-demo", sort] as const,
    ([, currentSort], { offset, limit, pageIndex, signal }) =>
      new Promise<NaosPagedWindowPageResult<WindowOrderItem>>((resolve, reject) => {
        const timer = setTimeout(() => {
          signal.removeEventListener("abort", onAbort)
          fetchCount += 1
          const pool = PREFIXES[currentSort]
          const items: WindowOrderItem[] = Array.from({ length: limit }, (_, idx) => {
            const seq = offset + idx + 1
            const prefix = pool[(seq - 1) % pool.length] ?? pool[0]!
            const region = REGIONS[(seq - 1) % REGIONS.length] ?? REGIONS[0]!
            return {
              id: `${currentSort}-${seq}`,
              seq,
              title: `${prefix} #${seq} (page ${pageIndex + 1})`,
              region,
            }
          })
          resolve({ items, totalCount: WINDOW_TOTAL_COUNT })
        }, 20)
        const onAbort = () => {
          clearTimeout(timer)
          reject(new DOMException("Aborted", "AbortError"))
        }
        if (signal.aborted) {
          onAbort()
          return
        }
        signal.addEventListener("abort", onAbort, { once: true })
      }),
    {
      totalCount: WINDOW_TOTAL_COUNT,
      pageSize: WINDOW_PAGE_SIZE,
      prefetchPages: 1,
      maxCachedPages: 8,
    },
  )

  return {
    resource,
    fetchedPages: () => fetchCount,
  }
}
