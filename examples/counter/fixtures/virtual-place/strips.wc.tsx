import { For, onConnected, Show, type VirtualListHandle } from "@naos-ui/core"

export const options = {
  styles: [
    `
    :host { display: block }
    ul { margin: 0; padding: 0; list-style: none }
    [data-list] { inline-size: 600px; overflow-x: auto; display: flex }
    [data-list] > *, [data-id] { flex: none; box-sizing: border-box; block-size: 30px }
    .gap [data-list] { gap: 12px; padding-inline: 20px 30px }
    .margin [data-list] { border-inline: 4px solid; border-inline-end-width: 7px }
    .margin [data-id] { margin-inline: 3px 9px }
    .between [data-id] + [data-id] { margin-inline-start: 10px }
    .inline [data-list] { display: block; white-space: nowrap }
    .inline [data-list] > *, .inline [data-id] { display: inline-block; margin-inline-end: 7px }
    .grid [data-list] { display: grid; grid: auto / auto-flow max-content; column-gap: 12.5px }
    `,
  ],
}

type Item = { id: number; width: number }

/** The same items in every kind of horizontal list. `spacing` is a class from above. */
export function PlaceStrips({
  items = [],
  open = true,
  spacing = "",
  onLists,
}: {
  items?: Item[]
  open?: boolean
  spacing?: string
  onLists?: (lists: Record<string, () => VirtualListHandle | null>) => void
} = {}) {
  let fixed = null as VirtualListHandle | null
  let measured = null as VirtualListHandle | null
  let fixedEnd = null as VirtualListHandle | null
  let measuredEnd = null as VirtualListHandle | null
  let shown = null as VirtualListHandle | null
  onConnected(() =>
    onLists?.({
      fixed: () => fixed,
      measured: () => measured,
      "fixed-end": () => fixedEnd,
      "measured-end": () => measuredEnd,
      shown: () => shown,
    }),
  )

  return (
    <div class={spacing}>
      <ul data-list="fixed">
        <For each={items} virtual={{ size: 120, axis: "horizontal", scroller: "self", ref: fixed }}>
          {(item) => (
            <li key={item.id} data-id={item.id} style={{ inlineSize: "120px" }}>
              {item.id}
            </li>
          )}
        </For>
      </ul>
      <ul data-list="measured">
        <For
          each={items}
          virtual={{ estimate: 120, axis: "horizontal", scroller: "self", ref: measured }}
        >
          {(item) => (
            <li key={item.id} data-id={item.id} style={{ inlineSize: `${item.width}px` }}>
              {item.id}
            </li>
          )}
        </For>
      </ul>
      <ul data-list="fixed-end">
        <For
          each={items}
          virtual={{
            size: 120,
            axis: "horizontal",
            anchor: "end",
            scroller: "self",
            ref: fixedEnd,
          }}
        >
          {(item) => (
            <li key={item.id} data-id={item.id} style={{ inlineSize: "120px" }}>
              {item.id}
            </li>
          )}
        </For>
      </ul>
      <ul data-list="measured-end">
        <For
          each={items}
          virtual={{
            estimate: 120,
            axis: "horizontal",
            anchor: "end",
            scroller: "self",
            ref: measuredEnd,
          }}
        >
          {(item) => (
            <li key={item.id} data-id={item.id} style={{ inlineSize: `${item.width}px` }}>
              {item.id}
            </li>
          )}
        </For>
      </ul>
      <div data-list="shown" role="list">
        <b style={{ inlineSize: "90px" }}>Before</b>
        <Show when={open}>
          <i style={{ inlineSize: "40px" }}>Sibling</i>
          <For each={items} virtual={{ estimate: 120, axis: "horizontal", ref: shown }}>
            {(item) => (
              <span
                key={item.id}
                role="listitem"
                data-id={item.id}
                style={{ inlineSize: `${item.width}px` }}
              >
                {item.id}
              </span>
            )}
          </For>
        </Show>
        <b style={{ inlineSize: "700px" }}>After</b>
      </div>
    </div>
  )
}
