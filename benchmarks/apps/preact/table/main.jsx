// Keyed table for Preact with Signals, ported from js-framework-benchmark
// (frameworks/keyed/preact-signals): the list and the selection are signals,
// every row label is a signal bound straight to the text node, and <For>
// caches the row vnodes so unchanged rows are never diffed.
//
// Unlike the original, <For> gets a `getKey` (the row id). Its default key is
// the index at which a row was first rendered, which is not unique once rows
// have been removed and others appended. With real keys, swapping rows moves
// the two rows instead of cloning the row objects to re-create them.

import { batch, signal, useComputed } from "@preact/signals"
import { For } from "@preact/signals/utils"
import { render } from "preact"

import { buildData } from "../../../shared/data.js"

/** Rows from the shared generator, with the label turned into a signal. */
function buildRows(count) {
  const data = buildData(count)
  for (let i = 0; i < count; i++) {
    const row = data[i]
    data[i] = { id: row.id, label: signal(row.label) }
  }
  return data
}

const Button = ({ id, text, fn }) => (
  <button id={id} type="button" onClick={fn}>
    {text}
  </button>
)

const data = signal([])
const selected = signal(null)

const run = () => {
    data.value = buildRows(1000)
  },
  runLots = () => (data.value = buildRows(10000)),
  add = () => {
    data.value = data.value.concat(buildRows(1000))
  },
  update = () =>
    batch(() => {
      for (let i = 0, d = data.value, len = d.length; i < len; i += 10) {
        d[i].label.value = d[i].label.value + " !!!"
      }
    }),
  swapRows = () => {
    const d = data.value.slice()
    if (d.length > 998) {
      const tmp = d[1]
      d[1] = d[998]
      d[998] = tmp
      data.value = d
    }
  },
  clear = () => (data.value = []),
  remove = (id) => {
    const idx = data.value.findIndex((d) => d.id === id)
    data.value = [...data.value.slice(0, idx), ...data.value.slice(idx + 1)]
  },
  select = (id) => {
    selected.value = id
  }

const getRowId = (row) => row.id

const Row = ({ id, label }) => {
  const rowClass = useComputed(() => (selected.value === id ? "danger" : ""))
  return (
    <tr class={rowClass}>
      <td class="col-md-1" textContent={id} />
      <td class="col-md-4">
        <a onClick={() => select(id)} textContent={label} />
      </td>
      <td class="col-md-1">
        <a onClick={() => remove(id)}>
          <span class="remove" aria-hidden="true" />
        </a>
      </td>
      <td class="col-md-6" />
    </tr>
  )
}

const App = () => {
  return (
    <div class="container">
      <div class="jumbotron">
        <h1>Preact Signals (keyed)</h1>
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
          <For each={data} getKey={getRowId}>
            {(row) => <Row key={row.id} id={row.id} label={row.label} />}
          </For>
        </tbody>
      </table>
    </div>
  )
}

render(<App />, document.getElementById("main"))
