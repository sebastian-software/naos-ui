<!--
  Registration form for Vue Vapor (same source as the Vue 3 app): the values of a participant are reactive and
  everything else is computed, so an edit renders one field and the summary.
-->
<script setup vapor>
import { computed, reactive, ref, shallowRef } from "vue"

import {
  LARGE,
  SMALL,
  countErrors,
  countFilled,
  createParticipant,
  emptyValues,
  errorText,
  requiredFields,
  submitForm,
} from "../../../shared/form-data.js"
import ParticipantFields from "./ParticipantFields.vue"

const participants = shallowRef([])
const submitted = ref(false)
const result = ref("")

function createModel(id) {
  const values = reactive(createParticipant(id).values)
  return { filled: computed(() => countFilled(values)), id, values }
}

const progress = computed(() => {
  const filled = participants.value.reduce((sum, model) => sum + model.filled.value, 0)
  return `${filled} of ${participants.value.length * requiredFields.length} required fields filled`
})
const errors = computed(() => countAll(submitted.value))

function countAll(after) {
  return participants.value.reduce((sum, { values }) => sum + countErrors(values, after), 0)
}

function reset() {
  submitted.value = false
  result.value = ""
}

function open(count) {
  participants.value = Array.from({ length: count }, (_, index) => createModel(index + 1))
  reset()
}

function clear() {
  for (const { values } of participants.value) Object.assign(values, emptyValues())
  reset()
}

function add() {
  participants.value = [...participants.value, createModel(participants.value.length + 1)]
}

function submit(event) {
  const count = countAll(true)
  result.value = count > 0 ? `Please fix ${errorText(count)}` : submitForm(event.currentTarget)
  submitted.value = true
}
</script>

<template>
  <section class="registration-app">
    <div class="toolbar">
      <button type="button" id="open-small" @click="open(SMALL)">Small form</button>
      <button type="button" id="open-large" @click="open(LARGE)">Large form</button>
      <button type="button" id="add" @click="add">Add participant</button>
      <button type="button" id="close" @click="open(0)">Close</button>
    </div>
    <form class="registration" novalidate @submit.prevent="submit">
      <div class="summary">
        <span class="progress">{{ progress }}</span>
        <span class="error-count">{{ errorText(errors) }}</span>
      </div>
      <div class="participants">
        <ParticipantFields
          v-for="participant in participants"
          :key="participant.id"
          :participant="participant"
          :submitted="submitted"
        />
      </div>
      <div class="actions">
        <button type="submit" class="submit">Submit</button>
        <button type="button" class="reset" @click="clear">Reset</button>
        <output class="result">{{ result }}</output>
      </div>
    </form>
  </section>
</template>
