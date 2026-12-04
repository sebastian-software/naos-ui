<script setup vapor>
defineProps({ todo: { type: Object, required: true } })
const emit = defineEmits(["toggle", "destroy"])
</script>

<template>
  <li :class="{ completed: todo.completed }">
    <div class="view">
      <input
        class="toggle"
        type="checkbox"
        :checked="todo.completed"
        @change="emit('toggle', todo, $event.target.checked)"
      />
      <label>{{ todo.title }}</label>
      <button
        type="button"
        class="destroy"
        aria-label="Delete"
        @click="emit('destroy', todo)"
      ></button>
    </div>
  </li>
</template>
