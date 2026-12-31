import { For } from "@naos-ui/core"

export function ReactiveSize({ height = 36 }: { height?: number } = {}) {
  return (
    <ul>
      <For each={[1, 2, 3]} virtual={{ size: height }}>
        {(item) => <li key={item}>{item}</li>}
      </For>
    </ul>
  )
}
