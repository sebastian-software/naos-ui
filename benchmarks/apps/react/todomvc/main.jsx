// TodoMVC for React 19: a reducer with immutable todos, a memoized TodoItem
// component per row (only rows whose todo changed re-render) and stable
// dispatch/handler identities.

import { memo, useCallback, useReducer, useState } from "react"
import { createRoot } from "react-dom/client"

let nextId = 1

function todosReducer(todos, action) {
  switch (action.type) {
    case "ADD":
      return [...todos, { completed: false, id: action.id, title: action.title }]
    case "TOGGLE":
      return todos.map((todo) =>
        todo.id === action.id
          ? { completed: action.completed, id: todo.id, title: todo.title }
          : todo,
      )
    case "DESTROY":
      return todos.filter((todo) => todo.id !== action.id)
    case "TOGGLE_ALL":
      return todos.map((todo) => ({ completed: action.completed, id: todo.id, title: todo.title }))
    case "CLEAR_COMPLETED":
      return todos.filter((todo) => !todo.completed)
    default:
      return todos
  }
}

const TodoItem = memo(function TodoItem({ todo, dispatch }) {
  return (
    <li className={todo.completed ? "completed" : ""}>
      <div className="view">
        <input
          className="toggle"
          type="checkbox"
          checked={todo.completed}
          onChange={(event) =>
            dispatch({ type: "TOGGLE", id: todo.id, completed: event.target.checked })
          }
        />
        <label>{todo.title}</label>
        <button
          type="button"
          className="destroy"
          aria-label="Delete"
          onClick={() => dispatch({ type: "DESTROY", id: todo.id })}
        />
      </div>
    </li>
  )
})

const FILTERS = [
  ["all", "All"],
  ["active", "Active"],
  ["completed", "Completed"],
]

function TodoApp() {
  const [todos, dispatch] = useReducer(todosReducer, [])
  const [filter, setFilter] = useState("all")

  const remaining = todos.reduce((count, todo) => (todo.completed ? count : count + 1), 0)
  const visible =
    filter === "all" ? todos : todos.filter((todo) => todo.completed === (filter === "completed"))

  const add = useCallback((event) => {
    if (event.key !== "Enter") return
    const input = event.currentTarget
    const title = input.value.trim()
    if (!title) return
    input.value = ""
    dispatch({ type: "ADD", id: nextId++, title })
  }, [])

  return (
    <section className="todoapp">
      <header className="header">
        <h1>todos</h1>
        <input className="new-todo" placeholder="What needs to be done?" onKeyDown={add} />
      </header>
      {todos.length > 0 && (
        <>
          <main className="main">
            <div className="toggle-all-container">
              <input
                className="toggle-all"
                id="toggle-all"
                type="checkbox"
                checked={remaining === 0}
                onChange={(event) =>
                  dispatch({ type: "TOGGLE_ALL", completed: event.target.checked })
                }
              />
              <label className="toggle-all-label" htmlFor="toggle-all">
                Mark all as complete
              </label>
            </div>
            <ul className="todo-list">
              {visible.map((todo) => (
                <TodoItem key={todo.id} todo={todo} dispatch={dispatch} />
              ))}
            </ul>
          </main>
          <footer className="footer">
            <span className="todo-count">
              <strong>{remaining}</strong>
              {remaining === 1 ? " item left" : " items left"}
            </span>
            <ul className="filters">
              {FILTERS.map(([name, label]) => (
                <li key={name}>
                  <a className={filter === name ? "selected" : ""} onClick={() => setFilter(name)}>
                    {label}
                  </a>
                </li>
              ))}
            </ul>
            {/* Always rendered: the benchmark driver keeps a reference to this button. */}
            <button
              type="button"
              className="clear-completed"
              hidden={todos.length === remaining}
              onClick={() => dispatch({ type: "CLEAR_COMPLETED" })}
            >
              Clear completed
            </button>
          </footer>
        </>
      )}
    </section>
  )
}

createRoot(document.getElementById("main")).render(<TodoApp />)
