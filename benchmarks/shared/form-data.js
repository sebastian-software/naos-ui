// Fields, validation and sample data of the `form` benchmark: a registration
// form with 12 fields per participant.

import { createRandom } from "./random.js"

export const SMALL = 4
export const LARGE = 40

/** @type {import("./form-data.js").Field[]} */
export const fields = [
  { key: "firstName", kind: "text", label: "First name", required: true },
  { key: "lastName", kind: "text", label: "Last name", required: true },
  { key: "email", kind: "email", label: "Email", required: true },
  { key: "phone", kind: "tel", label: "Phone", required: false },
  { key: "age", kind: "number", label: "Age", required: true },
  { key: "street", kind: "text", label: "Street", required: false },
  { key: "city", kind: "text", label: "City", required: true },
  {
    key: "country",
    kind: "select",
    label: "Country",
    options: ["Austria", "Belgium", "Denmark", "France", "Germany", "Italy", "Spain", "Sweden"],
    required: true,
  },
  {
    key: "contact",
    kind: "radio",
    label: "Contact me by",
    options: ["Email", "Phone", "Post"],
    required: true,
  },
  { key: "newsletter", kind: "checkbox", label: "Send me the newsletter", required: false },
  { key: "terms", kind: "checkbox", label: "I accept the terms", required: true },
  { key: "notes", kind: "textarea", label: "Notes", required: false },
]

export const requiredFields = fields.filter((field) => field.required)

/** @returns {import("./form-data.js").Values} */
export function emptyValues() {
  return {
    age: "",
    city: "",
    contact: "",
    country: "",
    email: "",
    firstName: "",
    lastName: "",
    newsletter: "",
    notes: "",
    phone: "",
    street: "",
    terms: "",
  }
}

/** @returns {import("./form-data.js").Participant} */
export function createParticipant(id) {
  return { id, values: emptyValues() }
}

/** Messages for values that are not valid; a missing value has its own message. */
export const messages = {
  age: "Enter a number from 16 to 99",
  email: "Enter a valid email address",
  phone: "Enter a valid phone number",
}

/** @param {import("./form-data.js").Field} field */
export const requiredMessage = (field) => `${field.label} is required`

/**
 * The error to show for a value. Missing values only count after a submit.
 *
 * @param {import("./form-data.js").Field} field
 * @param {string} value
 * @param {boolean} submitted
 */
export function fieldError(field, value, submitted) {
  if (value === "") return submitted && field.required ? requiredMessage(field) : ""
  if (field.kind === "email") return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value) ? "" : messages.email
  if (field.kind === "tel") return /^\+?[0-9 ]{6,}$/.test(value) ? "" : messages.phone
  if (field.kind === "number") return +value >= 16 && +value <= 99 ? "" : messages.age
  return ""
}

/**
 * @param {import("./form-data.js").Values} values
 * @returns {number} Required fields that have a value.
 */
export function countFilled(values) {
  let count = 0
  for (const field of requiredFields) if (values[field.key] !== "") count += 1
  return count
}

/**
 * @param {import("./form-data.js").Values} values
 * @param {boolean} submitted
 */
export function countErrors(values, submitted) {
  let count = 0
  for (const field of fields) if (fieldError(field, values[field.key], submitted)) count += 1
  return count
}

/** @param {HTMLFormElement} form What the form would send, without empty values. */
export function submitForm(form) {
  let count = 0
  for (const value of new FormData(form).values()) if (value !== "") count += 1
  return `Sent ${count} values`
}

/** @param {number} errors */
export const errorText = (errors) => (errors === 1 ? "1 error" : `${errors} errors`)

/**
 * Valid values for the participant with this id.
 *
 * @param {number} id
 * @returns {import("./form-data.js").Values}
 */
export function sampleValues(id) {
  const random = createRandom(0xf0 + id)
  const pick = (values) => values[random(values.length)]
  const firstName = pick(["Ada", "Grace", "Linus", "Barbara", "Dennis", "Margaret"])
  const lastName = pick(["Lovelace", "Hopper", "Torvalds", "Liskov", "Ritchie", "Hamilton"])
  return {
    age: String(random(60) + 20),
    city: pick(["Vienna", "Ghent", "Aarhus", "Lyon", "Mainz", "Turin", "Seville", "Malmö"]),
    contact: pick(fields[8].options),
    country: pick(fields[7].options),
    email: `${firstName}.${lastName}${id}@example.com`.toLowerCase(),
    firstName,
    lastName,
    newsletter: random(2) === 0 ? "" : "yes",
    notes: `Arrives at ${random(12) + 8}:30`,
    phone: `+49 ${random(9_000_000) + 1_000_000}`,
    street: `Main Street ${random(200) + 1}`,
    terms: "yes",
  }
}
