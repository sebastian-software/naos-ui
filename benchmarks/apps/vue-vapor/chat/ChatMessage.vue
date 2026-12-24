<script setup vapor>
defineProps({ message: { type: Object, required: true } })
</script>

<template>
  <div :class="message.author === 'You' ? 'message message--own' : 'message'">
    <div class="message-author">{{ message.author }}</div>
    <div
      v-for="block in message.blocks"
      :key="block.id"
      :class="block.code ? 'message-block message-block--code' : 'message-block'"
      >{{ block.text }}</div
    >
  </div>
</template>
