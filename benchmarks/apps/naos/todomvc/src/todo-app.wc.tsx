import { For, Show, computed, effect, state, type ComponentOptions } from "@naos-ui/core"

import css from "../../../../shared/todomvc.css?inline"
import { TodoItem } from "./todo-item.wc.tsx"
import { createTodo, visibleTodos, type Filter, type Todo } from "./todos.ts"

export const options = {
  styles: [css],
} satisfies ComponentOptions

export function TodoApp() {
  const todos = state<Todo[]>([])
  const filter = state<Filter>("all")
  const remaining = computed(() => todos().filter((todo) => !todo.completed).length)
  const visible = computed(() => visibleTodos(todos(), filter()))
  let toggleAll = null as HTMLInputElement | null

  // `checked={...}` binds the content attribute only; sync the live property.
  effect(() => {
    if (toggleAll) toggleAll.checked = todos().length > 0 && remaining() === 0
  })

  return (
    <section class="todoapp">
      <header class="header">
        <h1>todos</h1>
        <input
          class="new-todo"
          placeholder="What needs to be done?"
          onKeyDown={(event) => {
            const input = event.currentTarget
            if (event.key !== "Enter" || !(input instanceof HTMLInputElement)) return
            const title = input.value.trim()
            if (!title) return
            todos.set([...todos(), createTodo(title)])
            input.value = ""
          }}
        />
      </header>
      <Show when={todos().length > 0}>
        <main class="main">
          <div class="toggle-all-container">
            <input
              ref={toggleAll}
              class="toggle-all"
              id="toggle-all"
              type="checkbox"
              onChange={() => {
                const completed = remaining() > 0
                todos.set(todos().map((todo) => ({ completed, id: todo.id, title: todo.title })))
              }}
            />
            <label class="toggle-all-label" for="toggle-all">
              Mark all as complete
            </label>
          </div>
          <ul class="todo-list">
            <For each={visible()} keepAlive>
              {(todo) => (
                <li
                  key={todo.id}
                  class={todo.completed ? "completed" : ""}
                  onTodoToggle={() =>
                    todos.set(
                      todos().map((candidate) =>
                        candidate.id === todo.id
                          ? {
                              completed: !candidate.completed,
                              id: candidate.id,
                              title: candidate.title,
                            }
                          : candidate,
                      ),
                    )
                  }
                  onTodoDestroy={() =>
                    todos.set(todos().filter((candidate) => candidate.id !== todo.id))
                  }
                >
                  <TodoItem label={todo.title} completed={todo.completed} />
                </li>
              )}
            </For>
          </ul>
        </main>
        <footer class="footer">
          <span class="todo-count">
            <strong>{remaining()}</strong>
            {remaining() === 1 ? " item left" : " items left"}
          </span>
          {/* Typed JSX has no `href` yet, so the filters are click targets, not hash links. */}
          <ul class="filters">
            <li>
              <a class={filter() === "all" ? "selected" : ""} onClick={() => filter.set("all")}>
                All
              </a>
            </li>
            <li>
              <a
                class={filter() === "active" ? "selected" : ""}
                onClick={() => filter.set("active")}
              >
                Active
              </a>
            </li>
            <li>
              <a
                class={filter() === "completed" ? "selected" : ""}
                onClick={() => filter.set("completed")}
              >
                Completed
              </a>
            </li>
          </ul>
          <Show when={todos().length > remaining()}>
            <button
              type="button"
              class="clear-completed"
              onClick={() => todos.set(todos().filter((todo) => !todo.completed))}
            >
              Clear completed
            </button>
          </Show>
        </footer>
      </Show>
    </section>
  )
}
