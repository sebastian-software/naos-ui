// Keyed table for ivi, ported from js-framework-benchmark
// (frameworks/keyed/ivi): precompiled templates, a reducer with immutable
// updates, a stateful Row component with stable listeners that report to the
// table through a DOM event dispatcher, and a root without batching.

import {
  List,
  component,
  defineRoot,
  dirtyCheck,
  eventDispatcher,
  getProps,
  html,
  update,
  useReducer,
} from "ivi"

import { buildData } from "../../../shared/data.js"

const ActionType = {
  Add: 2,
  Clear: 7,
  Remove: 6,
  Run: 0,
  RunLots: 1,
  Select: 5,
  SwapRows: 4,
  Update: 3,
}

const getEntryId = (entry) => entry.id

const INITIAL_STATE = { data: [], selected: 0 }

function appStateReducer(state, action) {
  switch (action.type) {
    case ActionType.Run:
      return { ...state, data: buildData(1000) }
    case ActionType.RunLots:
      return { ...state, data: buildData(10000) }
    case ActionType.Add:
      return { ...state, data: state.data.concat(buildData(1000)) }
    case ActionType.Update: {
      const data = state.data.slice()
      for (let i = 0; i < data.length; i += 10) {
        const r = data[i]
        data[i] = { id: r.id, label: r.label + " !!!" }
      }
      return { ...state, data }
    }
    case ActionType.SwapRows: {
      const data = state.data.slice()
      const tmp = data[1]
      data[1] = data[998]
      data[998] = tmp
      return { ...state, data }
    }
    case ActionType.Select: {
      return { ...state, selected: action.entry.id }
    }
    case ActionType.Remove: {
      const data = state.data.slice()
      data.splice(data.indexOf(action.entry), 1)
      return { ...state, data }
    }
    case ActionType.Clear:
      return INITIAL_STATE
  }
}

const dispatch = eventDispatcher("dispatch")

const Row = component((c) => {
  const onSelect = () => {
    dispatch(c, { type: ActionType.Select, entry: getProps(c).entry })
  }
  const onRemove = () => {
    dispatch(c, { type: ActionType.Remove, entry: getProps(c).entry })
  }

  return ({ entry, selected }) => html`
    <tr class=${selected === true ? "danger" : ""}>
      <td class="col-md-1" .textContent=${entry.id} />
      <td class="col-md-4">
        <a @click=${onSelect} .textContent=${entry.label} />
      </td>
      <td class="col-md-1">
        <a @click=${onRemove}>
          <span class="remove" aria-hidden="true" />
        </a>
      </td>
      <td class="col-md-6" />
    </tr>
  `
})

const Button = (text, id, onClick) => html`
  <button type="button" id=${id} @click=${onClick}>${text}</button>
`

const App = component((c) => {
  const [_state, _dispatch] = useReducer(c, INITIAL_STATE, appStateReducer)

  const onDispatch = (ev) => {
    _dispatch(ev.detail)
  }

  const action = (type) => () => {
    _dispatch({ type })
  }
  const buttons = [
    Button("Create 1,000 rows", "run", action(ActionType.Run)),
    Button("Create 10,000 rows", "runlots", action(ActionType.RunLots)),
    Button("Append 1,000 rows", "add", action(ActionType.Add)),
    Button("Update every 10th row", "update", action(ActionType.Update)),
    Button("Clear", "clear", action(ActionType.Clear)),
    Button("Swap Rows", "swaprows", action(ActionType.SwapRows)),
  ]

  return () => {
    const { data, selected } = _state()

    return html`
      <div class="container">
        <div class="jumbotron">
          <h1>ivi (keyed)</h1>
          <div class="actions">${buttons}</div>
        </div>
        <table @dispatch=${onDispatch}>
          <tbody>
            ${List(data, getEntryId, (entry) => Row({ entry, selected: selected === entry.id }))}
          </tbody>
        </table>
      </div>
    `
  }
})

update(
  // A custom root that updates synchronously instead of batching in a microtask.
  defineRoot((root) => {
    dirtyCheck(root)
  })(document.getElementById("main")),
  App(),
)
