import { For, state, type ComponentOptions, type VirtualListHandle } from "@naos-ui/core"
import css from "./virtual-strip-demo.wc.css?inline"

export const options = {
  styles: [css],
} satisfies ComponentOptions

const PHOTO_WIDTH = 160
const photos = Array.from({ length: 10_000 }, (_, id) => ({ hue: (id * 23) % 360, id }))

export function VirtualStrip() {
  const range = state("")
  let strip = null as VirtualListHandle | null

  return (
    <div class="panel">
      <div class="toolbar">
        <span>
          10,000 photos, rendered: <strong data-range>{range()}</strong>
        </span>
        <div class="group" role="group" aria-label="Jump to photo">
          <button
            type="button"
            data-jump="start"
            onClick={() => strip?.scrollToIndex(0, { align: "start" })}
          >
            First
          </button>
          <button
            type="button"
            data-jump="middle"
            onClick={() => strip?.scrollToIndex(photos.length / 2, { align: "center" })}
          >
            Middle
          </button>
          <button
            type="button"
            data-jump="end"
            onClick={() => strip?.scrollToIndex(photos.length - 1, { align: "end" })}
          >
            Last
          </button>
        </div>
      </div>
      <ul part="viewport" aria-label="Photos" tabindex="0">
        <For
          each={photos}
          virtual={{
            size: PHOTO_WIDTH,
            axis: "horizontal",
            scroller: "self",
            ref: strip,
            onRangeChange: ({ start, end }) => range.set(`${start + 1}–${end}`),
          }}
        >
          {(photo) => (
            <li key={photo.id} data-photo={photo.id}>
              <figure style={{ "--photo-hue": photo.hue }}>
                <figcaption>Photo {photo.id + 1}</figcaption>
              </figure>
            </li>
          )}
        </For>
      </ul>
    </div>
  )
}
