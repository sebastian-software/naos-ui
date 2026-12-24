<!--
  dbmon for Vue Vapor (same source as the Vue 3 app): the data of a tick is a shallowRef that is replaced as a
  whole. Rows and cells are keyed, so each binding compares its new value.
-->
<script setup vapor>
import { shallowRef } from "vue"

import { databasesAt } from "../../../shared/dbmon-data.js"

const databases = shallowRef([])
let tick = 0

function show(next) {
  tick = next
  databases.value = databasesAt(tick)
}

function hide() {
  databases.value = []
}
</script>

<template>
  <div class="dbmon-app">
    <div class="toolbar">
      <button type="button" id="mount" @click="show(0)">Show</button>
      <button type="button" id="tick" @click="show(tick + 1)">Next tick</button>
      <button type="button" id="unmount" @click="hide">Hide</button>
    </div>
    <table class="dbmon">
      <tbody>
        <tr v-for="database in databases" :key="database.name">
          <td class="dbname">{{ database.name }}</td>
          <td class="query-count">
            <span :class="database.countClass">{{ database.count }}</span>
          </td>
          <td v-for="query in database.queries" :key="query.id" :class="query.className">
            {{ query.elapsed }}
            <div class="popover">{{ query.statement }}</div>
          </td>
        </tr>
      </tbody>
    </table>
  </div>
</template>
