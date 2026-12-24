// dbmon for Solid 2: the data of a tick is one signal. Rows are keyed by the
// database name and cells by position, so both stay and each binding compares
// its new value.

import { For, createSignal } from "solid-js"
import { render } from "@solidjs/web"

import { databasesAt } from "../../../shared/dbmon-data.js"

const getName = (database) => database.name

function DbmonApp() {
  const [databases, setDatabases] = createSignal([])
  let tick = 0
  const show = (next) => {
    tick = next
    setDatabases(databasesAt(tick))
  }
  return (
    <div class="dbmon-app">
      <div class="toolbar">
        <button type="button" id="mount" onClick={() => show(0)}>
          Show
        </button>
        <button type="button" id="tick" onClick={() => show(tick + 1)}>
          Next tick
        </button>
        <button type="button" id="unmount" onClick={() => setDatabases([])}>
          Hide
        </button>
      </div>
      <table class="dbmon">
        <tbody>
          <For each={databases()} keyed={getName}>
            {(database) => (
              <tr>
                <td class="dbname">{database().name}</td>
                <td class="query-count">
                  <span class={database().countClass}>{database().count}</span>
                </td>
                <For each={database().queries} keyed={false}>
                  {(query) => (
                    <td class={query().className}>
                      {query().elapsed}
                      <div class="popover">{query().statement}</div>
                    </td>
                  )}
                </For>
              </tr>
            )}
          </For>
        </tbody>
      </table>
    </div>
  )
}

render(() => <DbmonApp />, document.getElementById("main"))
