// TodoMVC for Preact with Signals: the list is a signal, every todo carries
// a `completed` signal, and everything derived (counter, filters, visible
// list) is a computed bound straight into the JSX, so toggling a todo
// updates its nodes without re-rendering a component.

import { computed, signal, useComputed } from "@preact/signals"
import { For, Show } from "@preact/signals/utils"
import { render } from "preact"

let nextId = 1

const todos = signal([])
const filter = signal("all")

const hasTodos = computed(() => todos.value.length > 0)
const remaining = computed(() =>
  todos.value.reduce((count, todo) => (todo.completed.value ? count : count + 1), 0),
)
const remainingLabel = computed(() => (remaining.value === 1 ? " item left" : " items left"))
const allCompleted = computed(() => remaining.value === 0)
const noneCompleted = computed(() => todos.value.length === remaining.value)
const visible = computed(() => {
  const current = filter.value
  if (current === "all") return todos.value
  return todos.value.filter((todo) => todo.completed.value === (current === "completed"))
})

const add = (event) => {
  if (event.key !== "Enter") return
  const input = event.currentTarget
  const title = input.value.trim()
  if (!title) return
  input.value = ""
  todos.value = [...todos.value, { completed: signal(false), id: nextId++, title }]
}
const destroy = (todo) => {
  todos.value = todos.value.filter((candidate) => candidate !== todo)
}
const toggleAll = (event) => {
  const completed = event.currentTarget.checked
  for (const todo of todos.value) todo.completed.value = completed
}
const clearCompleted = () => {
  todos.value = todos.value.filter((todo) => !todo.completed.value)
}

const getTodoId = (todo) => todo.id

function TodoItem({ todo }) {
  const itemClass = useComputed(() => (todo.completed.value ? "completed" : ""))
  return (
    <li class={itemClass}>
      <div class="view">
        <input
          class="toggle"
          type="checkbox"
          checked={todo.completed}
          onChange={(event) => {
            todo.completed.value = event.currentTarget.checked
          }}
        />
        <label>{todo.title}</label>
        <button type="button" class="destroy" aria-label="Delete" onClick={() => destroy(todo)} />
      </div>
    </li>
  )
}

function FilterLink({ name, children }) {
  const linkClass = useComputed(() => (filter.value === name ? "selected" : ""))
  return (
    <li>
      <a class={linkClass} onClick={() => (filter.value = name)}>
        {children}
      </a>
    </li>
  )
}

function TodoApp() {
  return (
    <section class="todoapp">
      <header class="header">
        <h1>todos</h1>
        <input class="new-todo" placeholder="What needs to be done?" onKeyDown={add} />
      </header>
      <Show when={hasTodos}>
        <main class="main">
          <div class="toggle-all-container">
            <input
              class="toggle-all"
              id="toggle-all"
              type="checkbox"
              checked={allCompleted}
              onChange={toggleAll}
            />
            <label class="toggle-all-label" for="toggle-all">
              Mark all as complete
            </label>
          </div>
          <ul class="todo-list">
            <For each={visible} getKey={getTodoId}>
              {(todo) => <TodoItem todo={todo} />}
            </For>
          </ul>
        </main>
        <footer class="footer">
          <span class="todo-count">
            <strong>{remaining}</strong>
            {remainingLabel}
          </span>
          <ul class="filters">
            <FilterLink name="all">All</FilterLink>
            <FilterLink name="active">Active</FilterLink>
            <FilterLink name="completed">Completed</FilterLink>
          </ul>
          {/* Always rendered: the benchmark driver keeps a reference to this button. */}
          <button
            type="button"
            class="clear-completed"
            hidden={noneCompleted}
            onClick={clearCompleted}
          >
            Clear completed
          </button>
        </footer>
      </Show>
    </section>
  )
}

render(<TodoApp />, document.getElementById("main"))
