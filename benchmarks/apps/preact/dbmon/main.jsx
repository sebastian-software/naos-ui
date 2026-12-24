// dbmon for Preact with Signals: the data of a tick is one signal, the
// virtual DOM diff finds the cells that changed.

import { signal } from "@preact/signals"
import { render } from "preact"

import { databasesAt } from "../../../shared/dbmon-data.js"

const databases = signal([])
let tick = 0

const show = () => {
  tick = 0
  databases.value = databasesAt(tick)
}
const next = () => {
  tick += 1
  databases.value = databasesAt(tick)
}
const hide = () => {
  databases.value = []
}

function DatabaseRow({ database }) {
  return (
    <tr>
      <td class="dbname">{database.name}</td>
      <td class="query-count">
        <span class={database.countClass}>{database.count}</span>
      </td>
      {database.queries.map((query) => (
        <td key={query.id} class={query.className}>
          {query.elapsed}
          <div class="popover">{query.statement}</div>
        </td>
      ))}
    </tr>
  )
}

function DbmonApp() {
  return (
    <div class="dbmon-app">
      <div class="toolbar">
        <button type="button" id="mount" onClick={show}>
          Show
        </button>
        <button type="button" id="tick" onClick={next}>
          Next tick
        </button>
        <button type="button" id="unmount" onClick={hide}>
          Hide
        </button>
      </div>
      <table class="dbmon">
        <tbody>
          {databases.value.map((database) => (
            <DatabaseRow key={database.name} database={database} />
          ))}
        </tbody>
      </table>
    </div>
  )
}

render(<DbmonApp />, document.getElementById("main"))
