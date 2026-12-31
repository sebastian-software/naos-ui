import {
  containerDriver,
  fixedLayout,
  scaledContainerDriver,
  syncItems,
  syncSpacer,
  windowDriver,
  type NaosVirtualDriver,
} from "@naos-ui/virtual"

export type ListKind = "container" | "window" | "scaled"

type Row = { id: number }

/**
 * Renders a list from one of the drivers without a component, so tests can
 * call `scrollToIndex()` and choose options that `<For virtual>` doesn't have.
 */
export function mountDriverList(
  kind: ListKind,
  options: { size?: number; anchor?: "end"; maxScrollSize?: number; cssSmooth?: boolean } = {},
) {
  const { size = 40, anchor, maxScrollSize, cssSmooth } = options
  const inWindow = kind === "window"
  document.body.innerHTML = inWindow
    ? `<div style="height:100px"></div><div data-list></div><div style="height:900px"></div>`
    : `<div data-box style="height:400px;overflow:auto"><div data-list></div></div>`
  const list = document.querySelector<HTMLElement>("[data-list]")!
  const box = inWindow
    ? document.documentElement
    : document.querySelector<HTMLElement>("[data-box]")!
  document.documentElement.style.scrollBehavior = ""
  if (cssSmooth) box.style.scrollBehavior = "smooth"

  let items: Row[] = []
  const elements = new Map<number, HTMLElement>()
  const spacers: HTMLElement[] = []
  const common = { layout: fixedLayout(size), anchor, onRange: () => render() }
  const driver: NaosVirtualDriver<HTMLElement | Window> = inWindow
    ? windowDriver(list, common)
    : kind === "scaled"
      ? scaledContainerDriver(list, { ...common, scroller: box, maxScrollSize })
      : containerDriver(list, { ...common, scroller: box })

  function render(): void {
    const nodes: HTMLElement[] = []
    let spacer = 0
    for (const segment of driver.segments()) {
      if (segment.kind === "spacer") {
        spacers[spacer] = syncSpacer(list, spacers[spacer], segment.size)
        nodes.push(spacers[spacer]!)
        spacer += 1
        continue
      }
      for (const { id } of items.slice(segment.start, segment.end)) {
        let element = elements.get(id)
        if (!element) {
          element = document.createElement("div")
          element.dataset.id = String(id)
          element.style.height = `${size}px`
          element.textContent = String(id)
          elements.set(id, element)
        }
        nodes.push(element)
      }
    }
    for (const [id, element] of elements) if (!nodes.includes(element)) elements.delete(id)
    list.replaceChildren(...nodes)
  }

  const viewTop = (): number => (inWindow ? 0 : box.getBoundingClientRect().top)
  const rowTop = (id: number): number =>
    (elements.get(id)?.getBoundingClientRect().top ?? Number.NaN) - viewTop()
  return {
    driver,
    box,
    /** Fires `scroll` and `scrollend`. */
    events: inWindow ? document : box,
    items: () => items,
    set(next: Row[]): void {
      syncItems(driver, items, next, (row) => row.id)
      items = next
      render()
    },
    rowTop,
    /** Index of the first visible row. */
    firstIndex(): number {
      const visible = [...elements.keys()].filter((id) => rowTop(id) > 1 - size)
      const first = visible.sort((a, b) => rowTop(a) - rowTop(b))[0]
      return items.findIndex((row) => row.id === first)
    },
    /** How far the end of the list is below the end of the viewport. */
    distanceToEnd(): number {
      const height = inWindow ? document.documentElement.clientHeight : box.clientHeight
      return list.getBoundingClientRect().bottom - viewTop() - height
    },
  }
}
