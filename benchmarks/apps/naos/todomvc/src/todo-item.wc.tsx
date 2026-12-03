import { effect, event, type ComponentOptions } from "@naos-ui/core"

import css from "../../../../shared/todomvc-item.css?inline"

export type TodoItemProps = {
  completed?: boolean
  label?: string
}

export const options = {
  styles: [css],
} satisfies ComponentOptions

/** One todo row. The parent owns the list; the item reports user intent through events. */
export function TodoItem({ completed = false, label = "" }: TodoItemProps = {}) {
  const toggle = event<null>("todo-toggle")
  const destroy = event<null>("todo-destroy")
  let checkbox = null as HTMLInputElement | null

  // `checked={...}` binds the content attribute only, which stops driving the
  // control once the user has toggled it. Keep the live property in sync.
  effect(() => {
    if (checkbox) checkbox.checked = completed
  })

  return (
    <div class="view">
      <input ref={checkbox} class="toggle" type="checkbox" onChange={() => toggle.emit(null)} />
      <label>{label}</label>
      <button
        type="button"
        class="destroy"
        aria-label="Delete"
        onClick={() => destroy.emit(null)}
      ></button>
    </div>
  )
}
