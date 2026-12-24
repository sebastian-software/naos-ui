export type FieldKey =
  | "firstName"
  | "lastName"
  | "email"
  | "phone"
  | "age"
  | "street"
  | "city"
  | "country"
  | "contact"
  | "newsletter"
  | "terms"
  | "notes"
export type Field = {
  key: FieldKey
  kind: "text" | "email" | "tel" | "number" | "select" | "radio" | "checkbox" | "textarea"
  label: string
  options?: string[]
  required: boolean
}
export type Values = Record<FieldKey, string>
export type Participant = { id: number; values: Values }

export const SMALL: number
export const LARGE: number
export const fields: Field[]
export const requiredFields: Field[]
export const messages: { age: string; email: string; phone: string }
export function requiredMessage(field: Field): string
export function emptyValues(): Values
export function createParticipant(id: number): Participant
export function fieldError(field: Field, value: string, submitted: boolean): string
export function countFilled(values: Values): number
export function countErrors(values: Values, submitted: boolean): number
export function submitForm(form: HTMLFormElement): string
export function errorText(errors: number): string
export function sampleValues(id: number): Values
