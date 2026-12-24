// Chat for Preact with Signals: the messages of a conversation are a signal
// and a reply that is still arriving carries a signal with its blocks, so a
// chunk renders one message.

import { batch, computed, signal } from "@preact/signals"
import { For } from "@preact/signals/utils"
import { render } from "preact"

import {
  appendChunk,
  buildConversations,
  createMessage,
  subscribeToChunks,
} from "../../../shared/chat-data.js"

const conversations = buildConversations().map(({ id, messages, title }) => ({
  id,
  messages: signal(messages.map((message) => ({ ...message, blocks: { value: message.blocks } }))),
  title,
}))
const active = signal(conversations[0])
const draft = signal("")
const streaming = signal(false)

const messages = computed(() => active.value.messages.value)
const status = computed(() =>
  streaming.value ? "Assistant is typing…" : `${messages.value.length} messages`,
)
const draftLength = computed(() => `${draft.value.length} / 2000`)
const sendDisabled = computed(() => draft.value === "" || streaming.value)

const newMessage = (author, blocks) => createMessage(author, signal(blocks))

const send = (event) => {
  event.preventDefault()
  batch(() => {
    active.value.messages.value = [
      ...messages.value,
      newMessage("You", [{ code: false, id: 0, text: draft.value }]),
      newMessage("Assistant", []),
    ]
    draft.value = ""
    streaming.value = true
  })
}

subscribeToChunks((chunk) => {
  const { blocks } = messages.value.at(-1)
  batch(() => {
    blocks.value = appendChunk(blocks.value, chunk)
    if (chunk.end) streaming.value = false
  })
})

function Message({ message }) {
  return (
    <div class={message.author === "You" ? "message message--own" : "message"}>
      <div class="message-author">{message.author}</div>
      {message.blocks.value.map((block) => (
        <div
          key={block.id}
          class={block.code ? "message-block message-block--code" : "message-block"}
        >
          {block.text}
        </div>
      ))}
    </div>
  )
}

function Tab({ conversation }) {
  return (
    <button
      type="button"
      class={active.value === conversation ? "tab tab--active" : "tab"}
      onClick={() => (active.value = conversation)}
    >
      {conversation.title}
    </button>
  )
}

const getMessageId = (message) => message.id

function ChatApp() {
  return (
    <section class="chat">
      <nav class="tabs">
        {conversations.map((conversation) => (
          <Tab key={conversation.id} conversation={conversation} />
        ))}
      </nav>
      <div class="messages">
        <For each={messages} getKey={getMessageId}>
          {(message) => <Message message={message} />}
        </For>
      </div>
      <p class="status">{status}</p>
      <form class="chat-form" onSubmit={send}>
        <textarea
          class="composer"
          aria-label="Message"
          value={draft}
          onInput={(event) => (draft.value = event.currentTarget.value)}
        />
        <span class="composer-count">{draftLength}</span>
        <button type="submit" class="send" disabled={sendDisabled}>
          Send
        </button>
      </form>
    </section>
  )
}

render(<ChatApp />, document.getElementById("main"))
