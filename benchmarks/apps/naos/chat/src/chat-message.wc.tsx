import { For, type ComponentOptions } from "@naos-ui/core"

import css from "../../../../shared/chat-message.css?inline"
import type { Block } from "../../../../shared/chat-data.js"

export type ChatMessageProps = {
  author?: string
  blocks?: Block[]
}

export const options = {
  styles: [css],
} satisfies ComponentOptions

export function ChatMessage({ author = "", blocks = [] }: ChatMessageProps = {}) {
  return (
    <div class={author === "You" ? "message message--own" : "message"}>
      <div class="message-author">{author}</div>
      <For each={blocks}>
        {(block) => (
          <div
            key={block.id}
            class={block.code ? "message-block message-block--code" : "message-block"}
          >
            {block.text}
          </div>
        )}
      </For>
    </div>
  )
}
