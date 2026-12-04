import { LitElement, html, unsafeCSS } from "lit"

import css from "../../../shared/todomvc-item.css?inline"

/** One todo row. The parent owns the list; the item reports user intent through events. */
class TodoItem extends LitElement {
  static properties = {
    completed: { attribute: false },
    label: { attribute: false },
    todoId: { attribute: false },
  }

  static styles = unsafeCSS(css)

  constructor() {
    super()
    this.completed = false
    this.label = ""
    this.todoId = 0
  }

  render() {
    // No whitespace between the tags: every gap would be a text node per row.
    // prettier-ignore
    return html`<div class="view"
      ><input class="toggle" type="checkbox" .checked=${this.completed} @change=${this._toggle}
      /><label>${this.label}</label
      ><button type="button" class="destroy" aria-label="Delete" @click=${this._destroy}></button
    ></div>`
  }

  _toggle(event) {
    this._emit("todo-toggle", { completed: event.target.checked, id: this.todoId })
  }

  _destroy() {
    this._emit("todo-destroy", { id: this.todoId })
  }

  _emit(type, detail) {
    this.dispatchEvent(new CustomEvent(type, { bubbles: true, composed: true, detail }))
  }
}

customElements.define("bench-todo-item", TodoItem)
