import { For, type VirtualListHandle } from "@naos-ui/core"

export const options = {
  styles: [
    `:host{display:block} .viewport{height:400px;overflow:auto} table{table-layout:fixed;width:100%;border-spacing:0} th,td{box-sizing:border-box;height:40px;padding:0} thead th{position:sticky;top:0;background:Canvas} tbody td{scroll-margin-top:40px}`,
  ],
}

export function PlaceTableList({
  rows = [],
  onList,
}: {
  rows?: Array<{ id: number; height: number }>
  onList?: (list: VirtualListHandle) => void
} = {}) {
  return (
    <div class="viewport">
      <table>
        <thead>
          <tr>
            <th scope="col">Row</th>
          </tr>
        </thead>
        <tbody>
          <For each={rows} virtual={{ size: 40, ref: (list) => onList?.(list) }}>
            {(row) => (
              <tr key={row.id} data-id={row.id}>
                <td>{row.id}</td>
              </tr>
            )}
          </For>
        </tbody>
      </table>
    </div>
  )
}
