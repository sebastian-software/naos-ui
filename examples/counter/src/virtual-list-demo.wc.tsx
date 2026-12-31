import {
  For,
  computed,
  effect,
  host,
  state,
  type ComponentOptions,
  type VirtualListHandle,
} from "@naos-ui/core"
import css from "./virtual-list-demo.wc.css?inline"
import { filterVirtualRows, type VirtualRowFilter } from "./virtual-demo-data.js"

export const options = {
  styles: [css],
} satisfies ComponentOptions

export function VirtualList() {
  const filter = state<VirtualRowFilter>("all")
  const selected = state(-1)
  const rows = computed(() => filterVirtualRows(filter()))
  const isSelected = (id: number) => selected() === id
  let list = null as VirtualListHandle | null

  effect(() => {
    const { element } = host()
    const root = element.shadowRoot
    const viewport = root?.querySelector("ul[part='viewport']")
    const mountedOutput = root?.querySelector("[data-mounted-count]")
    if (!viewport || !mountedOutput) return

    const syncMounted = () => {
      mountedOutput.textContent = String(viewport.querySelectorAll("li[role='option']").length)
    }

    syncMounted()
    const observer = new MutationObserver(syncMounted)
    observer.observe(viewport, { childList: true })
    return () => observer.disconnect()
  })

  return (
    <div class="panel">
      <div class="toolbar">
        <div class="group" role="group" aria-label="Filter rows">
          <button
            type="button"
            data-filter="all"
            aria-pressed={filter() === "all"}
            onClick={() => filter.set("all")}
          >
            All (100k)
          </button>
          <button
            type="button"
            data-filter="alert"
            aria-pressed={filter() === "alert"}
            onClick={() => filter.set("alert")}
          >
            Alerts
          </button>
          <button
            type="button"
            data-filter="core"
            aria-pressed={filter() === "core"}
            onClick={() => filter.set("core")}
          >
            Core
          </button>
        </div>

        <div class="group" role="group" aria-label="Jump to row">
          <button
            type="button"
            data-jump="start"
            onClick={() => list?.scrollToIndex(0, { align: "start" })}
          >
            Top
          </button>
          <button
            type="button"
            data-jump="middle"
            onClick={() =>
              list?.scrollToIndex(Math.floor(rows().length / 2), {
                align: "center",
              })
            }
          >
            Middle
          </button>
          <button
            type="button"
            data-jump="end"
            onClick={() =>
              list?.scrollToIndex(Math.max(0, rows().length - 1), {
                align: "end",
              })
            }
          >
            End
          </button>
        </div>
      </div>

      <div class="stats">
        <span>
          Total rows: <strong data-total-count>{rows().length.toLocaleString("en-US")}</strong>
        </span>
        <span>
          Mounted DOM rows: <strong data-mounted-count>0</strong>
        </span>
        <span>
          Selected:{" "}
          <strong data-selected-row>{selected() >= 0 ? `#${selected() + 1}` : "none"}</strong>
        </span>
      </div>

      <ul part="viewport" role="listbox" aria-label="100,000 virtualized rows">
        <For each={rows()} virtual={{ size: 40, overscan: 5, scroller: "self", ref: list }}>
          {(row) => (
            <li
              key={row.id}
              role="option"
              data-row-id={row.id}
              aria-selected={isSelected(row.id)}
              onClick={() => selected.set(row.id)}
            >
              <span class="row-index">#{row.id + 1}</span>
              <span class="row-title">{row.title}</span>
              <span class="row-badge" data-category={row.category}>
                {row.category}
              </span>
              <span class="row-metric">{row.latency}</span>
            </li>
          )}
        </For>
      </ul>
    </div>
  )
}
