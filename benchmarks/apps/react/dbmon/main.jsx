// dbmon for React 19: the whole table is one state value that is replaced on
// every tick; the reconciler finds the cells that changed.

import { useState } from "react"
import { createRoot } from "react-dom/client"

import { databasesAt } from "../../../shared/dbmon-data.js"

function DatabaseRow({ database }) {
  return (
    <tr>
      <td className="dbname">{database.name}</td>
      <td className="query-count">
        <span className={database.countClass}>{database.count}</span>
      </td>
      {database.queries.map((query) => (
        <td key={query.id} className={query.className}>
          {query.elapsed}
          <div className="popover">{query.statement}</div>
        </td>
      ))}
    </tr>
  )
}

function DbmonApp() {
  const [tick, setTick] = useState(-1)
  const databases = tick < 0 ? [] : databasesAt(tick)
  return (
    <div className="dbmon-app">
      <div className="toolbar">
        <button type="button" id="mount" onClick={() => setTick(0)}>
          Show
        </button>
        <button type="button" id="tick" onClick={() => setTick((current) => current + 1)}>
          Next tick
        </button>
        <button type="button" id="unmount" onClick={() => setTick(-1)}>
          Hide
        </button>
      </div>
      <table className="dbmon">
        <tbody>
          {databases.map((database) => (
            <DatabaseRow key={database.name} database={database} />
          ))}
        </tbody>
      </table>
    </div>
  )
}

createRoot(document.getElementById("main")).render(<DbmonApp />)
