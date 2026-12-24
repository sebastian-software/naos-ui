<!--
  Chat for Vue Vapor (same source as the Vue 3 app): a conversation is shallowReactive and so is a reply that is
  still arriving, so a chunk renders one message.
-->
<script setup vapor>
import { computed, onUnmounted, ref, shallowReactive, shallowRef } from "vue"

import {
  appendChunk,
  buildConversations,
  createMessage,
  subscribeToChunks,
} from "../../../shared/chat-data.js"
import ChatMessage from "./ChatMessage.vue"

const conversations = buildConversations().map((conversation) => shallowReactive(conversation))
const active = shallowRef(conversations[0])
const draft = ref("")
const streaming = ref(false)
const messages = computed(() => active.value.messages)

function send() {
  active.value.messages = [
    ...messages.value,
    createMessage("You", [{ code: false, id: 0, text: draft.value }]),
    shallowReactive(createMessage("Assistant", [])),
  ]
  draft.value = ""
  streaming.value = true
}

const unsubscribe = subscribeToChunks((chunk) => {
  const reply = messages.value.at(-1)
  reply.blocks = appendChunk(reply.blocks, chunk)
  if (chunk.end) streaming.value = false
})
onUnmounted(unsubscribe)
</script>

<template>
  <section class="chat">
    <nav class="tabs">
      <button
        v-for="conversation in conversations"
        :key="conversation.id"
        type="button"
        :class="conversation === active ? 'tab tab--active' : 'tab'"
        @click="active = conversation"
      >
        {{ conversation.title }}
      </button>
    </nav>
    <div class="messages">
      <ChatMessage v-for="message in messages" :key="message.id" :message="message" />
    </div>
    <p class="status">
      {{ streaming ? "Assistant is typing…" : `${messages.length} messages` }}
    </p>
    <form class="chat-form" @submit.prevent="send">
      <textarea class="composer" aria-label="Message" v-model="draft"></textarea>
      <span class="composer-count">{{ draft.length }} / 2000</span>
      <button type="submit" class="send" :disabled="draft === '' || streaming">Send</button>
    </form>
  </section>
</template>
