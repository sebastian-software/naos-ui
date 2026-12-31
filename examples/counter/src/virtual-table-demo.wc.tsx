import {
  For,
  computed,
  host,
  onConnected,
  state,
  type ComponentOptions,
  type VirtualListHandle,
} from "@naos-ui/core"
import { gridKeyboard, isRowSelectionKey } from "./grid-keyboard.js"
import css from "./virtual-table-demo.wc.css?inline"
import { ORDERS, nextSort, sortOrders, toggled, type OrderSort } from "./virtual-table-data.js"

export const options = {
  styles: [css],
} satisfies ComponentOptions

/** The same as `--row-height` in the CSS. */
const ROW_HEIGHT = 40

const COLUMNS = [
  { field: "id", label: "Order" },
  { field: "customer", label: "Customer" },
  { field: "city", label: "City" },
  { field: "status", label: "Status" },
  { field: "items", label: "Items" },
  { field: "weight", label: "Weight" },
  { field: "total", label: "Total" },
  { field: "date", label: "Date" },
] as const

const kilograms = new Intl.NumberFormat("en-US", { style: "unit", unit: "kilogram" })
const euros = new Intl.NumberFormat("en-US", { style: "currency", currency: "EUR" })

/**
 * A `role="grid"`, because rows can be selected, and because moving the focus from cell to cell is
 * how keyboard and screen-reader users reach rows that aren't rendered. For a table that people
 * only read, leave out the role, the `tabindex` attributes and `gridKeyboard()`.
 */
export function VirtualTable() {
  const sort = state<OrderSort>({ field: "id", direction: "ascending" })
  const orders = computed(() => sortOrders(ORDERS, sort()))
  const selected = state<ReadonlySet<number>>(new Set())
  let viewport = null as HTMLDivElement | null
  let table = null as HTMLTableElement | null
  let list = null as VirtualListHandle | null

  onConnected(() => {
    gridKeyboard(table!, {
      showRow: (index) => {
        list?.scrollToIndex(index, { behavior: "instant" })
        host().flushSync()
      },
      signal: host().signal,
    })
  })

  return (
    <div class="panel">
      <p role="status">
        <strong data-selected-count>{selected().size}</strong> of{" "}
        {orders().length.toLocaleString("en-US")} orders selected
      </p>
      {/* Without the tabindex, browsers add the scroll container to the tab order. */}
      <div class="viewport" part="viewport" tabindex="-1" ref={viewport}>
        <table ref={table} role="grid" aria-label="Orders" aria-multiselectable="true">
          <thead>
            <tr>
              <For each={COLUMNS}>
                {(column) => (
                  <th
                    key={column.field}
                    scope="col"
                    data-column={column.field}
                    aria-sort={sort().field === column.field ? sort().direction : undefined}
                  >
                    <button
                      type="button"
                      tabindex="-1"
                      onClick={() => {
                        sort.set(nextSort(sort(), column.field))
                        // Show the first rows of the new order. The focus stays on this button.
                        viewport?.scrollTo({ top: 0, behavior: "instant" })
                      }}
                    >
                      {column.label}
                    </button>
                  </th>
                )}
              </For>
            </tr>
          </thead>
          <tbody>
            <For each={orders()} virtual={{ size: ROW_HEIGHT, ref: list }}>
              {(order) => (
                <tr
                  key={order.id}
                  aria-selected={selected().has(order.id)}
                  onClick={() => selected.set(toggled(selected(), order.id))}
                  onKeyDown={(event) => {
                    if (!isRowSelectionKey(event)) return
                    event.preventDefault()
                    selected.set(toggled(selected(), order.id))
                  }}
                >
                  <th scope="row" tabindex="-1">
                    #{order.id}
                  </th>
                  <td tabindex="-1">{order.customer}</td>
                  <td tabindex="-1">{order.city}</td>
                  <td tabindex="-1">{order.status}</td>
                  <td tabindex="-1" class="number">
                    {order.items}
                  </td>
                  <td tabindex="-1" class="number">
                    {kilograms.format(order.weight / 1000)}
                  </td>
                  <td tabindex="-1" class="number">
                    {euros.format(order.total / 100)}
                  </td>
                  <td tabindex="-1">{order.date}</td>
                </tr>
              )}
            </For>
          </tbody>
        </table>
      </div>
    </div>
  )
}
