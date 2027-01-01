import {
  containerDriver,
  fixedLayout,
  measuredLayout,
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
  options: {
    size?: number
    anchor?: "end"
    maxScrollSize?: number
    cssSmooth?: boolean
    /** Rows of different heights that the list has to measure. */
    measured?: boolean
    css?: string
    /** Height of the content below a window list. */
    footer?: number
    /**
     * The rows are in a `<tbody>`, or next to a header in an element without a
     * box, which is what the compiler generates for a list with siblings.
     */
    rowsIn?: "table" | "wrapper"
  } = {},
) {
  const { size = 40, anchor, maxScrollSize, cssSmooth, measured, css = "", footer = 900 } = options
  const { rowsIn } = options
  const inWindow = kind === "window"
  const inTable = rowsIn === "table"
  const inner = inTable
    ? `<table class="list"><tbody data-list></tbody></table>`
    : rowsIn === "wrapper"
      ? `<div class="list"><div class="row" style="height:30px">Header</div><div data-list style="display:contents"></div></div>`
      : `<div class="list" data-list></div>`
  document.body.innerHTML =
    `<style>${css}</style>` +
    (inWindow
      ? `<div style="height:100px"></div>${inner}<div style="height:${footer}px"></div>`
      : `<div data-box style="height:400px;overflow:auto">${inner}</div>`)
  const list = document.querySelector<HTMLElement>("[data-list]")!
  const box = inWindow
    ? document.documentElement
    : document.querySelector<HTMLElement>("[data-box]")!
  document.documentElement.style.scrollBehavior = ""
  if (cssSmooth) box.style.scrollBehavior = "smooth"

  let items: Row[] = []
  const elements = new Map<number, HTMLElement>()
  const spacers: HTMLElement[] = []
  const layout = measured ? measuredLayout(size) : fixedLayout(size)
  const common = { layout, anchor, onRange: () => render() }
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
      for (const [i, { id }] of items.slice(segment.start, segment.end).entries()) {
        let element = elements.get(id)
        if (!element) {
          element = document.createElement(inTable ? "tr" : "div")
          element.className = "row"
          element.dataset.id = String(id)
          element.style.height = `${size + (measured ? (Math.abs(id) % 4) * 6 : 0)}px`
          if (inTable) (element as HTMLTableRowElement).insertCell().textContent = String(id)
          else element.textContent = String(id)
          elements.set(id, element)
        }
        driver.observeRow(element, segment.start + i)
        nodes.push(element)
      }
    }
    for (const [id, element] of elements) {
      if (nodes.includes(element)) continue
      driver.unobserveRow(element)
      elements.delete(id)
    }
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
    set(next: Row[], beforeRender?: () => void): void {
      syncItems(driver, items, next, (row) => row.id)
      items = next
      beforeRender?.()
      render()
    },
    rowTop,
    /** Index of the first visible row. */
    firstIndex(): number {
      const visible = [...elements.keys()].filter((id) => rowTop(id) > 1 - size)
      const first = visible.sort((a, b) => rowTop(a) - rowTop(b))[0]
      return items.findIndex((row) => row.id === first)
    },
    /** Waits for corrections, or for a smooth scroll to stand still. */
    async settle(frames = 4): Promise<void> {
      for (let still = 0, top = Number.NaN; still < frames;) {
        await new Promise((resolve) => requestAnimationFrame(resolve))
        still = box.scrollTop === top ? still + 1 : 0
        top = box.scrollTop
      }
    },
    /** How far the end of the last row is below the end of the viewport. */
    lastRowToEnd(): number {
      const height = inWindow ? document.documentElement.clientHeight : box.clientHeight
      const row = elements.get(items.at(-1)!.id)
      return (row?.getBoundingClientRect().bottom ?? Number.NaN) - viewTop() - height
    },
    /** How far the end of the list is below the end of the viewport. */
    distanceToEnd(): number {
      const height = inWindow ? document.documentElement.clientHeight : box.clientHeight
      return list.getBoundingClientRect().bottom - viewTop() - height
    },
  }
}
