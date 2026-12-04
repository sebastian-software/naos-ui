// TodoMVC for Lit 3: immutable todos in reactive state, the `repeat`
// directive keyed by todo id, a custom element (with its own shadow root and
// stylesheet) per row and delegated listeners for the row events.

import { LitElement, html, nothing, unsafeCSS } from "lit"
import { repeat } from "lit/directives/repeat.js"

import css from "../../../shared/todomvc.css?inline"
import "./todo-item.js"

let nextId = 1

// No whitespace between the tags: every gap would be a text node per row.
// prettier-ignore
const itemTemplate = (todo) => html`<li class=${todo.completed ? "completed" : ""}
  ><bench-todo-item .todoId=${todo.id} .label=${todo.title} .completed=${todo.completed}></bench-todo-item
></li>`

class TodoApp extends LitElement {
  static properties = {
    _filter: { state: true },
    _todos: { state: true },
  }

  static styles = unsafeCSS(css)

  constructor() {
    super()
    this._filter = "all"
    this._todos = []
  }

  render() {
    const todos = this._todos
    const filter = this._filter
    const remaining = todos.reduce((count, todo) => (todo.completed ? count : count + 1), 0)
    const visible =
      filter === "all" ? todos : todos.filter((todo) => todo.completed === (filter === "completed"))

    return html`<section class="todoapp">
      <header class="header">
        <h1>todos</h1>
        <input class="new-todo" placeholder="What needs to be done?" @keydown=${this._add} />
      </header>
      ${
        todos.length > 0
          ? html`<main class="main">
                <div class="toggle-all-container">
                  <input
                    class="toggle-all"
                    id="toggle-all"
                    type="checkbox"
                    .checked=${remaining === 0}
                    @change=${this._toggleAll}
                  />
                  <label class="toggle-all-label" for="toggle-all">Mark all as complete</label>
                </div>
                <ul class="todo-list" @todo-toggle=${this._toggle} @todo-destroy=${this._destroy}>
                  ${repeat(visible, (todo) => todo.id, itemTemplate)}
                </ul>
              </main>
              <footer class="footer">
                <span class="todo-count"
                  ><strong>${remaining}</strong
                  >${remaining === 1 ? " item left" : " items left"}</span
                >
                <ul class="filters" @click=${this._setFilter}>
                  <li><a class=${filter === "all" ? "selected" : ""} data-filter="all">All</a></li>
                  <li>
                    <a class=${filter === "active" ? "selected" : ""} data-filter="active"
                      >Active</a
                    >
                  </li>
                  <li>
                    <a class=${filter === "completed" ? "selected" : ""} data-filter="completed"
                      >Completed</a
                    >
                  </li>
                </ul>
                <!-- Always rendered: the benchmark driver keeps a reference to this button. -->
                <button
                  type="button"
                  class="clear-completed"
                  ?hidden=${todos.length === remaining}
                  @click=${this._clearCompleted}
                >
                  Clear completed
                </button>
              </footer>`
          : nothing
      }
    </section>`
  }

  _add(event) {
    if (event.key !== "Enter") return
    const input = event.currentTarget
    const title = input.value.trim()
    if (!title) return
    input.value = ""
    this._todos = [...this._todos, { completed: false, id: nextId++, title }]
  }

  _toggle(event) {
    const { completed, id } = event.detail
    this._todos = this._todos.map((todo) =>
      todo.id === id ? { completed, id, title: todo.title } : todo,
    )
  }

  _destroy(event) {
    const { id } = event.detail
    this._todos = this._todos.filter((todo) => todo.id !== id)
  }

  _toggleAll(event) {
    const completed = event.currentTarget.checked
    this._todos = this._todos.map((todo) => ({ completed, id: todo.id, title: todo.title }))
  }

  _clearCompleted() {
    this._todos = this._todos.filter((todo) => !todo.completed)
  }

  _setFilter(event) {
    const filter = event.target.dataset.filter
    if (filter) this._filter = filter
  }
}

customElements.define("bench-todo-app", TodoApp)
