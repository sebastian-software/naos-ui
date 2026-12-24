// Registration form for Lit 3: immutable participants in reactive state, a
// custom element per participant and a form-associated one per field, so an
// edit renders the app, one participant and one field.

import { LitElement, html, unsafeCSS } from "lit"
import { repeat } from "lit/directives/repeat.js"

import css from "../../../shared/form.css?inline"
import {
  LARGE,
  SMALL,
  countErrors,
  countFilled,
  createParticipant,
  errorText,
  requiredFields,
  submitForm,
} from "../../../shared/form-data.js"
import "./form-participant.js"

class RegistrationApp extends LitElement {
  static properties = {
    _participants: { state: true },
    _result: { state: true },
    _submitted: { state: true },
  }

  static styles = unsafeCSS(css)

  constructor() {
    super()
    this._open(0)
  }

  render() {
    const participants = this._participants
    const filled = participants.reduce((sum, { values }) => sum + countFilled(values), 0)
    return html`<section class="registration-app">
      <div class="toolbar">
        <button type="button" id="open-small" @click=${() => this._open(SMALL)}>Small form</button>
        <button type="button" id="open-large" @click=${() => this._open(LARGE)}>Large form</button>
        <button type="button" id="add" @click=${this._add}>Add participant</button>
        <button type="button" id="close" @click=${() => this._open(0)}>Close</button>
      </div>
      <form class="registration" novalidate @submit=${this._submit} @participant-edit=${this._edit}>
        <div class="summary">
          <span class="progress"
            >${filled} of ${participants.length * requiredFields.length} required fields
            filled</span
          >
          <span class="error-count">${errorText(this._countErrors(this._submitted))}</span>
        </div>
        <div class="participants">
          ${repeat(
            participants,
            (participant) => participant.id,
            (participant) =>
              html`<bench-form-participant
                .participant=${participant}
                .submitted=${this._submitted}
              ></bench-form-participant>`,
          )}
        </div>
        <div class="actions">
          <button type="submit" class="submit">Submit</button>
          <button type="button" class="reset" @click=${() => this._open(participants.length)}>
            Reset
          </button>
          <output class="result">${this._result}</output>
        </div>
      </form>
    </section>`
  }

  _countErrors(submitted) {
    return this._participants.reduce((sum, { values }) => sum + countErrors(values, submitted), 0)
  }

  _open(count) {
    this._participants = Array.from({ length: count }, (_, index) => createParticipant(index + 1))
    this._result = ""
    this._submitted = false
  }

  _add() {
    this._participants = [...this._participants, createParticipant(this._participants.length + 1)]
  }

  _edit(event) {
    const { id, key, value } = event.detail
    this._participants = this._participants.map((participant) =>
      participant.id === id ? { id, values: { ...participant.values, [key]: value } } : participant,
    )
  }

  _submit(event) {
    event.preventDefault()
    const count = this._countErrors(true)
    this._result = count > 0 ? `Please fix ${errorText(count)}` : submitForm(event.currentTarget)
    this._submitted = true
  }
}

customElements.define("bench-registration-app", RegistrationApp)
