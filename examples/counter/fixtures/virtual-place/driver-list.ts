import {
  containerDriver,
  fixedLayout,
  measuredLayout,
  scaledContainerDriver,
  syncHorizontalSpacer,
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
    /** The list scrolls with the page, as a window list always does. */
    onPage?: boolean
    /** The list is its own scroll container. */
    self?: boolean
    /** Height of the content below a list that scrolls with the page. */
    footer?: number
    /**
     * The rows are in a `<tbody>`, or next to a header in an element without a
     * box, which is what the compiler generates for a list with siblings.
     */
    rowsIn?: "table" | "wrapper"
    /** The rows are columns of a horizontal list. Only for `scaled`. */
    columns?: "ltr" | "rtl"
  } = {},
) {
  const { size = 40, anchor, maxScrollSize, cssSmooth, measured, css = "", footer = 900 } = options
  const { rowsIn, columns, self } = options
  const onPage = kind === "window" || options.onPage
  const inTable = rowsIn === "table"
  const inner = inTable
    ? `<table class="list"><tbody data-list></tbody></table>`
    : rowsIn === "wrapper"
      ? `<div class="list"><div class="row" style="height:30px">Header</div><div data-list style="display:contents"></div></div>`
      : `<div class="list" data-list></div>`
  const boxStyle = `${columns ? "width" : "height"}:400px;overflow:auto`
  document.body.innerHTML =
    `<style>${css}</style>` +
    (self
      ? `<div class="list" data-list data-box style="${boxStyle}"></div>`
      : onPage
        ? `<div style="height:100px"></div>${inner}<div style="height:${footer}px"></div>`
        : `<div data-box${columns ? ` dir="${columns}"` : ""} style="${boxStyle}">${inner}</div>`)
  const list = document.querySelector<HTMLElement>("[data-list]")!
  const box = onPage ? document.documentElement : document.querySelector<HTMLElement>("[data-box]")!
  if (columns) list.style.cssText = "display:flex;width:max-content"
  document.documentElement.style.scrollBehavior = ""
  if (cssSmooth) box.style.scrollBehavior = "smooth"

  let items: Row[] = []
  const elements = new Map<number, HTMLElement>()
  const spacers: HTMLElement[] = []
  const layout = measured ? measuredLayout(size) : fixedLayout(size)
  const common = { layout, anchor, onRange: () => render() }
  const driver: NaosVirtualDriver<HTMLElement | Window> =
    kind === "window"
      ? windowDriver(list, common)
      : kind === "scaled"
        ? scaledContainerDriver(list, {
            ...common,
            scroller: box,
            maxScrollSize,
            axis: columns && "horizontal",
          })
        : containerDriver(list, { ...common, scroller: box })

  function render(): void {
    const nodes: HTMLElement[] = []
    let spacer = 0
    for (const segment of driver.segments()) {
      if (segment.kind === "spacer") {
        const sync = columns ? syncHorizontalSpacer : syncSpacer
        spacers[spacer] = sync(list, spacers[spacer], segment.size)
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
          const px = `${size + (measured ? (Math.abs(id) % 4) * 6 : 0)}px`
          if (columns) element.style.flex = `none`
          element.style[columns ? "width" : "height"] = px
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

  // All distances are in pixels of the list, without CSS `zoom`.
  /** How many pixels of client rects a pixel of the list is, in any browser. */
  const zoomOf = (): number => {
    const ruler = document.createElement("div")
    ruler.style.cssText = "position:fixed;width:1000px"
    list.append(ruler)
    const { width } = ruler.getBoundingClientRect()
    ruler.remove()
    return width / 1000
  }
  const viewTop = (): number => (onPage ? 0 : box.getBoundingClientRect().top)
  const viewEnd = (): number => viewTop() + box.clientHeight * (onPage ? 1 : zoomOf())
  const rowTop = (id: number): number =>
    ((elements.get(id)?.getBoundingClientRect().top ?? Number.NaN) - viewTop()) / zoomOf()
  return {
    driver,
    box,
    /** Fires `scroll` and `scrollend`. */
    events: onPage ? document : box,
    items: () => items,
    set(next: Row[], beforeRender?: () => void): void {
      syncItems(driver, items, next, (row) => row.id)
      items = next
      beforeRender?.()
      render()
    },
    rowTop,
    /** How far a row is from the start and the end of the viewport. Negative if it sticks out. */
    gaps(id: number): [start: number, end: number] {
      const row = elements.get(id)?.getBoundingClientRect()
      if (!row) return [Number.NaN, Number.NaN]
      const view = box.getBoundingClientRect()
      const zoom = zoomOf()
      if (columns === "rtl") return [(view.right - row.right) / zoom, (row.left - view.left) / zoom]
      if (columns) return [(row.left - view.left) / zoom, (view.right - row.right) / zoom]
      return [(row.top - viewTop()) / zoom, (viewEnd() - row.bottom) / zoom]
    },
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
        const now = box.scrollTop + box.scrollLeft
        still = now === top ? still + 1 : 0
        top = now
      }
    },
    /** How far the end of the last row is below the end of the viewport. */
    lastRowToEnd(): number {
      const row = elements.get(items.at(-1)!.id)
      return ((row?.getBoundingClientRect().bottom ?? Number.NaN) - viewEnd()) / zoomOf()
    },
    /** How far the end of the list is below the end of the viewport. */
    distanceToEnd(): number {
      return (list.getBoundingClientRect().bottom - viewEnd()) / zoomOf()
    },
  }
}
