// Chat for React 19: a reducer with immutable conversations and a memoized
// Message, so a chunk renders the app and the one message that grows.

import { memo, useEffect, useReducer, useState } from "react"
import { flushSync } from "react-dom"
import { createRoot } from "react-dom/client"

import {
  appendChunk,
  buildConversations,
  createMessage,
  subscribeToChunks,
} from "../../../shared/chat-data.js"

const withMessages = (state, change) => ({
  ...state,
  conversations: state.conversations.map((conversation) =>
    conversation.id === state.active
      ? { ...conversation, messages: change(conversation.messages) }
      : conversation,
  ),
})

function chatReducer(state, action) {
  switch (action.type) {
    case "SWITCH":
      return { ...state, active: action.id }
    case "SEND":
      return withMessages({ ...state, streaming: true }, (messages) => [
        ...messages,
        action.question,
        action.reply,
      ])
    case "CHUNK":
      return withMessages({ ...state, streaming: !action.chunk.end }, (messages) => {
        const reply = messages[messages.length - 1]
        return [
          ...messages.slice(0, -1),
          { ...reply, blocks: appendChunk(reply.blocks, action.chunk) },
        ]
      })
    default:
      return state
  }
}

const createState = () => ({ active: 0, conversations: buildConversations(), streaming: false })

const Message = memo(function Message({ message }) {
  return (
    <div className={message.author === "You" ? "message message--own" : "message"}>
      <div className="message-author">{message.author}</div>
      {message.blocks.map((block) => (
        <div
          key={block.id}
          className={block.code ? "message-block message-block--code" : "message-block"}
        >
          {block.text}
        </div>
      ))}
    </div>
  )
})

/** Keeps the draft to itself, so typing does not render the messages. */
function Composer({ streaming, onSend }) {
  const [draft, setDraft] = useState("")
  const submit = (event) => {
    event.preventDefault()
    onSend(draft)
    setDraft("")
  }
  return (
    <form className="chat-form" onSubmit={submit}>
      <textarea
        className="composer"
        aria-label="Message"
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
      />
      <span className="composer-count">{`${draft.length} / 2000`}</span>
      <button type="submit" className="send" disabled={draft === "" || streaming}>
        Send
      </button>
    </form>
  )
}

function ChatApp() {
  const [{ active, conversations, streaming }, dispatch] = useReducer(
    chatReducer,
    null,
    createState,
  )
  const { messages } = conversations[active]

  // Chunks of a real reply arrive in separate tasks and React renders each of
  // them. The driver sends them in one task, where React would render once.
  useEffect(
    () => subscribeToChunks((chunk) => flushSync(() => dispatch({ type: "CHUNK", chunk }))),
    [],
  )

  const send = (text) =>
    dispatch({
      question: createMessage("You", [{ code: false, id: 0, text }]),
      reply: createMessage("Assistant", []),
      type: "SEND",
    })

  return (
    <section className="chat">
      <nav className="tabs">
        {conversations.map(({ id, title }) => (
          <button
            key={id}
            type="button"
            className={id === active ? "tab tab--active" : "tab"}
            onClick={() => dispatch({ type: "SWITCH", id })}
          >
            {title}
          </button>
        ))}
      </nav>
      <div className="messages">
        {messages.map((message) => (
          <Message key={message.id} message={message} />
        ))}
      </div>
      <p className="status">
        {streaming ? "Assistant is typing…" : `${messages.length} messages`}
      </p>
      <Composer streaming={streaming} onSend={send} />
    </section>
  )
}

createRoot(document.getElementById("main")).render(<ChatApp />)
