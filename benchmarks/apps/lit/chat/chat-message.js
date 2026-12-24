import { LitElement, html, unsafeCSS } from "lit"

import css from "../../../shared/chat-message.css?inline"

// No whitespace between the tags: every gap would be a text node per block.
// prettier-ignore
const blockTemplate = (block) => html`<div
  class=${block.code ? "message-block message-block--code" : "message-block"}>${block.text}</div
>`

class ChatMessage extends LitElement {
  static properties = {
    message: { attribute: false },
  }

  static styles = unsafeCSS(css)

  render() {
    const { author, blocks } = this.message
    // prettier-ignore
    return html`<div class=${author === "You" ? "message message--own" : "message"}
      ><div class="message-author">${author}</div
      >${blocks.map(blockTemplate)}</div
    >`
  }
}

customElements.define("bench-chat-message", ChatMessage)
