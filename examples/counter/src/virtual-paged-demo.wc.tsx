import { For, effect, host, state, type ComponentOptions, type VirtualRange } from "@naos-ui/core"
import { bindResource } from "@naos-ui/data"
import css from "./virtual-paged-demo.wc.css?inline"
import { readVirtualHandle } from "./virtual-demo-data.js"
import {
  EMPTY_PAGED_ITEMS,
  getPagedFeedResource,
  type PagedFeedItem,
  type PagedTopic,
} from "./virtual-paged-data.js"

export const options = {
  styles: [css],
} satisfies ComponentOptions

export function VirtualPaged() {
  const topic = state<PagedTopic>("all")
  const items = state<readonly PagedFeedItem[]>(EMPTY_PAGED_ITEMS)
  const totalCount = state(0)
  const hasMore = state(false)
  const fetchingMore = state(false)

  effect(() =>
    bindResource(getPagedFeedResource(topic()), (snap) => {
      items.set(snap.items)
      totalCount.set(snap.totalCount ?? snap.items.length)
      hasMore.set(snap.hasMore)
      fetchingMore.set(snap.fetching || snap.fetchingMore)
    }),
  )

  return (
    <div class="panel">
      <div class="toolbar">
        <div class="group" role="group" aria-label="Filter paged feed">
          <button
            type="button"
            data-topic-btn="all"
            aria-pressed={topic() === "all"}
            onClick={() => {
              topic.set("all")
              readVirtualHandle(host().element)?.scrollToIndex(0, { align: "start" })
            }}
          >
            All
          </button>
          <button
            type="button"
            data-topic-btn="deploy"
            aria-pressed={topic() === "deploy"}
            onClick={() => {
              topic.set("deploy")
              readVirtualHandle(host().element)?.scrollToIndex(0, { align: "start" })
            }}
          >
            Deploy
          </button>
          <button
            type="button"
            data-topic-btn="security"
            aria-pressed={topic() === "security"}
            onClick={() => {
              topic.set("security")
              readVirtualHandle(host().element)?.scrollToIndex(0, { align: "start" })
            }}
          >
            Security
          </button>
        </div>

        <span class="status" role="status">
          Loaded <strong data-loaded-count>{items().length}</strong> /{" "}
          <strong data-total-count>{totalCount()}</strong>
          {fetchingMore() ? " · loading…" : hasMore() ? " · scroll for more" : " · end"}
        </span>
      </div>

      <ul
        part="viewport"
        role="list"
        aria-label="Cursor-paged virtualized feed"
        aria-busy={fetchingMore()}
      >
        <For
          each={items()}
          virtual={{
            size: 38,
            overscan: 4,
            scroller: "self",
            onRangeChange: ({ end, count }: VirtualRange) => {
              if (count > 0 && hasMore() && end >= count - 6) {
                void getPagedFeedResource(topic()).loadMore()
              }
            },
          }}
        >
          {(entry) => (
            <li key={entry.id} data-entry-id={entry.id} data-entry-topic={entry.topic}>
              <span class="entry-id">#{entry.seq}</span>
              <span class="entry-title">{entry.title}</span>
              <span class="entry-topic" data-topic={entry.topic}>
                {entry.topic}
              </span>
            </li>
          )}
        </For>
      </ul>
    </div>
  )
}
