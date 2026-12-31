export type GridKeyboardOptions = {
  /** Scrolls to a row and renders it. The first row below the header has the index 0. */
  showRow: (index: number) => void
  /** Removes the listeners. */
  signal: AbortSignal
}

const FIRST_ROW = 2

/**
 * Keyboard support for a virtual `<table role="grid">` with one header row. It follows
 * https://www.w3.org/WAI/ARIA/apg/patterns/grid/. The table's parent is the scroll container.
 * Every cell needs a `tabindex="-1"`, or exactly one button that has it.
 *
 * Rows are counted as in `aria-rowindex`, which `<For virtual>` writes: 1 is the header, 2 the
 * first row below it.
 */
export function gridKeyboard(grid: HTMLTableElement, options: GridKeyboardOptions): void {
  const { showRow, signal } = options
  let current = { row: FIRST_ROW, column: 0 }

  function focusCell(row: number, column: number): void {
    if (row >= FIRST_ROW) showRow(row - FIRST_ROW)
    const line = grid.querySelector<HTMLTableRowElement>(`[aria-rowindex="${row}"]`)
    const cell = line?.cells[column]
    const target = cell?.querySelector("button") ?? cell
    target?.focus({ preventScroll: true })
    cell?.scrollIntoView({ block: "nearest", inline: "nearest" })
  }

  // The grid itself is the tab stop and hands the focus on to the current cell. That also works
  // after the reader scrolled that cell out of the DOM. While the focus is inside, there is no
  // tab stop, so that Tab and Shift+Tab leave the grid.
  grid.tabIndex = 0

  grid.addEventListener(
    "focusin",
    ({ target }) => {
      grid.removeAttribute("tabindex")
      if (target === grid) {
        focusCell(Math.min(current.row, Number(grid.ariaRowCount)), current.column)
      } else {
        current = positionOf(target as Element)
      }
    },
    { signal },
  )

  grid.addEventListener(
    "focusout",
    () => {
      grid.tabIndex = 0
    },
    { signal },
  )

  grid.addEventListener(
    "keydown",
    (event) => {
      const { row, column } = positionOf(event.target as Element)
      const lastRow = Number(grid.ariaRowCount)
      const lastColumn = grid.rows[0]!.cells.length - 1
      const page = pageSize(grid)
      const toEdge = event.ctrlKey || event.metaKey
      const next: Record<string, [row: number, column: number]> = toEdge
        ? { Home: [FIRST_ROW, 0], End: [lastRow, lastColumn] }
        : {
            ArrowUp: [row - 1, column],
            ArrowDown: [row + 1, column],
            ArrowLeft: [row, column - 1],
            ArrowRight: [row, column + 1],
            PageUp: [Math.max(row - page, FIRST_ROW), column],
            PageDown: [row + page, column],
            Home: [row, 0],
            End: [row, lastColumn],
          }
      const target = next[event.key]
      if (!target || event.altKey || event.shiftKey) return
      event.preventDefault()
      focusCell(clamp(target[0], 1, lastRow), clamp(target[1], 0, lastColumn))
    },
    { signal },
  )
}

function positionOf(target: Element): { row: number; column: number } {
  const cell = target.closest<HTMLTableCellElement>("th, td")!
  return { row: Number(cell.parentElement!.ariaRowIndex), column: cell.cellIndex }
}

/** How many rows fit below the sticky header. */
function pageSize(grid: HTMLTableElement): number {
  const header = grid.rows[0]!.offsetHeight
  const row = grid.querySelector<HTMLElement>("[aria-rowindex]:not(thead *)")?.offsetHeight
  return Math.max(1, Math.floor((grid.parentElement!.clientHeight - header) / (row || header)))
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max)
}
