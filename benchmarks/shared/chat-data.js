// Data and helpers of the `chat` benchmark.

import { createRandom, sentence } from "./random.js"

const titles = ["Release notes", "Data import", "Billing", "Search index", "Onboarding"]
const MESSAGES = 200

/** @param {(max: number) => number} random */
function codeBlock(random) {
  const lines = random(4) + 2
  let text = "function run(input) {\n"
  for (let line = 0; line < lines; line += 1) {
    text += `  const value${line} = input.slice(${random(100)}, ${random(900) + 100})\n`
  }
  return `${text}  return value0\n}`
}

/**
 * Five conversations with 200 messages each, user and assistant in turns.
 *
 * @returns {import("./chat-data.js").Conversation[]}
 */
export function buildConversations() {
  const random = createRandom(0xc4a7)
  return titles.map((title, conversation) => ({
    id: conversation,
    messages: Array.from({ length: MESSAGES }, (_, index) => {
      const own = index % 2 === 0
      const blocks = []
      const count = own ? 1 : random(3) + 1
      for (let block = 0; block < count; block += 1) {
        const code = block % 2 === 1
        blocks.push({
          code,
          id: block,
          text: code ? codeBlock(random) : sentence(random, own ? random(12) + 4 : random(30) + 12),
        })
      }
      return { author: own ? "You" : "Assistant", blocks, id: `${conversation}-${index}` }
    }),
    title,
  }))
}

let nextMessageId = 1

/**
 * A message that is added while the app runs.
 *
 * @param {"You" | "Assistant"} author
 * @param {import("./chat-data.js").Block[]} blocks
 * @returns {import("./chat-data.js").Message}
 */
export function createMessage(author, blocks) {
  return { author, blocks, id: `new-${nextMessageId++}` }
}

/**
 * The blocks after `chunk` arrived: a chunk with `start` opens a new block,
 * any other one continues the last block. Returns new objects for what
 * changed, the other blocks stay the same.
 *
 * @param {import("./chat-data.js").Block[]} blocks
 * @param {import("./chat-data.js").Chunk} chunk
 * @returns {import("./chat-data.js").Block[]}
 */
export function appendChunk(blocks, chunk) {
  if (chunk.start)
    return [...blocks, { code: chunk.start === "code", id: blocks.length, text: chunk.text }]
  const last = blocks[blocks.length - 1]
  return [...blocks.slice(0, -1), { code: last.code, id: last.id, text: last.text + chunk.text }]
}

/**
 * Calls `listener` for every chunk of the reply. The benchmark driver plays
 * the server and dispatches the chunks as events on the window.
 *
 * @param {(chunk: import("./chat-data.js").Chunk) => void} listener
 * @param {AbortSignal} [signal] Stops listening, like the returned function.
 * @returns {() => void}
 */
export function subscribeToChunks(listener, signal) {
  const handle = (event) => listener(event.detail)
  window.addEventListener("bench-chunk", handle, { signal })
  return () => window.removeEventListener("bench-chunk", handle)
}

/**
 * A reply cut into `count` chunks of one word or one piece of code, spread
 * over blocks of 40 chunks. The last chunk ends the reply.
 *
 * @param {number} count
 * @returns {import("./chat-data.js").Chunk[]}
 */
export function buildChunks(count) {
  const random = createRandom(0x57e4)
  return Array.from({ length: count }, (_, index) => {
    const code = Math.floor(index / 40) % 2 === 1
    const chunk = {
      end: index === count - 1,
      text: code
        ? `call(${random(1000)})${index % 4 === 3 ? "\n" : "; "}`
        : `${sentence(random, 1).slice(0, -1).toLowerCase()} `,
    }
    if (index % 40 === 0) chunk.start = code ? "code" : "text"
    return chunk
  })
}
