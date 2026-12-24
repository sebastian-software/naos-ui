import { For, computed, host, onConnected, state, type ComponentOptions } from "@naos-ui/core"

import css from "../../../../shared/chat.css?inline"
import {
  buildConversations,
  subscribeToChunks,
  type Conversation,
} from "../../../../shared/chat-data.js"
import { ChatMessage } from "./chat-message.wc.tsx"
import { ask, receive } from "./conversations.ts"

export const options = {
  styles: [css],
} satisfies ComponentOptions

export function ChatApp() {
  const conversations = state<Conversation[]>(buildConversations())
  const active = state(0)
  const draft = state("")
  const streaming = state(false)
  const messages = computed(() => conversations()[active()]!.messages)

  onConnected(() => {
    subscribeToChunks((chunk) => {
      conversations.set(receive(conversations(), active(), chunk))
      if (chunk.end) streaming.set(false)
    }, host().signal)
  })

  return (
    <section class="chat">
      <nav class="tabs">
        <For each={conversations()}>
          {(conversation) => (
            <button
              key={conversation.id}
              type="button"
              class={conversation.id === active() ? "tab tab--active" : "tab"}
              onClick={() => active.set(conversation.id)}
            >
              {conversation.title}
            </button>
          )}
        </For>
      </nav>
      <div class="messages">
        <For each={messages()}>
          {(message) => (
            <ChatMessage key={message.id} author={message.author} blocks={message.blocks} />
          )}
        </For>
      </div>
      <p class="status">{streaming() ? "Assistant is typing…" : `${messages().length} messages`}</p>
      <form
        class="chat-form"
        onSubmit={(event) => {
          event.preventDefault()
          conversations.set(ask(conversations(), active(), draft()))
          draft.set("")
          streaming.set(true)
        }}
      >
        <textarea
          class="composer"
          aria-label="Message"
          value={draft()}
          onInput={(event) => draft.set((event.currentTarget as HTMLTextAreaElement).value)}
        ></textarea>
        <span class="composer-count">{`${draft().length} / 2000`}</span>
        <button type="submit" class="send" disabled={draft() === "" || streaming()}>
          Send
        </button>
      </form>
    </section>
  )
}
