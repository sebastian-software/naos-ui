// Registration form for Solid 2: every value is a signal, the errors and
// totals are memos, so an edit updates the nodes of one field and the summary.

import { For, Match, Switch, createMemo, createSignal } from "solid-js"
import { render } from "@solidjs/web"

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

function createModel(id) {
  const { values } = createParticipant(id)
  const signals = {}
  for (const key in values) signals[key] = createSignal(values[key])
  return {
    id,
    signals,
    /** The plain values, for the validation helpers. */
    snapshot() {
      const current = {}
      for (const key in signals) current[key] = signals[key][0]()
      return current
    },
  }
}

function Control(props) {
  const edit = (event) => props.setValue(event.currentTarget.value)
  return (
    <Switch
      fallback={
        <input
          class="control"
          id={props.id}
          type={props.field.kind}
          name={props.name}
          value={props.value}
          onInput={edit}
        />
      }
    >
      <Match when={props.field.kind === "textarea"}>
        <textarea
          class="control"
          id={props.id}
          name={props.name}
          value={props.value}
          onInput={edit}
        />
      </Match>
      <Match when={props.field.kind === "select"}>
        <select
          class="control"
          id={props.id}
          name={props.name}
          value={props.value}
          onChange={edit}
        >
          <option value="">Please choose</option>
          <For each={props.field.options}>
            {(option) => <option value={option}>{option}</option>}
          </For>
        </select>
      </Match>
      <Match when={props.field.kind === "radio"}>
        <For each={props.field.options}>
          {(option) => (
            <label class="choice">
              <input
                class="control"
                type="radio"
                name={props.name}
                value={option}
                checked={props.value === option}
                onChange={() => props.setValue(option)}
              />
              {option}
            </label>
          )}
        </For>
      </Match>
      <Match when={props.field.kind === "checkbox"}>
        <input
          class="control"
          id={props.id}
          type="checkbox"
          name={props.name}
          value="yes"
          checked={props.value === "yes"}
          onChange={(event) => props.setValue(event.currentTarget.checked ? "yes" : "")}
        />
      </Match>
    </Switch>
  )
}

function Field(props) {
  const error = createMemo(() => fieldError(props.field, props.value, props.submitted))
  const id = () => `p${props.participantId}-${props.field.key}`
  return (
    <div class={error() ? "field field--invalid" : "field"} data-field={props.field.key}>
      <Switch
        fallback={
          <label class="field-label" for={id()}>
            {props.field.label}
          </label>
        }
      >
        <Match when={props.field.kind === "radio"}>
          <span class="field-label">{props.field.label}</span>
        </Match>
      </Switch>
      <Control
        field={props.field}
        id={id()}
        name={`p${props.participantId}.${props.field.key}`}
        value={props.value}
        setValue={props.setValue}
      />
      <p class="field-error">{error()}</p>
    </div>
  )
}

function Participant(props) {
  return (
    <div class="participant">
      <div class="participant-title">{`Participant ${props.model.id}`}</div>
      <For each={fields}>
        {(field) => (
          <Field
            field={field}
            participantId={props.model.id}
            submitted={props.submitted}
            value={props.model.signals[field.key][0]()}
            setValue={props.model.signals[field.key][1]}
          />
        )}
      </For>
    </div>
  )
}

function RegistrationApp() {
  const [participants, setParticipants] = createSignal([])
  const [submitted, setSubmitted] = createSignal(false)
  const [result, setResult] = createSignal("")
  const snapshots = createMemo(() => participants().map((model) => model.snapshot()))
  const filled = createMemo(() => snapshots().reduce((sum, values) => sum + countFilled(values), 0))
  const countAll = (after) =>
    snapshots().reduce((sum, values) => sum + countErrors(values, after), 0)
  const errors = createMemo(() => countAll(submitted()))

  const reset = () => {
    setSubmitted(false)
    setResult("")
  }
  const open = (count) => {
    setParticipants(Array.from({ length: count }, (_, index) => createModel(index + 1)))
    reset()
  }
  const clear = () => {
    for (const { signals } of participants()) for (const key in signals) signals[key][1]("")
    reset()
  }
  const submit = (event) => {
    event.preventDefault()
    const count = countAll(true)
    setResult(count > 0 ? `Please fix ${errorText(count)}` : submitForm(event.currentTarget))
    setSubmitted(true)
  }

  return (
    <section class="registration-app">
      <div class="toolbar">
        <button type="button" id="open-small" onClick={() => open(SMALL)}>
          Small form
        </button>
        <button type="button" id="open-large" onClick={() => open(LARGE)}>
          Large form
        </button>
        <button
          type="button"
          id="add"
          onClick={() => setParticipants((list) => [...list, createModel(list.length + 1)])}
        >
          Add participant
        </button>
        <button type="button" id="close" onClick={() => open(0)}>
          Close
        </button>
      </div>
      <form class="registration" novalidate onSubmit={submit}>
        <div class="summary">
          <span class="progress">
            {`${filled()} of ${participants().length * requiredFields.length} required fields filled`}
          </span>
          <span class="error-count">{errorText(errors())}</span>
        </div>
        <div class="participants">
          <For each={participants()}>
            {(model) => <Participant model={model} submitted={submitted()} />}
          </For>
        </div>
        <div class="actions">
          <button type="submit" class="submit">
            Submit
          </button>
          <button type="button" class="reset" onClick={clear}>
            Reset
          </button>
          <output class="result">{result()}</output>
        </div>
      </form>
    </section>
  )
}

render(() => <RegistrationApp />, document.getElementById("main"))
