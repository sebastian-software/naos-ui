import { For, state, type ComponentOptions } from "@naos-ui/core"

import { buildData, type Row } from "../../../../shared/data.js"
import css from "../../../../shared/table.css?inline"
import { RowLabel } from "./row-label.wc.tsx"

export const options = {
  styles: [css],
} satisfies ComponentOptions

/** Same table as `table`, but the label cell of every row is a child component. */
export function ComponentTableApp() {
  const rows = state<Row[]>([])
  const selected = state(0)
  const isSelected = (id: number) => selected() === id

  return (
    <div class="container">
      <div class="jumbotron">
        <h1>Naos (keyed, component rows)</h1>
        <div class="actions">
          <button type="button" id="run" onClick={() => rows.set(buildData(1000))}>
            Create 1,000 rows
          </button>
          <button type="button" id="runlots" onClick={() => rows.set(buildData(10000))}>
            Create 10,000 rows
          </button>
          <button type="button" id="add" onClick={() => rows.set([...rows(), ...buildData(1000)])}>
            Append 1,000 rows
          </button>
          <button
            type="button"
            id="update"
            onClick={() =>
              rows.set(
                rows().map((row, index) =>
                  index % 10 === 0 ? { id: row.id, label: `${row.label} !!!` } : row,
                ),
              )
            }
          >
            Update every 10th row
          </button>
          <button type="button" id="clear" onClick={() => rows.set([])}>
            Clear
          </button>
          <button
            type="button"
            id="swaprows"
            onClick={() => {
              const current = rows()
              if (current.length < 999) return
              const next = current.slice()
              next[1] = current[998]!
              next[998] = current[1]!
              rows.set(next)
            }}
          >
            Swap Rows
          </button>
        </div>
      </div>
      <table>
        <tbody>
          <For each={rows()}>
            {(row) => (
              <tr key={row.id} class={isSelected(row.id) ? "danger" : ""}>
                <td class="col-md-1">{row.id}</td>
                <td class="col-md-4" onRowSelect={() => selected.set(row.id)}>
                  <RowLabel label={row.label} />
                </td>
                <td class="col-md-1">
                  <a
                    onClick={() => rows.set(rows().filter((candidate) => candidate.id !== row.id))}
                  >
                    <span class="remove" aria-hidden="true"></span>
                  </a>
                </td>
                <td class="col-md-6"></td>
              </tr>
            )}
          </For>
        </tbody>
      </table>
    </div>
  )
}
