import { For, host, state, type ComponentOptions } from "@naos-ui/core"
import css from "./virtual-chat-demo.wc.css?inline"
import {
  appendChatReply,
  createInitialChatMessages,
  prependOlderChatMessages,
  readVirtualHandle,
  type ChatMessage,
} from "./virtual-demo-data.js"

export const options = {
  styles: [css],
} satisfies ComponentOptions

export function VirtualChat() {
  const messages = state<ChatMessage[]>(createInitialChatMessages())

  return (
    <div class="panel">
      <div class="toolbar">
        <div class="actions">
          <button
            type="button"
            data-action="prepend"
            onClick={() => {
              readVirtualHandle(host().element)?.shiftNext()
              messages.update((current) => prependOlderChatMessages(current))
            }}
          >
            Load 12 older
          </button>
          <button
            type="button"
            data-action="stream"
            onClick={() => {
              messages.update((current) => appendChatReply(current))
            }}
          >
            Stream reply
          </button>
        </div>
        <span class="summary">
          Messages: <strong data-message-count>{messages().length}</strong>
        </span>
      </div>

      <ul part="feed" role="list" aria-label="Measured chat feed">
        <For
          each={messages()}
          virtual={{ estimate: 72, overscan: 4, scroller: "self", anchor: "end" }}
        >
          {(msg) => (
            <li key={msg.id} data-msg-id={msg.id} data-tone={msg.tone}>
              <div class="bubble">
                <header class="meta">
                  <strong>{msg.author}</strong>
                  <span>{msg.time}</span>
                </header>
                <p>{msg.body}</p>
              </div>
            </li>
          )}
        </For>
      </ul>
    </div>
  )
}
