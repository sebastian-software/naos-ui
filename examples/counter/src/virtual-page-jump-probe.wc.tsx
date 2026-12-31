import { For, onConnected, type ComponentOptions, type VirtualListHandle } from "@naos-ui/core"

export const options = {
  styles: [
    `
    ul { margin: 0; padding: 0; list-style: none; }
    li { box-sizing: border-box; block-size: 40px; border-block-end: 1px solid #d7dde5; }
    `,
  ],
} satisfies ComponentOptions

/** Jumps in lists that scroll with the page, used by tests/virtual-list.spec.ts. */
export function VirtualPageJumpProbe({
  chat = [],
  rowSize = 40,
  rows = [],
  start = 0,
}: {
  chat?: readonly number[]
  rowSize?: number
  rows?: readonly number[]
  start?: number
} = {}) {
  let chatList = null as VirtualListHandle | null
  let rowList = null as VirtualListHandle | null

  onConnected(() => {
    chatList?.scrollToIndex(start)
    rowList?.scrollToIndex(start)
  })

  return (
    <div>
      <button hidden onClick={() => rowList?.scrollToIndex(500, { align: "start" })}>
        Jump
      </button>
      <ul data-list="chat">
        <For
          each={chat}
          virtual={{ size: 40, overscan: 2, scroller: "window", anchor: "end", ref: chatList }}
        >
          {(row) => (
            <li key={row} data-row={row}>
              Message {row}
            </li>
          )}
        </For>
      </ul>
      <ul data-list="rows">
        <For each={rows} virtual={{ estimate: 40, overscan: 2, scroller: "window", ref: rowList }}>
          {(row) => (
            <li key={row} data-row={row} style={{ blockSize: `${rowSize}px` }}>
              Row {row}
            </li>
          )}
        </For>
      </ul>
    </div>
  )
}
