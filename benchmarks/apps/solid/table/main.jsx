// Keyed table for Solid 2, ported from js-framework-benchmark
// (frameworks/keyed/solid-next): one signal per row label, a store keyed by
// row id for the selection (O(1) select) and textContent bindings.

import { For, createSignal, createStore } from "solid-js"
import { render } from "@solidjs/web"

import { buildData } from "../../../shared/data.js"

/** Rows from the shared generator, with the label turned into a signal. */
function buildRows(count) {
  const data = buildData(count)
  for (let index = 0; index < count; index += 1) {
    const row = data[index]
    const [label, setLabel] = createSignal(row.label)
    data[index] = { id: row.id, label, setLabel }
  }
  return data
}

const Button = (props) => (
  <button type="button" prop:id={props.id} onClick={props.fn}>
    {props.text}
  </button>
)

render(() => {
  const [data, setData] = createSignal([])
  const [selected, setSelected] = createStore({ selected: null })
  const run = () => setData(buildRows(1_000))
  const runLots = () => setData(buildRows(10_000))
  const add = () => setData((d) => [...d, ...buildRows(1_000)])
  const update = () => {
    for (let i = 0, d = data(), len = d.length; i < len; i += 10) d[i].setLabel((l) => l + " !!!")
  }
  const clear = () => setData([])
  const swapRows = () => {
    const list = data().slice()
    if (list.length > 998) {
      const item = list[1]
      list[1] = list[998]
      list[998] = item
      setData(list)
    }
  }
  const setSelectedId = (id) =>
    setSelected((s) => {
      const prev = s.selected
      if (prev != null && id !== prev) delete s[prev]
      s[id] = true
      s.selected = id
    })

  return (
    <div class="container">
      <div class="jumbotron">
        <h1>Solid (keyed)</h1>
        <div class="actions">
          <Button id="run" text="Create 1,000 rows" fn={run} />
          <Button id="runlots" text="Create 10,000 rows" fn={runLots} />
          <Button id="add" text="Append 1,000 rows" fn={add} />
          <Button id="update" text="Update every 10th row" fn={update} />
          <Button id="clear" text="Clear" fn={clear} />
          <Button id="swaprows" text="Swap Rows" fn={swapRows} />
        </div>
      </div>
      <table>
        <tbody>
          <For each={data()}>
            {(row) => {
              const { id: rowId, label } = row
              return (
                <tr class={selected[rowId] ? "danger" : ""}>
                  <td class="col-md-1" textContent={rowId} />
                  <td class="col-md-4">
                    <a onClick={() => setSelectedId(rowId)} textContent={label()} />
                  </td>
                  <td class="col-md-1">
                    <a
                      onClick={() =>
                        setData((d) =>
                          d.toSpliced(
                            d.findIndex((d) => d.id === rowId),
                            1,
                          ),
                        )
                      }
                    >
                      <span class="remove" aria-hidden="true" />
                    </a>
                  </td>
                  <td class="col-md-6" />
                </tr>
              )
            }}
          </For>
        </tbody>
      </table>
    </div>
  )
}, document.getElementById("main"))
