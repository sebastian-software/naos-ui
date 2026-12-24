// Plain module for the form model (see todomvc/src/todos.ts).

import {
  countErrors,
  countFilled,
  createParticipant,
  errorText,
  fieldError,
  fields,
  requiredFields,
  submitForm,
  type Field,
  type FieldKey,
  type Participant,
} from "../../../../shared/form-data.js"

const byKey = Object.fromEntries(fields.map((field) => [field.key, field])) as Record<
  FieldKey,
  Field
>
export const countries = byKey.country.options!
export const contacts = byKey.contact.options!

export type Registration = {
  participants: Participant[]
  result: string
  submitted: boolean
}

/** An empty form. */
export function openForm(count: number): Registration {
  return {
    participants: Array.from({ length: count }, (_, index) => createParticipant(index + 1)),
    result: "",
    submitted: false,
  }
}

export function withParticipant(registration: Registration): Registration {
  const { participants } = registration
  return {
    ...registration,
    participants: [...participants, createParticipant(participants.length + 1)],
  }
}

export function withValue(
  registration: Registration,
  id: number,
  key: FieldKey,
  value: string,
): Registration {
  return {
    ...registration,
    participants: registration.participants.map((participant) =>
      participant.id === id ? { id, values: { ...participant.values, [key]: value } } : participant,
    ),
  }
}

/** Shows all errors, or what the form sends when there are none. */
export function submit({ participants }: Registration, form: HTMLFormElement): Registration {
  const errors = totalErrors(participants, true)
  return {
    participants,
    result: errors > 0 ? `Please fix ${errorText(errors)}` : submitForm(form),
    submitted: true,
  }
}

export function errorOf(participant: Participant, key: FieldKey, submitted: boolean): string {
  return fieldError(byKey[key], participant.values[key], submitted)
}

export function progressText(participants: Participant[]): string {
  let filled = 0
  for (const participant of participants) filled += countFilled(participant.values)
  return `${filled} of ${participants.length * requiredFields.length} required fields filled`
}

export function totalErrors(participants: Participant[], submitted: boolean): number {
  let errors = 0
  for (const participant of participants) errors += countErrors(participant.values, submitted)
  return errors
}
