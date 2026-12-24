// Chat for Solid 2: the messages of a conversation are a signal and a reply
// that is still arriving carries a signal with its blocks, so a chunk only
// updates the text of the last block.

import { For, createMemo, createSignal } from "solid-js"
import { render } from "@solidjs/web"

import {
  appendChunk,
  buildConversations,
  createMessage,
  subscribeToChunks,
} from "../../../shared/chat-data.js"

const getId = (item) => item.id

const conversations = buildConversations().map(({ id, messages, title }) => {
  const [list, setMessages] = createSignal(
    messages.map((message) => ({ ...message, blocks: () => message.blocks })),
  )
  return { id, messages: list, setMessages, title }
})

function Message(props) {
  return (
    <div class={props.message.author === "You" ? "message message--own" : "message"}>
      <div class="message-author">{props.message.author}</div>
      <For each={props.message.blocks()} keyed={getId}>
        {(block) => (
          <div class={block().code ? "message-block message-block--code" : "message-block"}>
            {block().text}
          </div>
        )}
      </For>
    </div>
  )
}

function ChatApp() {
  const [active, setActive] = createSignal(conversations[0])
  const [draft, setDraft] = createSignal("")
  const [streaming, setStreaming] = createSignal(false)
  const messages = createMemo(() => active().messages())
  /** Writes the blocks of the reply that is arriving. */
  let setReply = null

  const send = (event) => {
    event.preventDefault()
    const question = [{ code: false, id: 0, text: draft() }]
    const [blocks, setBlocks] = createSignal([])
    setReply = setBlocks
    active().setMessages((list) => [
      ...list,
      createMessage("You", () => question),
      createMessage("Assistant", blocks),
    ])
    setDraft("")
    setStreaming(true)
  }

  subscribeToChunks((chunk) => {
    setReply((blocks) => appendChunk(blocks, chunk))
    if (chunk.end) setStreaming(false)
  })

  return (
    <section class="chat">
      <nav class="tabs">
        <For each={conversations}>
          {(conversation) => (
            <button
              type="button"
              class={active() === conversation ? "tab tab--active" : "tab"}
              onClick={() => setActive(conversation)}
            >
              {conversation.title}
            </button>
          )}
        </For>
      </nav>
      <div class="messages">
        <For each={messages()}>{(message) => <Message message={message} />}</For>
      </div>
      <p class="status">
        {streaming() ? "Assistant is typing…" : `${messages().length} messages`}
      </p>
      <form class="chat-form" onSubmit={send}>
        <textarea
          class="composer"
          aria-label="Message"
          value={draft()}
          onInput={(event) => setDraft(event.currentTarget.value)}
        />
        <span class="composer-count">{`${draft().length} / 2000`}</span>
        <button type="submit" class="send" disabled={draft() === "" || streaming()}>
          Send
        </button>
      </form>
    </section>
  )
}

render(() => <ChatApp />, document.getElementById("main"))
