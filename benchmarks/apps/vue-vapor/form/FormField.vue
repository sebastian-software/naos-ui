<script setup vapor>
import { computed } from "vue"

import { fieldError } from "../../../shared/form-data.js"

const props = defineProps({
  field: { type: Object, required: true },
  participant: { type: Object, required: true },
  submitted: { type: Boolean, required: true },
})

const value = computed(() => props.participant.values[props.field.key])
const error = computed(() => fieldError(props.field, value.value, props.submitted))
const id = computed(() => `p${props.participant.id}-${props.field.key}`)
const name = computed(() => `p${props.participant.id}.${props.field.key}`)

function edit(event) {
  props.participant.values[props.field.key] = event.target.value
}

function toggle(event) {
  props.participant.values[props.field.key] = event.target.checked ? "yes" : ""
}
</script>

<template>
  <div :class="error ? 'field field--invalid' : 'field'" :data-field="field.key">
    <template v-if="field.kind === 'radio'">
      <span class="field-label">{{ field.label }}</span>
      <label v-for="option in field.options" :key="option" class="choice">
        <input
          class="control"
          type="radio"
          :name="name"
          :value="option"
          :checked="value === option"
          @change="edit"
        />
        {{ option }}
      </label>
    </template>
    <template v-else>
      <label class="field-label" :for="id">{{ field.label }}</label>
      <select
        v-if="field.kind === 'select'"
        class="control"
        :id="id"
        :name="name"
        :value="value"
        @change="edit"
      >
        <option value="">Please choose</option>
        <option v-for="option in field.options" :key="option" :value="option">{{ option }}</option>
      </select>
      <textarea
        v-else-if="field.kind === 'textarea'"
        class="control"
        :id="id"
        :name="name"
        :value="value"
        @input="edit"
      ></textarea>
      <input
        v-else-if="field.kind === 'checkbox'"
        class="control"
        :id="id"
        type="checkbox"
        :name="name"
        value="yes"
        :checked="value === 'yes'"
        @change="toggle"
      />
      <input
        v-else
        class="control"
        :id="id"
        :type="field.kind"
        :name="name"
        :value="value"
        @input="edit"
      />
    </template>
    <p class="field-error">{{ error }}</p>
  </div>
</template>
