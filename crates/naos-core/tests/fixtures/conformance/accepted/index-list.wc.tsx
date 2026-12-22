import { Index, state } from "@naos-ui/core"

export function IndexList() {
  const labels = state<readonly string[]>(["Alpha", "Beta"])

  return (
    <ul part="list">
      <Index each={labels()}>
        {(label, index) => (
          <li part="item" data-index={index}>
            {index}: {label()}
          </li>
        )}
      </Index>
    </ul>
  )
}
