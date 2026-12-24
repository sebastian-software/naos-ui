// Registration form for React 19: controlled fields, a reducer with immutable
// participants and a memoized Participant and Field, so an edit renders the
// app, one participant and one field.

import { memo, useReducer } from "react"
import { createRoot } from "react-dom/client"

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

const createState = (count) => ({
  participants: Array.from({ length: count }, (_, index) => createParticipant(index + 1)),
  result: "",
  submitted: false,
})

function formReducer(state, action) {
  switch (action.type) {
    case "OPEN":
      return createState(action.count)
    case "ADD":
      return {
        ...state,
        participants: [...state.participants, createParticipant(state.participants.length + 1)],
      }
    case "EDIT":
      return {
        ...state,
        participants: state.participants.map((participant) =>
          participant.id === action.id
            ? { ...participant, values: { ...participant.values, [action.key]: action.value } }
            : participant,
        ),
      }
    case "SUBMIT":
      return { ...state, result: action.result, submitted: true }
    default:
      return state
  }
}

function Control({ field, id, name, value, onEdit }) {
  switch (field.kind) {
    case "textarea":
      return (
        <textarea
          className="control"
          id={id}
          name={name}
          value={value}
          onChange={(event) => onEdit(event.target.value)}
        />
      )
    case "select":
      return (
        <select
          className="control"
          id={id}
          name={name}
          value={value}
          onChange={(event) => onEdit(event.target.value)}
        >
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
        <label key={option} className="choice">
          <input
            className="control"
            type="radio"
            name={name}
            value={option}
            checked={value === option}
            onChange={() => onEdit(option)}
          />
          {option}
        </label>
      ))
    case "checkbox":
      return (
        <input
          className="control"
          id={id}
          type="checkbox"
          name={name}
          value="yes"
          checked={value === "yes"}
          onChange={(event) => onEdit(event.target.checked ? "yes" : "")}
        />
      )
    default:
      return (
        <input
          className="control"
          id={id}
          type={field.kind}
          name={name}
          value={value}
          onChange={(event) => onEdit(event.target.value)}
        />
      )
  }
}

const Field = memo(function Field({ field, participantId, value, submitted, dispatch }) {
  const error = fieldError(field, value, submitted)
  const id = `p${participantId}-${field.key}`
  return (
    <div className={error ? "field field--invalid" : "field"} data-field={field.key}>
      {field.kind === "radio" ? (
        <span className="field-label">{field.label}</span>
      ) : (
        <label className="field-label" htmlFor={id}>
          {field.label}
        </label>
      )}
      <Control
        field={field}
        id={id}
        name={`p${participantId}.${field.key}`}
        value={value}
        onEdit={(next) =>
          dispatch({ type: "EDIT", id: participantId, key: field.key, value: next })
        }
      />
      <p className="field-error">{error}</p>
    </div>
  )
})

const Participant = memo(function Participant({ participant, submitted, dispatch }) {
  return (
    <div className="participant">
      <div className="participant-title">{`Participant ${participant.id}`}</div>
      {fields.map((field) => (
        <Field
          key={field.key}
          field={field}
          participantId={participant.id}
          value={participant.values[field.key]}
          submitted={submitted}
          dispatch={dispatch}
        />
      ))}
    </div>
  )
})

function RegistrationApp() {
  const [{ participants, result, submitted }, dispatch] = useReducer(formReducer, 0, createState)
  const filled = participants.reduce((sum, { values }) => sum + countFilled(values), 0)
  const errors = participants.reduce((sum, { values }) => sum + countErrors(values, submitted), 0)

  const submit = (event) => {
    event.preventDefault()
    const count = participants.reduce((sum, { values }) => sum + countErrors(values, true), 0)
    dispatch({
      result: count > 0 ? `Please fix ${errorText(count)}` : submitForm(event.currentTarget),
      type: "SUBMIT",
    })
  }
  const open = (count) => dispatch({ type: "OPEN", count })

  return (
    <section className="registration-app">
      <div className="toolbar">
        <button type="button" id="open-small" onClick={() => open(SMALL)}>
          Small form
        </button>
        <button type="button" id="open-large" onClick={() => open(LARGE)}>
          Large form
        </button>
        <button type="button" id="add" onClick={() => dispatch({ type: "ADD" })}>
          Add participant
        </button>
        <button type="button" id="close" onClick={() => open(0)}>
          Close
        </button>
      </div>
      <form className="registration" noValidate onSubmit={submit}>
        <div className="summary">
          <span className="progress">
            {`${filled} of ${participants.length * requiredFields.length} required fields filled`}
          </span>
          <span className="error-count">{errorText(errors)}</span>
        </div>
        <div className="participants">
          {participants.map((participant) => (
            <Participant
              key={participant.id}
              participant={participant}
              submitted={submitted}
              dispatch={dispatch}
            />
          ))}
        </div>
        <div className="actions">
          <button type="submit" className="submit">
            Submit
          </button>
          <button type="button" className="reset" onClick={() => open(participants.length)}>
            Reset
          </button>
          <output className="result">{result}</output>
        </div>
      </form>
    </section>
  )
}

createRoot(document.getElementById("main")).render(<RegistrationApp />)
