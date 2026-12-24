// Plain module for the conversation model (see todomvc/src/todos.ts).

import {
  appendChunk,
  createMessage,
  type Chunk,
  type Conversation,
  type Message,
} from "../../../../shared/chat-data.js"

function withMessages(
  conversations: Conversation[],
  id: number,
  change: (messages: Message[]) => Message[],
): Conversation[] {
  return conversations.map((conversation) =>
    conversation.id === id
      ? { id, messages: change(conversation.messages), title: conversation.title }
      : conversation,
  )
}

/** Adds the user's message and the empty reply that the chunks fill. */
export function ask(conversations: Conversation[], id: number, text: string): Conversation[] {
  return withMessages(conversations, id, (messages) => [
    ...messages,
    createMessage("You", [{ code: false, id: 0, text }]),
    createMessage("Assistant", []),
  ])
}

export function receive(conversations: Conversation[], id: number, chunk: Chunk): Conversation[] {
  return withMessages(conversations, id, (messages) => {
    const reply = messages[messages.length - 1]!
    return [...messages.slice(0, -1), { ...reply, blocks: appendChunk(reply.blocks, chunk) }]
  })
}
