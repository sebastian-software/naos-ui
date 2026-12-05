import {
  Virtualizer,
  elementScroll,
  observeElementOffset,
  observeElementRect,
} from "@tanstack/virtual-core"

import "../../../shared/virtual-list.css"
import { buildVirtualRows } from "../../../shared/virtual-data.js"

const list = document.getElementById("vlist")
let rows = []

const topSpacer = document.createElement("li")
topSpacer.setAttribute("aria-hidden", "true")
topSpacer.setAttribute("role", "presentation")
topSpacer.setAttribute("data-naos-virtual-spacer", "")
topSpacer.style.cssText = "list-style:none;padding:0;margin:0;border:0;pointer-events:none"

const bottomSpacer = document.createElement("li")
bottomSpacer.setAttribute("aria-hidden", "true")
bottomSpacer.setAttribute("role", "presentation")
bottomSpacer.setAttribute("data-naos-virtual-spacer", "")
bottomSpacer.style.cssText = "list-style:none;padding:0;margin:0;border:0;pointer-events:none"

const records = new Map()

function createRowElement() {
  const li = document.createElement("li")
  li.setAttribute("role", "option")
  const idSpan = document.createElement("span")
  idSpan.className = "vid"
  const labelSpan = document.createElement("span")
  labelSpan.className = "vlabel"
  li.append(idSpan, labelSpan)
  return { li, idSpan, labelSpan, id: null, label: null, setSize: -1, posInSet: -1 }
}

function render() {
  const virtualItems = virtualizer.getVirtualItems()
  const totalCount = rows.length
  const totalSize = virtualizer.getTotalSize()

  if (totalCount === 0 || virtualItems.length === 0) {
    records.clear()
    list.replaceChildren()
    return
  }

  const nextRecords = new Map()
  const nodes = []
  const firstStart = virtualItems[0].start
  const lastEnd = virtualItems[virtualItems.length - 1].end
  const trailing = Math.max(0, totalSize - lastEnd)

  if (firstStart > 0) {
    topSpacer.style.blockSize = `${firstStart}px`
    nodes.push(topSpacer)
  }

  for (let i = 0; i < virtualItems.length; i += 1) {
    const vItem = virtualItems[i]
    const row = rows[vItem.index]
    let rec = records.get(row.id)
    if (!rec) rec = createRowElement()
    if (rec.id !== row.id) {
      rec.id = row.id
      rec.li.dataset.id = String(row.id)
      rec.idSpan.textContent = String(row.id)
    }
    if (rec.label !== row.label) {
      rec.label = row.label
      rec.labelSpan.textContent = row.label
    }
    if (rec.setSize !== totalCount) {
      rec.setSize = totalCount
      rec.li.setAttribute("aria-setsize", String(totalCount))
    }
    const pos = vItem.index + 1
    if (rec.posInSet !== pos) {
      rec.posInSet = pos
      rec.li.setAttribute("aria-posinset", String(pos))
    }
    nextRecords.set(row.id, rec)
    nodes.push(rec.li)
  }

  if (trailing > 0) {
    bottomSpacer.style.blockSize = `${trailing}px`
    nodes.push(bottomSpacer)
  }

  records.clear()
  for (const [k, v] of nextRecords) records.set(k, v)
  list.replaceChildren(...nodes)
}

const virtualizer = new Virtualizer({
  count: 0,
  getScrollElement: () => list,
  estimateSize: () => 32,
  overscan: 5,
  observeElementRect,
  observeElementOffset,
  scrollToFn: elementScroll,
  onChange: () => render(),
})

virtualizer._didMount()
virtualizer._willUpdate()

function setRows(next) {
  rows = next
  virtualizer.setOptions({
    ...virtualizer.options,
    count: rows.length,
  })
  virtualizer._willUpdate()
  render()
}

document.getElementById("create10k").addEventListener("click", () => {
  setRows(buildVirtualRows(10_000))
})
document.getElementById("create100k").addEventListener("click", () => {
  setRows(buildVirtualRows(100_000))
})
document.getElementById("create1m").addEventListener("click", () => {
  setRows(buildVirtualRows(1_000_000))
})
document.getElementById("filter10").addEventListener("click", () => {
  setRows(rows.filter((_, index) => index % 10 === 0))
})
document.getElementById("update10").addEventListener("click", () => {
  setRows(
    rows.map((row, index) => (index % 10 === 0 ? { id: row.id, label: `${row.label} !!!` } : row)),
  )
})
document.getElementById("clear").addEventListener("click", () => {
  setRows([])
})
