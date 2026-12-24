import { LitElement, html, unsafeCSS } from "lit"

import css from "../../../shared/form-field.css?inline"

/** One field. It is form-associated, so the browser submits its value under its `name`. */
class FormField extends LitElement {
  static formAssociated = true

  static properties = {
    error: { attribute: false },
    field: { attribute: false },
    value: { attribute: false },
  }

  static styles = unsafeCSS(css)

  constructor() {
    super()
    this._internals = this.attachInternals()
    this.error = ""
    this.value = ""
  }

  willUpdate(changed) {
    if (changed.has("value")) this._internals.setFormValue(this.value || null)
  }

  render() {
    const { error, field } = this
    return html`<div class=${error ? "field field--invalid" : "field"} data-field=${field.key}>
      ${
        field.kind === "radio"
          ? html`<span class="field-label">${field.label}</span>`
          : html`<label class="field-label" for="control">${field.label}</label>`
      }
      ${this._control()}
      <p class="field-error">${error}</p>
    </div>`
  }

  _control() {
    const { field, value } = this
    switch (field.kind) {
      case "textarea":
        return html`<textarea
          class="control"
          id="control"
          .value=${value}
          @input=${this._edit}
        ></textarea>`
      case "select":
        return html`<select class="control" id="control" @change=${this._edit}>
          <option value="" .selected=${value === ""}>Please choose</option>
          ${field.options.map(
            (option) =>
              html`<option value=${option} .selected=${value === option}>${option}</option>`,
          )}
        </select>`
      case "radio":
        return field.options.map(
          (option) =>
            html`<label class="choice"
              ><input
                class="control"
                type="radio"
                name="choice"
                value=${option}
                .checked=${value === option}
                @change=${this._edit}
              />${option}</label
            >`,
        )
      case "checkbox":
        return html`<input
          class="control"
          id="control"
          type="checkbox"
          value="yes"
          .checked=${value === "yes"}
          @change=${this._toggle}
        />`
      default:
        return html`<input
          class="control"
          id="control"
          type=${field.kind}
          .value=${value}
          @input=${this._edit}
        />`
    }
  }

  _edit(event) {
    this._emit(event.target.value)
  }

  _toggle(event) {
    this._emit(event.target.checked ? "yes" : "")
  }

  _emit(value) {
    this.dispatchEvent(
      new CustomEvent("field-edit", { bubbles: true, detail: { key: this.field.key, value } }),
    )
  }
}

customElements.define("bench-form-field", FormField)
