import { For } from "@naos-ui/core"

export function VirtualLog({ messages = [] }: { messages?: string[] } = {}) {
  return (
    <div role="log">
      <For each={messages} virtual>
        {(message) => <p key={message}>{message}</p>}
      </For>
    </div>
  )
}
