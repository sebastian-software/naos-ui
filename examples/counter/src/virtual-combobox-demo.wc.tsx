import { computed, effect, host, state, type ComponentOptions } from "@naos-ui/core"
import { bindResource } from "@naos-ui/data"
import type { NaosComboboxElement } from "@naos-ui/primitives/combobox"
import css from "./virtual-combobox-demo.wc.css?inline"
import {
  EMPTY_CITY_ITEMS,
  getAsyncCityResource,
  renderHighlightedCity,
  type AsyncCityItem,
} from "./virtual-combobox-data.js"

export const options = {
  styles: [css],
} satisfies ComponentOptions

export function VirtualCombobox() {
  const query = state("")
  const selected = state("")
  const items = state<readonly AsyncCityItem[]>(EMPTY_CITY_ITEMS)
  const totalCount = state(0)
  const hasMore = state(false)
  const loading = state(false)
  const renderer = computed(() => renderHighlightedCity(query()))

  effect(() =>
    bindResource(getAsyncCityResource(query()), (snap) => {
      items.set(snap.items)
      totalCount.set(snap.totalCount ?? snap.items.length)
      hasMore.set(snap.hasMore)
      loading.set(snap.fetching || snap.fetchingMore)
    }),
  )

  effect(() => {
    const el = host().root.querySelector<NaosComboboxElement>("naos-combobox")
    if (!el) return
    el.label = "Async city search (server-paged + renderItem)"
    el.placeholder = "Type e.g. Neo, Kobe, Europe…"
    el.items = items()
    el.virtual = { size: 40, overscan: 4 }
    el.filter = false
    el.loading = loading()
    el.hasMore = hasMore()
    el.renderItem = renderer()
  })

  return (
    <div class="panel">
      <naos-combobox
        onNaosInput={(event) => {
          const detail = (event as CustomEvent<{ inputValue: string }>).detail
          query.set(detail.inputValue)
        }}
        onNaosChange={(event) => {
          const detail = (event as CustomEvent<{ value: string }>).detail
          selected.set(detail.value)
        }}
        onNaosLoadMore={() => {
          void getAsyncCityResource(query()).loadMore()
        }}
      />
      <div class="meta">
        <span>
          Loaded: <strong data-city-loaded>{items().length}</strong> /{" "}
          <strong data-city-total>{totalCount()}</strong>
        </span>
        <span>
          Selected: <strong data-city-selected>{selected() || "none"}</strong>
        </span>
      </div>
    </div>
  )
}
