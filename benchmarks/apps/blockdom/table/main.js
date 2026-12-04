// Keyed table for blockdom, ported from js-framework-benchmark
// (frameworks/keyed/blockdom): block templates, synthetic (delegated) click
// handlers on the rows and a per-row memo cache, so unchanged rows reuse
// their block and are skipped by the patch.

import { createBlock, list, mount, patch, withKey } from "blockdom"

import { buildData } from "../../../shared/data.js"

function createStore(onUpdate) {
  let rows = []
  let selectedRowId = null

  return {
    get rows() {
      return rows
    },
    get selectedRowId() {
      return selectedRowId
    },
    run() {
      rows = buildData(1000)
      selectedRowId = null
      onUpdate()
    },
    runLots() {
      rows = buildData(10000)
      selectedRowId = null
      onUpdate()
    },
    add() {
      rows = rows.concat(buildData(1000))
      onUpdate()
    },
    update() {
      let index = 0
      while (index < rows.length) {
        rows[index].label = rows[index].label + " !!!"
        index += 10
      }
      onUpdate()
    },
    clear() {
      rows = []
      selectedRowId = null
      onUpdate()
    },
    swapRows() {
      if (rows.length > 998) {
        const tmp = rows[1]
        rows[1] = rows[998]
        rows[998] = tmp
      }
      onUpdate()
    },
    selectRow(id) {
      selectedRowId = id
      onUpdate()
    },
    removeRow(id) {
      rows.splice(
        rows.findIndex((row) => row.id === id),
        1,
      )
      onUpdate()
    },
  }
}

// ---------------------------------------------------------------------------

// blockdom drops whitespace-only text nodes when it compiles a block.
const rowBlock = createBlock(`
  <tr block-attribute-2="class">
    <td class="col-md-1"><block-text-0/></td>
    <td class="col-md-4">
      <a block-handler-3="click.synthetic"><block-text-1/></a>
    </td>
    <td class="col-md-1">
      <a block-handler-4="click.synthetic">
        <span class="remove" aria-hidden="true" />
      </a>
    </td>
    <td class="col-md-6"/>
  </tr>`)

const mainBlock = createBlock(`
  <div class="container">
    <div class="jumbotron">
      <h1>blockdom (keyed)</h1>
      <div class="actions">
        <button type="button" id="run" block-handler-0="click">Create 1,000 rows</button>
        <button type="button" id="runlots" block-handler-1="click">Create 10,000 rows</button>
        <button type="button" id="add" block-handler-2="click">Append 1,000 rows</button>
        <button type="button" id="update" block-handler-3="click">Update every 10th row</button>
        <button type="button" id="clear" block-handler-4="click">Clear</button>
        <button type="button" id="swaprows" block-handler-5="click">Swap Rows</button>
      </div>
    </div>
    <table>
      <tbody>
        <block-child-0/>
      </tbody>
    </table>
  </div>`)

// ---------------------------------------------------------------------------

function render(store, cache, nextCache) {
  const data = [store.run, store.runLots, store.add, store.update, store.clear, store.swapRows]
  const { rows, selectedRowId } = store

  return mainBlock(data, [
    list(
      rows.map((row) => {
        const isSelected = row.id === selectedRowId
        const elem = cache[row.id]
        if (elem) {
          if (elem.memo[0] === row.label && elem.memo[1] === isSelected) {
            return (nextCache[row.id] = elem)
          }
        }
        const result = rowBlock([
          row.id,
          row.label,
          isSelected ? "danger" : "",
          [store.selectRow, row.id],
          [store.removeRow, row.id],
        ])
        result.memo = [row.label, isSelected]
        nextCache[row.id] = result
        return withKey(result, row.id)
      }),
    ),
  ])
}

// ---------------------------------------------------------------------------

const store = createStore(update)

let cache = {}
const app = render(store, {}, cache)
mount(app, document.getElementById("main"))

function update() {
  const nextCache = {}
  patch(app, render(store, cache, nextCache))
  cache = nextCache
}
