<!--
  Keyed table for Vue Vapor, ported from js-framework-benchmark
  (frameworks/keyed/vue-vapor): a shallowRef for the list that is mutated in
  place and triggered, one shallowRef per row label and delegated row clicks.
-->
<script setup vapor>
import { ref, shallowRef, triggerRef } from "vue"

import { buildData } from "../../../shared/data.js"

const selected = ref()
const rows = shallowRef([])

/** Rows from the shared generator, with the label turned into a ref. */
function buildRows(count) {
  const data = buildData(count)
  for (let i = 0; i < count; i++) {
    const row = data[i]
    data[i] = { id: row.id, label: shallowRef(row.label) }
  }
  return data
}

function add() {
  rows.value.push(...buildRows(1000))
  triggerRef(rows)
}

function remove(id) {
  rows.value.splice(
    rows.value.findIndex((d) => d.id === id),
    1,
  )
  triggerRef(rows)
}

function select(id) {
  selected.value = id
}

function run() {
  rows.value = buildRows(1000)
  selected.value = undefined
}

function update() {
  const _rows = rows.value
  for (let i = 0, len = _rows.length; i < len; i += 10) {
    _rows[i].label.value += " !!!"
  }
}

function runLots() {
  rows.value = buildRows(10000)
  selected.value = undefined
}

function clear() {
  rows.value = []
  selected.value = undefined
}

function swapRows() {
  const _rows = rows.value
  if (_rows.length > 998) {
    const d1 = _rows[1]
    const d998 = _rows[998]
    _rows[1] = d998
    _rows[998] = d1
    triggerRef(rows)
  }
}
</script>

<template>
  <div class="container">
    <div class="jumbotron">
      <h1>Vue Vapor (keyed)</h1>
      <div class="actions">
        <button type="button" id="run" @click="run">Create 1,000 rows</button>
        <button type="button" id="runlots" @click="runLots">Create 10,000 rows</button>
        <button type="button" id="add" @click="add">Append 1,000 rows</button>
        <button type="button" id="update" @click="update">Update every 10th row</button>
        <button type="button" id="clear" @click="clear">Clear</button>
        <button type="button" id="swaprows" @click="swapRows">Swap Rows</button>
      </div>
    </div>
    <table>
      <tbody>
        <tr v-for="row of rows" :key="row.id" :class="{ danger: row.id === selected }">
          <td class="col-md-1">{{ row.id }}</td>
          <td class="col-md-4">
            <a @click.delegate="select(row.id)">{{ row.label.value }}</a>
          </td>
          <td class="col-md-1">
            <a @click.delegate="remove(row.id)">
              <span class="remove" aria-hidden="true"></span>
            </a>
          </td>
          <td class="col-md-6"></td>
        </tr>
      </tbody>
    </table>
  </div>
</template>
