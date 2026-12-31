import { For, type VirtualListHandle } from "@naos-ui/core"

export const options = {
  styles: [
    `:host{display:block} ul{margin:0;padding:0;list-style:none} li{box-sizing:border-box} .panel{height:400px;overflow:auto} header{height:100px} footer{height:900px}`,
  ],
}

export function PlacePanelList({
  rows = [],
  onList,
}: {
  rows?: Array<{ id: number; height: number }>
  onList?: (list: VirtualListHandle) => void
} = {}) {
  return (
    <div class="panel">
      <header>Header</header>
      <ul>
        <For each={rows} virtual={{ estimate: 40, ref: (list) => onList?.(list) }}>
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
