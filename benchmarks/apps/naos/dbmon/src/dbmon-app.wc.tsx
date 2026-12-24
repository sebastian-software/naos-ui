import { For, state, type ComponentOptions } from "@naos-ui/core"

import css from "../../../../shared/dbmon.css?inline"
import { databasesAt, type Database } from "../../../../shared/dbmon-data.js"

export const options = {
  styles: [css],
} satisfies ComponentOptions

export function DbmonApp() {
  const databases = state<Database[]>([])
  const tick = state(0)

  return (
    <div class="dbmon-app">
      <div class="toolbar">
        <button
          type="button"
          id="mount"
          onClick={() => {
            tick.set(0)
            databases.set(databasesAt(0))
          }}
        >
          Show
        </button>
        <button
          type="button"
          id="tick"
          onClick={() => {
            tick.set(tick() + 1)
            databases.set(databasesAt(tick()))
          }}
        >
          Next tick
        </button>
        <button type="button" id="unmount" onClick={() => databases.set([])}>
          Hide
        </button>
      </div>
      <table class="dbmon">
        <tbody>
          <For each={databases()}>
            {(database) => (
              <tr key={database.name}>
                <td class="dbname">{database.name}</td>
                <td class="query-count">
                  <span class={database.countClass}>{database.count}</span>
                </td>
                {/* A list row cannot contain another list; the table has five query columns. */}
                <td class={database.queries[0].className}>
                  {database.queries[0].elapsed}
                  <div class="popover">{database.queries[0].statement}</div>
                </td>
                <td class={database.queries[1].className}>
                  {database.queries[1].elapsed}
                  <div class="popover">{database.queries[1].statement}</div>
                </td>
                <td class={database.queries[2].className}>
                  {database.queries[2].elapsed}
                  <div class="popover">{database.queries[2].statement}</div>
                </td>
                <td class={database.queries[3].className}>
                  {database.queries[3].elapsed}
                  <div class="popover">{database.queries[3].statement}</div>
                </td>
                <td class={database.queries[4].className}>
                  {database.queries[4].elapsed}
                  <div class="popover">{database.queries[4].statement}</div>
                </td>
              </tr>
            )}
          </For>
        </tbody>
      </table>
    </div>
  )
}
