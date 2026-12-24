// Hand-optimized dbmon: every row keeps its nodes and the values it shows,
// a tick writes only what differs.

import { databasesAt } from "../../../shared/dbmon-data.js"

const body = document.querySelector(".dbmon tbody")
const template = document.createElement("template")
template.innerHTML = `<tr><td class="dbname"> </td><td class="query-count"><span> </span></td>${'<td> <div class="popover"> </div></td>'.repeat(5)}</tr>`
const prototype = template.content.firstChild

let tick = 0
/** @type {{ count: Text, database: object, label: HTMLElement, queries: { cell: HTMLElement, elapsed: Text, statement: Text }[] }[]} */
let rows = []

function createRow(database) {
  const row = prototype.cloneNode(true)
  const name = row.firstChild
  const label = name.nextSibling.firstChild
  const queries = []
  name.firstChild.nodeValue = database.name
  for (let cell = name.nextSibling.nextSibling; cell; cell = cell.nextSibling) {
    const query = database.queries[queries.length]
    const elapsed = cell.firstChild
    const statement = elapsed.nextSibling.firstChild
    cell.className = query.className
    elapsed.nodeValue = query.elapsed
    statement.nodeValue = query.statement
    queries.push({ cell, elapsed, statement })
  }
  label.className = database.countClass
  label.firstChild.nodeValue = database.count
  body.appendChild(row)
  return { count: label.firstChild, database, label, queries }
}

function patchRow(row, database) {
  const previous = row.database
  row.database = database
  if (previous.count !== database.count) row.count.nodeValue = database.count
  if (previous.countClass !== database.countClass) row.label.className = database.countClass
  for (let index = 0; index < 5; index += 1) {
    const { cell, elapsed, statement } = row.queries[index]
    const before = previous.queries[index]
    const query = database.queries[index]
    if (before.className !== query.className) cell.className = query.className
    if (before.elapsed !== query.elapsed) elapsed.nodeValue = query.elapsed
    if (before.statement !== query.statement) statement.nodeValue = query.statement
  }
}

document.querySelector("#mount").addEventListener("click", () => {
  tick = 0
  body.textContent = ""
  rows = databasesAt(0).map(createRow)
})

document.querySelector("#tick").addEventListener("click", () => {
  tick += 1
  const databases = databasesAt(tick)
  for (let index = 0; index < rows.length; index += 1) patchRow(rows[index], databases[index])
})

document.querySelector("#unmount").addEventListener("click", () => {
  body.textContent = ""
  rows = []
})
