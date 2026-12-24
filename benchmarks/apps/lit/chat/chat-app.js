// Chat for Lit 3: immutable conversations in reactive state and a custom
// element per message, which only renders when its message changed.

import { LitElement, html, unsafeCSS } from "lit"
import { repeat } from "lit/directives/repeat.js"

import css from "../../../shared/chat.css?inline"
import {
  appendChunk,
  buildConversations,
  createMessage,
  subscribeToChunks,
} from "../../../shared/chat-data.js"
import "./chat-message.js"

const messageTemplate = (message) =>
  html`<bench-chat-message .message=${message}></bench-chat-message>`

class ChatApp extends LitElement {
  static properties = {
    _active: { state: true },
    _conversations: { state: true },
    _draft: { state: true },
    _streaming: { state: true },
  }

  static styles = unsafeCSS(css)

  constructor() {
    super()
    this._active = 0
    this._conversations = buildConversations()
    this._draft = ""
    this._streaming = false
  }

  connectedCallback() {
    super.connectedCallback()
    this._unsubscribe = subscribeToChunks((chunk) => this._receive(chunk))
  }

  disconnectedCallback() {
    super.disconnectedCallback()
    this._unsubscribe()
  }

  render() {
    const { messages } = this._conversations[this._active]
    const draft = this._draft
    return html`<section class="chat">
      <nav class="tabs">
        ${this._conversations.map(
          ({ id, title }) =>
            html`<button
              type="button"
              class=${id === this._active ? "tab tab--active" : "tab"}
              @click=${() => {
                this._active = id
              }}
            >
              ${title}
            </button>`,
        )}
      </nav>
      <div class="messages">${repeat(messages, (message) => message.id, messageTemplate)}</div>
      <p class="status">
        ${this._streaming ? "Assistant is typing…" : `${messages.length} messages`}
      </p>
      <form class="chat-form" @submit=${this._send}>
        <textarea
          class="composer"
          aria-label="Message"
          .value=${draft}
          @input=${this._edit}
        ></textarea>
        <span class="composer-count">${draft.length} / 2000</span>
        <button type="submit" class="send" ?disabled=${draft === "" || this._streaming}>
          Send
        </button>
      </form>
    </section>`
  }

  _edit(event) {
    this._draft = event.target.value
  }

  _send(event) {
    event.preventDefault()
    this._change((messages) => [
      ...messages,
      createMessage("You", [{ code: false, id: 0, text: this._draft }]),
      createMessage("Assistant", []),
    ])
    this._draft = ""
    this._streaming = true
  }

  _receive(chunk) {
    this._change((messages) => {
      const reply = messages[messages.length - 1]
      return [...messages.slice(0, -1), { ...reply, blocks: appendChunk(reply.blocks, chunk) }]
    })
    if (chunk.end) this._streaming = false
  }

  _change(change) {
    this._conversations = this._conversations.map((conversation) =>
      conversation.id === this._active
        ? { ...conversation, messages: change(conversation.messages) }
        : conversation,
    )
  }
}

customElements.define("bench-chat-app", ChatApp)
