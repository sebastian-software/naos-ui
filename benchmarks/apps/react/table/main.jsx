// Keyed table for React 19, ported from js-framework-benchmark
// (frameworks/keyed/react-hooks): useReducer with immutable updates, memoized
// rows that only re-render when their item or selection state changes and a
// header that never re-renders.

import { memo, useReducer } from "react"
import { createRoot } from "react-dom/client"

import { buildData } from "../../../shared/data.js"

const initialState = { data: [], selected: 0 }

const listReducer = (state, action) => {
  const { data, selected } = state

  switch (action.type) {
    case "RUN":
      return { data: action.rows, selected: 0 }
    case "ADD":
      return { data: data.concat(action.rows), selected }
    case "UPDATE": {
      const newData = data.slice(0)

      for (let i = 0; i < newData.length; i += 10) {
        const r = newData[i]

        newData[i] = { id: r.id, label: r.label + " !!!" }
      }

      return { data: newData, selected }
    }
    case "CLEAR":
      return { data: [], selected: 0 }
    case "SWAP_ROWS": {
      const newData = [...data]
      if (data.length > 998) {
        const d1 = newData[1]
        const d998 = newData[998]
        newData[1] = d998
        newData[998] = d1
      }
      return { data: newData, selected }
    }
    case "REMOVE": {
      const idx = data.findIndex((d) => d.id === action.id)

      return { data: [...data.slice(0, idx), ...data.slice(idx + 1)], selected }
    }
    case "SELECT":
      return { data, selected: action.id }
    default:
      return state
  }
}

const Row = memo(
  ({ selected, item, dispatch }) => (
    <tr className={selected ? "danger" : ""}>
      <td className="col-md-1">{item.id}</td>
      <td className="col-md-4">
        <a onClick={() => dispatch({ type: "SELECT", id: item.id })}>{item.label}</a>
      </td>
      <td className="col-md-1">
        <a onClick={() => dispatch({ type: "REMOVE", id: item.id })}>
          <span className="remove" aria-hidden="true" />
        </a>
      </td>
      <td className="col-md-6" />
    </tr>
  ),
  (prevProps, nextProps) =>
    prevProps.selected === nextProps.selected && prevProps.item === nextProps.item,
)

const Button = ({ id, cb, title }) => (
  <button type="button" id={id} onClick={cb}>
    {title}
  </button>
)

// The rows are generated in the event handler (not in the reducer, which
// must stay pure), so the shared generator runs exactly once per click.
const Jumbotron = memo(
  ({ dispatch }) => (
    <div className="jumbotron">
      <h1>React (keyed)</h1>
      <div className="actions">
        <Button
          id="run"
          title="Create 1,000 rows"
          cb={() => dispatch({ type: "RUN", rows: buildData(1000) })}
        />
        <Button
          id="runlots"
          title="Create 10,000 rows"
          cb={() => dispatch({ type: "RUN", rows: buildData(10000) })}
        />
        <Button
          id="add"
          title="Append 1,000 rows"
          cb={() => dispatch({ type: "ADD", rows: buildData(1000) })}
        />
        <Button id="update" title="Update every 10th row" cb={() => dispatch({ type: "UPDATE" })} />
        <Button id="clear" title="Clear" cb={() => dispatch({ type: "CLEAR" })} />
        <Button id="swaprows" title="Swap Rows" cb={() => dispatch({ type: "SWAP_ROWS" })} />
      </div>
    </div>
  ),
  () => true,
)

const Main = () => {
  const [{ data, selected }, dispatch] = useReducer(listReducer, initialState)

  return (
    <div className="container">
      <Jumbotron dispatch={dispatch} />
      <table>
        <tbody>
          {data.map((item) => (
            <Row key={item.id} item={item} selected={selected === item.id} dispatch={dispatch} />
          ))}
        </tbody>
      </table>
    </div>
  )
}

createRoot(document.getElementById("main")).render(<Main />)
