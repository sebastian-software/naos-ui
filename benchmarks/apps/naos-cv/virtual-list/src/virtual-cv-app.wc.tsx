import { For, state, type ComponentOptions } from "@naos-ui/core"

import { buildVirtualRows, type VirtualRow } from "../../../../shared/virtual-data.js"
import css from "../../../../shared/virtual-list.css?inline"

export const options = {
  styles: [css],
} satisfies ComponentOptions

export function VirtualCvApp() {
  const rows = state<VirtualRow[]>([])

  return (
    <div class="vcontainer">
      <div class="vactions">
        <button type="button" id="create10k" onClick={() => rows.set(buildVirtualRows(10_000))}>
          Create 10k
        </button>
        <button type="button" id="create100k" onClick={() => rows.set(buildVirtualRows(100_000))}>
          Create 100k
        </button>
        <button type="button" id="create1m" onClick={() => rows.set(buildVirtualRows(1_000_000))}>
          Create 1M
        </button>
        <button
          type="button"
          id="filter10"
          onClick={() => rows.set(rows().filter((_, index) => index % 10 === 0))}
        >
          Filter 10%
        </button>
        <button
          type="button"
          id="update10"
          onClick={() =>
            rows.set(
              rows().map((row, index) =>
                index % 10 === 0 ? { id: row.id, label: `${row.label} !!!` } : row,
              ),
            )
          }
        >
          Update every 10th
        </button>
        <button type="button" id="clear" onClick={() => rows.set([])}>
          Clear
        </button>
      </div>
      <ul id="vlist" class="cv-mode" role="listbox">
        <For each={rows()}>
          {(row, index) => (
            <li
              key={row.id}
              role="option"
              data-id={row.id}
              aria-setsize={rows().length}
              aria-posinset={index + 1}
            >
              <span class="vid">{row.id}</span>
              <span class="vlabel">{row.label}</span>
            </li>
          )}
        </For>
      </ul>
    </div>
  )
}
