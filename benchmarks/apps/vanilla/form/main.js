// Hand-optimized form: one cloned template per participant, delegated
// listeners, running totals and only the changed field is touched per edit.

import {
  LARGE,
  SMALL,
  createParticipant,
  errorText,
  fieldError,
  fields,
  requiredFields,
  submitForm,
} from "../../../shared/form-data.js"

const form = document.querySelector(".registration")
const list = form.querySelector(".participants")
const progress = form.querySelector(".progress").firstChild
const errorCount = form.querySelector(".error-count").firstChild
const result = form.querySelector(".result")

const controlMarkup = {
  checkbox: () => '<input class="control" type="checkbox" value="yes">',
  radio: ({ options }) =>
    options
      .map(
        (option) =>
          `<label class="choice"><input class="control" type="radio" value="${option}">${option}</label>`,
      )
      .join(""),
  select: ({ options }) =>
    `<select class="control"><option value="">Please choose</option>${options
      .map((option) => `<option value="${option}">${option}</option>`)
      .join("")}</select>`,
  textarea: () => '<textarea class="control"></textarea>',
}

function fieldMarkup(field) {
  const control =
    controlMarkup[field.kind]?.(field) ?? `<input class="control" type="${field.kind}">`
  const label =
    field.kind === "radio"
      ? `<span class="field-label">${field.label}</span>`
      : `<label class="field-label">${field.label}</label>`
  return `<div class="field" data-field="${field.key}">${label}${control}<p class="field-error"></p></div>`
}

const template = document.createElement("template")
template.innerHTML = `<div class="participant"><div class="participant-title"> </div>${fields.map(fieldMarkup).join("")}</div>`
const prototype = template.content.firstChild

/** @type {{ cells: object[], values: Record<string, string> }[]} */
let participants = []
let submitted = false
let filled = 0
let errors = 0

function renderSummary() {
  progress.nodeValue = `${filled} of ${participants.length * requiredFields.length} required fields filled`
  errorCount.nodeValue = errorText(errors)
}

function appendParticipant(parent) {
  const { id, values } = createParticipant(participants.length + 1)
  const element = prototype.cloneNode(true)
  element.firstChild.firstChild.nodeValue = `Participant ${id}`
  const cells = []
  let node = element.firstChild
  for (const field of fields) {
    node = node.nextSibling
    const controls = node.querySelectorAll(".control")
    const cell = { controls, error: "", errorElement: node.lastChild, field, node, values }
    for (const control of controls) {
      control.name = `p${id}.${field.key}`
      control.cell = cell
    }
    if (field.kind !== "radio") {
      controls[0].id = `p${id}-${field.key}`
      node.firstChild.htmlFor = controls[0].id
    }
    cells.push(cell)
  }
  participants.push({ cells, values })
  parent.appendChild(element)
}

function updateError(cell) {
  const error = fieldError(cell.field, cell.values[cell.field.key], submitted)
  if (error === cell.error) return
  if (!cell.error || !error) {
    errors += error ? 1 : -1
    cell.node.className = error ? "field field--invalid" : "field"
  }
  cell.error = error
  cell.errorElement.textContent = error
}

function show(count) {
  participants = []
  submitted = false
  filled = 0
  errors = 0
  result.textContent = ""
  const fragment = document.createDocumentFragment()
  for (let index = 0; index < count; index += 1) appendParticipant(fragment)
  list.replaceChildren(fragment)
  renderSummary()
}

function edit(cell, value) {
  const { field, values } = cell
  const previous = values[field.key]
  if (previous === value) return
  values[field.key] = value
  if (field.required && (previous === "") !== (value === "")) filled += value === "" ? -1 : 1
  updateError(cell)
  renderSummary()
}

list.addEventListener("input", ({ target }) => {
  if (target.type === "checkbox") edit(target.cell, target.checked ? "yes" : "")
  else edit(target.cell, target.value)
})

form.addEventListener("submit", (event) => {
  event.preventDefault()
  submitted = true
  for (const { cells } of participants) for (const cell of cells) updateError(cell)
  renderSummary()
  result.textContent = errors > 0 ? `Please fix ${errorText(errors)}` : submitForm(form)
})

form.querySelector(".reset").addEventListener("click", () => {
  submitted = false
  filled = 0
  result.textContent = ""
  for (const { cells } of participants) {
    for (const cell of cells) {
      if (cell.values[cell.field.key] !== "") {
        cell.values[cell.field.key] = ""
        if (cell.field.kind === "radio" || cell.field.kind === "checkbox")
          for (const control of cell.controls) control.checked = false
        else cell.controls[0].value = ""
      }
      updateError(cell)
    }
  }
  renderSummary()
})

document.querySelector("#open-small").addEventListener("click", () => show(SMALL))
document.querySelector("#open-large").addEventListener("click", () => show(LARGE))
document.querySelector("#close").addEventListener("click", () => show(0))
document.querySelector("#add").addEventListener("click", () => {
  appendParticipant(list)
  renderSummary()
})
