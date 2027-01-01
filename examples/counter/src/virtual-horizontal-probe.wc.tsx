import {
  For,
  onConnected,
  state,
  type ComponentOptions,
  type VirtualListHandle,
  type VirtualRange,
} from "@naos-ui/core"

export const options = {
  styles: [
    `
    ul { margin: 0; padding: 0; list-style: none; }
    [data-list] > * { box-sizing: border-box; block-size: 40px; }
    [data-list="strip"], [data-list="feed"] { inline-size: 600px; overflow-x: auto; }
    [data-list="strip"] > li, [data-list="feed"] > li { inline-size: 120px; }
    [data-layout="flex"], [data-layout="shrink"], [data-layout="clip"], [data-layout^="snap"], .tags, [data-list="feed"] { display: flex; }
    [data-layout="flex"] > li, [data-layout="clip"] > li, [data-layout^="snap"] > li, .tags > *, [data-list="feed"] > li { flex: none; }
    [data-layout="clip"] { overflow-x: visible; }
    [data-layout^="snap"] { scroll-snap-type: x proximity; }
    [data-layout^="snap"] > li { scroll-snap-align: start; }
    [data-layout="snap-mandatory"] { scroll-snap-type: x mandatory; }
    [data-layout="inline-block"] { white-space: nowrap; }
    [data-layout="inline-block"] > [data-row] { display: inline-block; }
    [data-layout="grid"] { display: grid; grid-auto-flow: column; grid-auto-columns: max-content; }
    .panel { display: flex; inline-size: 600px; overflow-x: auto; }
    .panel header { flex: none; inline-size: 90px; }
    [data-list="rows"] { block-size: 200px; overflow-y: auto; }
    `,
  ],
} satisfies ComponentOptions

export type Tag = { id: number; width: number }

/** Lists that scroll sideways, used by tests/virtual-horizontal.spec.ts. */
export function VirtualHorizontalProbe({
  count = 0,
  layout = "flex",
  onLists,
  start = -1,
  tags = [],
}: {
  count?: number
  /** How the CSS lays out the strip. Some of them are mistakes. */
  layout?: string
  onLists?: (lists: Record<string, VirtualListHandle | null>) => void
  start?: number
  tags?: readonly Tag[]
} = {}) {
  const range = state<VirtualRange>({ start: 0, end: 0, count: 0 })
  let strip = null as VirtualListHandle | null
  let labels = null as VirtualListHandle | null
  let rows = null as VirtualListHandle | null

  onConnected(() => {
    onLists?.({ rows, strip, tags: labels })
    if (start < 0) return
    strip?.scrollToIndex(start, { align: "start" })
    labels?.scrollToIndex(start, { align: "start" })
  })

  return (
    <div>
      <output>
        {range().start}-{range().end} of {range().count}
      </output>
      <ul data-list="strip" data-layout={layout}>
        <For
          each={Array.from({ length: count }, (_, id) => id)}
          virtual={{
            size: 120,
            axis: "horizontal",
            overscan: 2,
            scroller: "self",
            ref: strip,
            onRangeChange: (next) => range.set(next),
          }}
        >
          {(id) => (
            <li key={id} data-row={id} tabindex="-1">
              {id}
            </li>
          )}
        </For>
      </ul>
      <div class="panel">
        <header>Tags</header>
        <div class="tags" data-list="tags" role="listbox" aria-label="Tags">
          <For each={tags} virtual={{ estimate: 80, axis: "horizontal", overscan: 2, ref: labels }}>
            {(tag) => (
              <div
                key={tag.id}
                role="option"
                data-row={tag.id}
                style={{ inlineSize: `${tag.width}px` }}
              >
                {tag.id}
              </div>
            )}
          </For>
        </div>
      </div>
      <ul data-list="feed">
        <For
          each={Array.from({ length: count }, (_, id) => id)}
          virtual={{ size: 120, axis: "horizontal", anchor: "end", overscan: 2, scroller: "self" }}
        >
          {(id) => (
            <li key={id} data-row={id}>
              {id}
            </li>
          )}
        </For>
      </ul>
      <ul data-list="rows">
        <For
          each={Array.from({ length: count }, (_, id) => id)}
          virtual={{ size: 40, overscan: 2, scroller: "self", ref: rows }}
        >
          {(id) => (
            <li key={id} data-row={id}>
              {id}
            </li>
          )}
        </For>
      </ul>
    </div>
  )
}
