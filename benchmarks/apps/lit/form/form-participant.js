import { LitElement, html } from "lit"

import { fieldError, fields } from "../../../shared/form-data.js"
import "./form-field.js"

/**
 * The fields of one participant. It renders into its light DOM: a
 * form-associated element only belongs to a form in the same tree.
 */
class FormParticipant extends LitElement {
  static properties = {
    participant: { attribute: false },
    submitted: { attribute: false },
  }

  createRenderRoot() {
    return this
  }

  render() {
    const { id, values } = this.participant
    return html`<div class="participant" @field-edit=${this._edit}>
      <div class="participant-title">Participant ${id}</div>
      ${fields.map(
        (field) =>
          html`<bench-form-field
            name=${`p${id}.${field.key}`}
            .field=${field}
            .value=${values[field.key]}
            .error=${fieldError(field, values[field.key], this.submitted)}
          ></bench-form-field>`,
      )}
    </div>`
  }

  _edit(event) {
    event.stopPropagation()
    this.dispatchEvent(
      new CustomEvent("participant-edit", {
        bubbles: true,
        detail: { ...event.detail, id: this.participant.id },
      }),
    )
  }
}

customElements.define("bench-form-participant", FormParticipant)
