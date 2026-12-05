import { For } from "@naos-ui/core"

export function DynamicVirtual({ opts }: { opts?: { size: number } } = {}) {
  return (
    <ul role="listbox">
      <For each={[]} virtual={opts}>
        {(item) => <li key={item}>{item}</li>}
      </For>
    </ul>
  )
}
