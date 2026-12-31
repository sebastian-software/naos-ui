import { For, type VirtualListHandle } from "@naos-ui/core"

export const options = {
  styles: [
    `:host{display:block} ul{margin:0;padding:0;list-style:none} li{box-sizing:border-box} ul{height:400px;overflow:auto}`,
  ],
}

export function PlaceScaledList({
  rows = [],
  onList,
}: {
  rows?: Array<{ id: number; height: number }>
  onList?: (list: VirtualListHandle) => void
} = {}) {
  return (
    <ul>
      <For
        each={rows}
        virtual={{
          size: 40,
          scroller: "self",
          scaled: { maxSize: 20_000 },
          ref: (list) => onList?.(list),
        }}
      >
        {(row) => (
          <li key={row.id} data-id={row.id} style={`height:${row.height}px`}>
            {row.id}
          </li>
        )}
      </For>
    </ul>
  )
}
