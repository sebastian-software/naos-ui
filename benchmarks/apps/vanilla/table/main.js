// Hand-optimized keyed table: the practical speed floor for the `table`
// benchmark. Same DOM structure and behaviour as the framework versions, but
// with every trick a framework would have to earn: template row cloning,
// one delegated listener, direct text-node writes and minimal DOM moves.

import { buildData } from "../../../shared/data.js"

const tbody = document.getElementById("tbody")

const rowTemplate = document.createElement("template")
rowTemplate.innerHTML =
  '<tr><td class="col-md-1"> </td><td class="col-md-4"><a> </a></td>' +
  '<td class="col-md-1"><a><span class="remove" aria-hidden="true"></span></a></td>' +
  '<td class="col-md-6"></td></tr>'
const rowPrototype = rowTemplate.content.firstChild

/** @type {{ id: number, label: string }[]} */
let data = []
/** @type {HTMLTableRowElement[]} */
let rows = []
/** @type {HTMLTableRowElement | null} */
let selectedRow = null

function createRow(item) {
  const tr = rowPrototype.cloneNode(true)
  const idCell = tr.firstChild
  idCell.firstChild.nodeValue = item.id
  idCell.nextSibling.firstChild.firstChild.nodeValue = item.label
  tr.rowId = item.id
  return tr
}

function appendRows(items) {
  const fragment = document.createDocumentFragment()
  for (let index = 0; index < items.length; index += 1) {
    const tr = createRow(items[index])
    rows.push(tr)
    fragment.appendChild(tr)
  }
  tbody.appendChild(fragment)
}

function clear() {
  tbody.textContent = ""
  data = []
  rows = []
  selectedRow = null
}

function run(count) {
  clear()
  data = buildData(count)
  appendRows(data)
}

function add() {
  const items = buildData(1000)
  data = data.concat(items)
  appendRows(items)
}

function update() {
  for (let index = 0; index < data.length; index += 10) {
    const item = data[index]
    item.label += " !!!"
    rows[index].firstChild.nextSibling.firstChild.firstChild.nodeValue = item.label
  }
}

function swapRows() {
  if (data.length < 999) return
  const itemA = data[1]
  data[1] = data[998]
  data[998] = itemA

  const rowA = rows[1]
  const rowB = rows[998]
  const afterA = rowA.nextSibling
  tbody.insertBefore(rowA, rowB)
  tbody.insertBefore(rowB, afterA)
  rows[1] = rowB
  rows[998] = rowA
}

function select(tr) {
  if (selectedRow) selectedRow.className = ""
  selectedRow = tr
  tr.className = "danger"
}

function remove(tr) {
  const index = rows.indexOf(tr)
  if (index === -1) return
  rows.splice(index, 1)
  data.splice(index, 1)
  tr.remove()
  if (selectedRow === tr) selectedRow = null
}

tbody.addEventListener("click", (event) => {
  const link = event.target.closest("a")
  if (!link) return
  const cell = link.parentNode
  const tr = cell.parentNode
  if (cell === tr.firstChild.nextSibling) {
    select(tr)
  } else {
    remove(tr)
  }
})

document.getElementById("run").addEventListener("click", () => run(1000))
document.getElementById("runlots").addEventListener("click", () => run(10000))
document.getElementById("add").addEventListener("click", add)
document.getElementById("update").addEventListener("click", update)
document.getElementById("clear").addEventListener("click", clear)
document.getElementById("swaprows").addEventListener("click", swapRows)
