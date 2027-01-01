import type { VirtualListHandle } from "@naos-ui/core"

export type StripList = "fixed" | "measured" | "fixed-end" | "measured-end" | "shown"
export type StripSpacing = "" | "gap" | "margin" | "between" | "inline" | "grid"

type Item = { id: number; width: number }
type Probe = HTMLElement & {
  items: Item[]
  open: boolean
  spacing: string
  onLists: (lists: Record<string, () => VirtualListHandle | null>) => void
}

/**
 * Items with the ids `from` to `to - 1`, each as wide as its id says. The widths
 * are even, so their median is a whole number and browsers round nothing off.
 */
export const items = (from: number, to: number): Item[] =>
  Array.from({ length: to - from }, (_, i) => ({
    id: from + i,
    width: 50 + 2 * (((from + i) * 37 + 90_000) % 45),
  }))

/** Mounts `<demo-place-strips>` and looks at one of its lists, in reading direction. */
export async function mountStrips(
  list: StripList,
  { count = 1000, dir = "ltr", spacing = "" as StripSpacing } = {},
) {
  const tag = "demo-place-strips"
  await customElements.whenDefined(tag)
  const holder = document.createElement("div")
  holder.dir = dir
  const probe = document.createElement(tag) as Probe
  let lists!: Record<string, () => VirtualListHandle | null>
  probe.onLists = (next) => (lists = next)
  probe.spacing = spacing
  probe.items = items(0, count)
  holder.append(probe)
  document.body.replaceChildren(holder)

  const root = probe.shadowRoot!
  const box = root.querySelector<HTMLElement>(`[data-list="${list}"]`)!
  const sign = dir === "rtl" ? -1 : 1
  const frame = () => new Promise((resolve) => requestAnimationFrame(resolve))
  const element = (id: number) => box.querySelector(`[data-id="${id}"]`)

  /** How far an item's start is from the start of the viewport. */
  const startOf = (id: number): number => {
    const rect = element(id)?.getBoundingClientRect()
    if (!rect) return Number.NaN
    const { left } = box.getBoundingClientRect()
    const start = rect.left - left - box.clientLeft
    return dir === "rtl" ? box.clientWidth - start - rect.width : start
  }
  /** How far an item's end is from the end of the viewport; negative when it is further on. */
  const endOf = (id: number): number =>
    box.clientWidth - startOf(id) - (element(id)?.getBoundingClientRect().width ?? Number.NaN)
  const position = (): number => box.scrollLeft * sign

  return {
    box,
    holder,
    probe,
    frame,
    startOf,
    endOf,
    position,
    set: (next: Item[]) => (probe.items = next),
    scrollBy: (px: number) => box.scrollBy({ left: px * sign, behavior: "instant" }),
    jump: (index: number, options: Parameters<VirtualListHandle["scrollToIndex"]>[1]) =>
      lists[list]!()!.scrollToIndex(index, options),
    /** The first item that is at least partly visible. */
    first: (): number =>
      [...box.querySelectorAll<HTMLElement>("[data-id]")]
        .map(({ dataset }) => Number(dataset.id))
        .find((id) => endOf(id) < box.clientWidth - 1)!,
    /** Waits until nothing scrolls any more. */
    async settle(frames = 5): Promise<void> {
      for (let still = 0, last = Number.NaN; still < frames;) {
        await frame()
        still = position() === last ? still + 1 : 0
        last = position()
      }
    },
    /** How far the list is from the furthest it scrolls, and its last item from being in view there. */
    toEnd(last: number): number {
      const space = endOf(last)
      // Only padding or a margin may be between the last item and the edge.
      if (!(space > -1.01 && space < 31.01)) return space
      const rest = box.scrollWidth - box.clientWidth - position()
      // Around 10 million pixels, Firefox scrolls up to 2px less than it says.
      return rest <= 2 && box.scrollWidth > 9e6 ? 0 : rest
    },
  }
}
