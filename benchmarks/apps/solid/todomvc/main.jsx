// TodoMVC for Solid 2. Same data model as the table port: the list is a
// signal holding plain todo objects and every todo carries a `completed`
// signal, so a toggle updates one row and a keyed <For> handles the list.
// (A store with draft setters is the other idiomatic model; it measured up to
// 4 times slower in script time for add, complete and delete here.)

import { For, Show, createMemo, createSignal } from "solid-js"
import { render } from "@solidjs/web"

let nextId = 1

function TodoItem(props) {
  return (
    <li class={{ completed: props.todo.completed() }}>
      <div class="view">
        <input
          class="toggle"
          type="checkbox"
          checked={props.todo.completed()}
          onChange={(event) => props.onToggle(props.todo, event.currentTarget.checked)}
        />
        <label>{props.todo.title}</label>
        <button
          type="button"
          class="destroy"
          aria-label="Delete"
          onClick={() => props.onDestroy(props.todo)}
        />
      </div>
    </li>
  )
}

function TodoApp() {
  const [todos, setTodos] = createSignal([])
  const [filter, setFilter] = createSignal("all")
  const remaining = createMemo(() => todos().filter((todo) => !todo.completed()).length)
  const visible = createMemo(() => {
    const current = filter()
    if (current === "all") return todos()
    return todos().filter((todo) => todo.completed() === (current === "completed"))
  })

  const add = (event) => {
    if (event.key !== "Enter") return
    const input = event.currentTarget
    const title = input.value.trim()
    if (!title) return
    input.value = ""
    const [completed, setCompleted] = createSignal(false)
    setTodos((list) => [...list, { completed, id: nextId++, setCompleted, title }])
  }
  const toggle = (todo, completed) => todo.setCompleted(completed)
  const destroy = (todo) => setTodos((list) => list.filter((candidate) => candidate !== todo))
  const toggleAll = (completed) => {
    for (const todo of todos()) todo.setCompleted(completed)
  }
  const clearCompleted = () => setTodos((list) => list.filter((todo) => !todo.completed()))

  return (
    <section class="todoapp">
      <header class="header">
        <h1>todos</h1>
        <input class="new-todo" placeholder="What needs to be done?" onKeyDown={add} />
      </header>
      <Show when={todos().length > 0}>
        <main class="main">
          <div class="toggle-all-container">
            <input
              class="toggle-all"
              id="toggle-all"
              type="checkbox"
              checked={remaining() === 0}
              onChange={(event) => toggleAll(event.currentTarget.checked)}
            />
            <label class="toggle-all-label" for="toggle-all">
              Mark all as complete
            </label>
          </div>
          <ul class="todo-list">
            <For each={visible()}>
              {(todo) => <TodoItem todo={todo} onToggle={toggle} onDestroy={destroy} />}
            </For>
          </ul>
        </main>
        <footer class="footer">
          <span class="todo-count">
            <strong>{remaining()}</strong>
            {remaining() === 1 ? " item left" : " items left"}
          </span>
          <ul class="filters">
            <li>
              <a class={{ selected: filter() === "all" }} onClick={() => setFilter("all")}>
                All
              </a>
            </li>
            <li>
              <a class={{ selected: filter() === "active" }} onClick={() => setFilter("active")}>
                Active
              </a>
            </li>
            <li>
              <a
                class={{ selected: filter() === "completed" }}
                onClick={() => setFilter("completed")}
              >
                Completed
              </a>
            </li>
          </ul>
          {/* Always rendered: the benchmark driver keeps a reference to this button. */}
          <button
            type="button"
            class="clear-completed"
            hidden={todos().length === remaining()}
            onClick={clearCompleted}
          >
            Clear completed
          </button>
        </footer>
      </Show>
    </section>
  )
}

render(() => <TodoApp />, document.getElementById("main"))
