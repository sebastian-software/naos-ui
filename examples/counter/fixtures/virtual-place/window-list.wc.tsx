import { For, type VirtualListHandle } from "@naos-ui/core"

export const options = {
  styles: [
    `:host{display:block} ul{margin:0;padding:0;list-style:none} li{box-sizing:border-box} header{height:100px} footer{height:900px}`,
  ],
}

export function PlaceWindowList({
  rows = [],
  onList,
}: {
  rows?: Array<{ id: number; height: number }>
  onList?: (list: VirtualListHandle) => void
} = {}) {
  return (
    <div>
      <header>Header</header>
      <ul>
        <For
          each={rows}
          virtual={{ estimate: 40, scroller: "window", ref: (list) => onList?.(list) }}
        >
          {(row) => (
            <li key={row.id} data-id={row.id} style={`height:${row.height}px`}>
              {row.id}
            </li>
          )}
        </For>
      </ul>
      <footer>Footer</footer>
    </div>
  )
}
