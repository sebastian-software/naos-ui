import { For, state } from "@naos-ui/core"

export function VirtualListbox({ items = [] }: { items?: Array<{ id: string; label: string }> } = {}) {
  const selected = state("")
  const isSelected = (id: string) => selected() === id

  return (
    <ul role="listbox" part="list">
      <For each={items} virtual={{ size: 32, scroller: "self" }}>
        {(item) => (
          <li key={item.id} role="option" aria-selected={isSelected(item.id)}>
            {item.label}
          </li>
        )}
      </For>
    </ul>
  )
}
