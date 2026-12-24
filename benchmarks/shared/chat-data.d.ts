export type Block = { code: boolean; id: number; text: string }
export type Message = { author: "You" | "Assistant"; blocks: Block[]; id: string }
export type Conversation = { id: number; messages: Message[]; title: string }
export type Chunk = { end: boolean; start?: "code" | "text"; text: string }

export function buildConversations(): Conversation[]
export function createMessage(author: Message["author"], blocks: Block[]): Message
export function appendChunk(blocks: Block[], chunk: Chunk): Block[]
export function subscribeToChunks(
  listener: (chunk: Chunk) => void,
  signal?: AbortSignal,
): () => void
export function buildChunks(count: number): Chunk[]
