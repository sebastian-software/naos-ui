import { For, effect, host, state, type ComponentOptions, type VirtualRange } from "@naos-ui/core"
import { bindResource, type NaosPagedWindowRow } from "@naos-ui/data"
import css from "./virtual-window-demo.wc.css?inline"
import { readVirtualHandle } from "./virtual-demo-data.js"
import {
  WINDOW_TOTAL_COUNT,
  createPagedWindowView,
  getPagedWindowHandle,
  type WindowOrderItem,
  type WindowSort,
} from "./virtual-window-data.js"

export const options = {
  styles: [css],
} satisfies ComponentOptions

export function VirtualWindow() {
  const sort = state<WindowSort>("newest")
  const rows = state<readonly NaosPagedWindowRow<WindowOrderItem>[]>(
    createPagedWindowView(getPagedWindowHandle("newest").resource.snapshot()),
  )
  const totalCount = state(WINDOW_TOTAL_COUNT)
  const cachedPages = state(0)
  const fetchedPages = state(0)
  const fetching = state(false)

  effect(() => {
    const handle = getPagedWindowHandle(sort())
    return bindResource(handle.resource, (snap) => {
      rows.set(createPagedWindowView(snap))
      totalCount.set(snap.totalCount)
      cachedPages.set(snap.loadedPageCount)
      fetchedPages.set(handle.fetchedPages())
      fetching.set(snap.fetchingPages.length > 0)
    })
  })

  return (
    <div class="panel">
      <div class="toolbar">
        <div class="group" role="group" aria-label="Sort sparse paged window">
          <button
            type="button"
            data-sort-btn="newest"
            aria-pressed={sort() === "newest"}
            onClick={() => {
              sort.set("newest")
              readVirtualHandle(host().element)?.scrollToIndex(0, { align: "start" })
            }}
          >
            Newest
          </button>
          <button
            type="button"
            data-sort-btn="priority"
            aria-pressed={sort() === "priority"}
            onClick={() => {
              sort.set("priority")
              readVirtualHandle(host().element)?.scrollToIndex(0, { align: "start" })
            }}
          >
            Priority
          </button>
        </div>

        <div class="group" role="group" aria-label="Jump to sparse offset">
          <button
            type="button"
            data-window-jump="start"
            onClick={() => readVirtualHandle(host().element)?.scrollToIndex(0, { align: "start" })}
          >
            #1
          </button>
          <button
            type="button"
            data-window-jump="middle"
            onClick={() =>
              readVirtualHandle(host().element)?.scrollToIndex(24_999, { align: "start" })
            }
          >
            #25,000
          </button>
          <button
            type="button"
            data-window-jump="end"
            onClick={() =>
              readVirtualHandle(host().element)?.scrollToIndex(49_949, { align: "start" })
            }
          >
            #49,950
          </button>
        </div>
      </div>

      <div class="status" role="status">
        Total <strong data-window-total>{totalCount().toLocaleString("en-US")}</strong> · Cached
        pages <strong data-window-cached-pages>{cachedPages()}</strong> · Fetched{" "}
        <strong data-window-fetched-pages>{fetchedPages()}</strong>
        {fetching() ? " · loading…" : ""}
      </div>

      <ul
        part="viewport"
        role="list"
        aria-label="Sparse offset-paged virtualized window"
        aria-busy={fetching()}
      >
        <For
          each={rows()}
          virtual={{
            size: 38,
            overscan: 4,
            scroller: "self",
            onRangeChange: ({ start, end }: VirtualRange) => {
              getPagedWindowHandle(sort()).resource.setRange({ start, end })
            },
          }}
        >
          {(row) => (
            <li key={row.index} data-row-index={row.index} data-row-kind={row.kind}>
              <span class="entry-id">#{row.index + 1}</span>
              <span class="entry-title">
                {row.kind === "item" ? row.item.title : `Loading row #${row.index + 1}…`}
              </span>
              <span class="entry-region">{row.kind === "item" ? row.item.region : "—"}</span>
            </li>
          )}
        </For>
      </ul>
    </div>
  )
}
