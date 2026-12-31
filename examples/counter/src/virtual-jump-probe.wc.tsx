import {
  For,
  Show,
  host,
  onConnected,
  state,
  type ComponentOptions,
  type VirtualListHandle,
} from "@naos-ui/core"

export const options = {
  styles: [
    `
    ul { margin: 0; padding: 0; list-style: none; block-size: 300px; overflow: auto; }
    li { box-sizing: border-box; border-block-end: 1px solid #d7dde5; }
    `,
  ],
} satisfies ComponentOptions

export type JumpRow = { id: number; size: number }

/** Jumps through the `ref` of three lists, used by tests/virtual-list.spec.ts. */
export function VirtualJumpProbe({
  rows = [],
  start = -1,
}: {
  rows?: readonly JumpRow[]
  start?: number
} = {}) {
  const added = state<readonly JumpRow[]>([])
  const messages = state<readonly JumpRow[]>(
    Array.from({ length: 200 }, (_, id) => ({ id, size: 40 })),
  )
  const details = state(false)
  let viewport = null as HTMLUListElement | null
  let list = null as VirtualListHandle | null
  let chat = null as VirtualListHandle | null
  let hidden = null as VirtualListHandle | null

  onConnected(() => {
    if (start >= 0) list?.scrollToIndex(start, { align: "start" })
  })

  return (
    <div>
      <button
        type="button"
        data-action="append"
        onClick={() => {
          added.set([...added(), { id: rows.length + added().length, size: 70 }])
          list?.scrollToIndex(rows.length + added().length - 1)
        }}
      >
        Add a row and go there
      </button>
      <button
        type="button"
        data-action="focus"
        onClick={() => {
          list?.scrollToIndex(500, { align: "center" })
          // Render the row now, so it can take the focus.
          host().flushSync()
          viewport?.querySelector<HTMLElement>("[data-row='500']")?.focus({ preventScroll: true })
        }}
      >
        Focus row 500
      </button>
      <button
        type="button"
        data-action="chat"
        onClick={() => {
          messages.set([...messages(), { id: messages().length, size: 40 }])
          chat?.scrollToIndex(20, { align: "start" })
        }}
      >
        Add a message and go to message 20
      </button>
      <button
        type="button"
        data-action="details"
        onClick={() => {
          details.set(!details())
          hidden?.scrollToIndex(300, { align: "start" })
        }}
      >
        Show the details at row 300
      </button>
      <ul ref={viewport} data-list="rows">
        <For
          each={[...rows, ...added()]}
          virtual={{ estimate: 40, overscan: 2, scroller: "self", ref: list }}
        >
          {(row) => (
            <li key={row.id} data-row={row.id} tabindex="-1" style={{ blockSize: `${row.size}px` }}>
              Row {row.id}
            </li>
          )}
        </For>
      </ul>
      <ul data-list="chat">
        <For
          each={messages()}
          virtual={{ size: 40, overscan: 2, scroller: "self", anchor: "end", ref: chat }}
        >
          {(row) => (
            <li key={row.id} data-row={row.id} style={{ blockSize: "40px" }}>
              Message {row.id}
            </li>
          )}
        </For>
      </ul>
      <Show when={details()}>
        <ul data-list="details">
          <For each={rows} virtual={{ size: 40, overscan: 2, scroller: "self", ref: hidden }}>
            {(row) => (
              <li key={row.id} data-row={row.id} style={{ blockSize: "40px" }}>
                Detail {row.id}
              </li>
            )}
          </For>
        </ul>
      </Show>
    </div>
  )
}
