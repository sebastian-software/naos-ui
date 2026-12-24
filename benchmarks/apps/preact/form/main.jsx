// Registration form for Preact with Signals: every value is a signal, errors
// and totals are computed and bound straight into the JSX, so an edit
// updates its nodes without rendering a component.

import { batch, computed, signal, useComputed } from "@preact/signals"
import { For } from "@preact/signals/utils"
import { render } from "preact"

import {
  LARGE,
  SMALL,
  countErrors,
  countFilled,
  createParticipant,
  errorText,
  fieldError,
  fields,
  requiredFields,
  submitForm,
} from "../../../shared/form-data.js"

const participants = signal([])
const submitted = signal(false)
const result = signal("")

function createModel(id) {
  const { values } = createParticipant(id)
  const signals = {}
  for (const key in values) signals[key] = signal(values[key])
  /** The plain values, for the validation helpers. */
  const snapshot = computed(() => {
    const current = {}
    for (const key in signals) current[key] = signals[key].value
    return current
  })
  return {
    errors: computed(() => countErrors(snapshot.value, submitted.value)),
    filled: computed(() => countFilled(snapshot.value)),
    id,
    signals,
    snapshot,
  }
}

const progress = computed(() => {
  const filled = participants.value.reduce((sum, model) => sum + model.filled.value, 0)
  return `${filled} of ${participants.value.length * requiredFields.length} required fields filled`
})
const errors = computed(() =>
  errorText(participants.value.reduce((sum, model) => sum + model.errors.value, 0)),
)

const reset = () => {
  submitted.value = false
  result.value = ""
}
const open = (count) =>
  batch(() => {
    participants.value = Array.from({ length: count }, (_, index) => createModel(index + 1))
    reset()
  })
const clear = () =>
  batch(() => {
    for (const { signals } of participants.value) for (const key in signals) signals[key].value = ""
    reset()
  })
const add = () => {
  participants.value = [...participants.value, createModel(participants.value.length + 1)]
}
const submit = (event) => {
  event.preventDefault()
  const count = participants.value.reduce(
    (sum, { snapshot }) => sum + countErrors(snapshot.value, true),
    0,
  )
  batch(() => {
    result.value =
      count > 0 ? `Please fix ${errorText(count)}` : submitForm(event.currentTarget)
    submitted.value = true
  })
}

function Radio({ name, option, value }) {
  const checked = useComputed(() => value.value === option)
  return (
    <label class="choice">
      <input
        class="control"
        type="radio"
        name={name}
        value={option}
        checked={checked}
        onChange={() => (value.value = option)}
      />
      {option}
    </label>
  )
}

function Checkbox({ id, name, value }) {
  const checked = useComputed(() => value.value === "yes")
  return (
    <input
      class="control"
      id={id}
      type="checkbox"
      name={name}
      value="yes"
      checked={checked}
      onChange={(event) => (value.value = event.currentTarget.checked ? "yes" : "")}
    />
  )
}

function Control({ field, id, name, value }) {
  const edit = (event) => (value.value = event.currentTarget.value)
  switch (field.kind) {
    case "textarea":
      return <textarea class="control" id={id} name={name} value={value} onInput={edit} />
    case "select":
      return (
        <select class="control" id={id} name={name} value={value} onChange={edit}>
          <option value="">Please choose</option>
          {field.options.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      )
    case "radio":
      return field.options.map((option) => (
        <Radio key={option} name={name} option={option} value={value} />
      ))
    case "checkbox":
      return <Checkbox id={id} name={name} value={value} />
    default:
      return (
        <input class="control" id={id} type={field.kind} name={name} value={value} onInput={edit} />
      )
  }
}

function Field({ field, participantId, value }) {
  const error = useComputed(() => fieldError(field, value.value, submitted.value))
  const fieldClass = useComputed(() => (error.value ? "field field--invalid" : "field"))
  const id = `p${participantId}-${field.key}`
  return (
    <div class={fieldClass} data-field={field.key}>
      {field.kind === "radio" ? (
        <span class="field-label">{field.label}</span>
      ) : (
        <label class="field-label" for={id}>
          {field.label}
        </label>
      )}
      <Control field={field} id={id} name={`p${participantId}.${field.key}`} value={value} />
      <p class="field-error">{error}</p>
    </div>
  )
}

function Participant({ model }) {
  return (
    <div class="participant">
      <div class="participant-title">{`Participant ${model.id}`}</div>
      {fields.map((field) => (
        <Field
          key={field.key}
          field={field}
          participantId={model.id}
          value={model.signals[field.key]}
        />
      ))}
    </div>
  )
}

const getModelId = (model) => model.id

function RegistrationApp() {
  return (
    <section class="registration-app">
      <div class="toolbar">
        <button type="button" id="open-small" onClick={() => open(SMALL)}>
          Small form
        </button>
        <button type="button" id="open-large" onClick={() => open(LARGE)}>
          Large form
        </button>
        <button type="button" id="add" onClick={add}>
          Add participant
        </button>
        <button type="button" id="close" onClick={() => open(0)}>
          Close
        </button>
      </div>
      <form class="registration" noValidate onSubmit={submit}>
        <div class="summary">
          <span class="progress">{progress}</span>
          <span class="error-count">{errors}</span>
        </div>
        <div class="participants">
          <For each={participants} getKey={getModelId}>
            {(model) => <Participant model={model} />}
          </For>
        </div>
        <div class="actions">
          <button type="submit" class="submit">
            Submit
          </button>
          <button type="button" class="reset" onClick={clear}>
            Reset
          </button>
          <output class="result">{result}</output>
        </div>
      </form>
    </section>
  )
}

render(<RegistrationApp />, document.getElementById("main"))
