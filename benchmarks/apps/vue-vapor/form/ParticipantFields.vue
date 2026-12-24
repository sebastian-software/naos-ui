<script setup vapor>
import { fields } from "../../../shared/form-data.js"
import FormField from "./FormField.vue"

defineProps({
  participant: { type: Object, required: true },
  submitted: { type: Boolean, required: true },
})
</script>

<template>
  <div class="participant">
    <div class="participant-title">Participant {{ participant.id }}</div>
    <FormField
      v-for="field in fields"
      :key="field.key"
      :field="field"
      :participant="participant"
      :submitted="submitted"
    />
  </div>
</template>
