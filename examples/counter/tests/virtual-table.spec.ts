import { expect, test, type Page } from "@playwright/test"

const HEADER_HEIGHT = 40

/** Opens the demo between two inputs, so that Tab enters and leaves the table in every browser. */
async function openTable(page: Page) {
  await page.goto("/")
  const host = page.locator("#virtual-table demo-virtual-table")
  await expect(host.locator("tbody [aria-rowindex='2']")).toBeVisible()
  await host.evaluate((element) => {
    const before = document.createElement("input")
    before.id = "before-table"
    const after = document.createElement("input")
    after.id = "after-table"
    element.before(before)
    element.after(after)
    before.focus()
  })
  const viewport = host.locator("[part='viewport']")
  return {
    host,
    viewport,
    grid: host.getByRole("grid", { name: "Orders" }),
    rows: host.locator("tbody [aria-rowindex]"),
    sortButton: (name: string) => host.getByRole("button", { name, exact: true }),
    async scrollTo(top: number) {
      await viewport.evaluate(async (element, value) => {
        element.scrollTop = value
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      }, top)
    },
    /** The focused cell, and whether the reader sees all of it below the sticky header. */
    focus: () =>
      viewport.evaluate((element, headerHeight) => {
        const cell = (element.getRootNode() as ShadowRoot).activeElement?.closest("th, td")
        if (!cell) return null
        const box = cell.getBoundingClientRect()
        const view = element.getBoundingClientRect()
        const inHeader = cell.closest("thead") !== null
        const top = view.top + element.clientTop + (inHeader ? 0 : headerHeight)
        const left = view.left + element.clientLeft
        return {
          row: Number(cell.parentElement!.ariaRowIndex),
          column: (cell as HTMLTableCellElement).cellIndex,
          visible:
            box.top >= top - 1 &&
            box.bottom <= view.top + element.clientTop + element.clientHeight + 1 &&
            box.left >= left - 1 &&
            box.right <= left + element.clientWidth + 1,
        }
      }, HEADER_HEIGHT),
  }
}

test("virtual table keeps its columns and its sticky header in place", async ({ page }) => {
  const { viewport, rows, scrollTo } = await openTable(page)

  const layout = () =>
    viewport.evaluate((element) => {
      const table = element.querySelector("table")!
      const view = element.getBoundingClientRect()
      const row = [...table.querySelectorAll<HTMLTableRowElement>("tbody [aria-rowindex]")].find(
        (candidate) => candidate.getBoundingClientRect().top >= view.top,
      )!
      const edges = (cells: HTMLCollectionOf<HTMLTableCellElement>) =>
        [...cells].map((cell) => Math.round(cell.getBoundingClientRect().left - view.left))
      return {
        header: edges(table.rows[0]!.cells),
        cells: edges(row.cells),
        headerTop: Math.round(
          table.rows[0]!.cells[0]!.getBoundingClientRect().top - view.top - element.clientTop,
        ),
        rowHeights: [
          ...new Set(
            [...table.querySelectorAll("[aria-rowindex]")].map(
              (candidate) => candidate.getBoundingClientRect().height,
            ),
          ),
        ],
        scrollHeight: element.scrollHeight,
      }
    })

  const start = await layout()
  expect(start.cells).toEqual(start.header)
  expect(start.rowHeights).toEqual([40])
  expect(start.scrollHeight).toBe(HEADER_HEIGHT + 50_000 * 40)

  for (const top of [4_321, 1_000_000, 1_999_000]) {
    await scrollTo(top)
    expect(await layout()).toEqual({ ...start, headerTop: 0 })
    expect(await rows.count()).toBeLessThan(40)
  }

  // Sideways, header and cells move together.
  await viewport.evaluate((element) => (element.scrollLeft = 200))
  const sideways = await layout()
  expect(sideways.header).toEqual(start.header.map((left) => left - 200))
  expect(sideways.cells).toEqual(sideways.header)
})

test("virtual table tells assistive technology its size, positions and order", async ({ page }) => {
  const { host, grid, rows, scrollTo, sortButton } = await openTable(page)

  await expect(grid).toHaveAttribute("aria-rowcount", "50001")
  await expect(grid).toHaveAttribute("aria-multiselectable", "true")
  await expect(host.locator("thead tr")).toHaveAttribute("aria-rowindex", "1")
  await expect(rows.first()).toHaveAttribute("aria-rowindex", "2")
  await expect(rows.first().getByRole("rowheader")).toHaveText("#1")
  await expect(rows.first().getByRole("gridcell")).toHaveCount(7)
  // All columns are in the DOM, so browsers count them without `aria-colindex`.
  await expect(host.getByRole("columnheader")).toHaveCount(8)

  await scrollTo(1_000_000)
  await expect(host.locator("[aria-rowindex='25010']").getByRole("rowheader")).toHaveText("#25009")

  const total = host.getByRole("columnheader", { name: "Total" })
  await expect(host.locator("[aria-sort]")).toHaveCount(1)
  await expect(total).not.toHaveAttribute("aria-sort")
  await sortButton("Total").click()
  await expect(total).toHaveAttribute("aria-sort", "ascending")
  await sortButton("Total").click()
  await expect(total).toHaveAttribute("aria-sort", "descending")
  await expect(host.locator("[aria-sort]")).toHaveCount(1)
})

test("virtual table moves the focus with the keyboard, also to rows that aren't rendered", async ({
  page,
}) => {
  const { rows, focus } = await openTable(page)

  await page.keyboard.press("Tab")
  await expect.poll(focus).toEqual({ row: 2, column: 0, visible: true })

  const steps: Array<[key: string, row: number, column: number]> = [
    ["ArrowDown", 3, 0],
    ["ArrowRight", 3, 1],
    ["End", 3, 7],
    ["ArrowRight", 3, 7],
    ["PageDown", 10, 7],
    ["PageDown", 17, 7],
    ["PageUp", 10, 7],
    ["ArrowLeft", 10, 6],
    ["Control+End", 50_001, 7],
    ["ArrowDown", 50_001, 7],
    ["PageUp", 49_994, 7],
    ["ArrowUp", 49_993, 7],
    ["Home", 49_993, 0],
    ["Control+Home", 1, 0],
    ["PageUp", 1, 0],
    ["ArrowUp", 1, 0],
    ["End", 1, 7],
    ["ArrowDown", 2, 7],
    ["ArrowUp", 1, 7],
    ["PageDown", 8, 7],
    ["PageUp", 1, 7],
  ]
  for (const [key, row, column] of steps) {
    await page.keyboard.press(key)
    expect(await focus(), key).toEqual({ row, column, visible: true })
    expect(await rows.count()).toBeLessThan(40)
  }
})

test("virtual table moves the focus to the side of the arrow from right to left", async ({
  page,
}) => {
  const { host, focus } = await openTable(page)
  await host.evaluate((element: HTMLElement) => (element.dir = "rtl"))

  await page.keyboard.press("Tab")
  for (const [key, column] of [
    ["ArrowRight", 0],
    ["ArrowLeft", 1],
    ["ArrowLeft", 2],
    ["ArrowRight", 1],
    ["End", 7],
    ["ArrowLeft", 7],
    ["ArrowRight", 6],
    ["Home", 0],
  ] as const) {
    await page.keyboard.press(key)
    expect(await focus(), key).toEqual({ row: 2, column, visible: true })
  }
})

test("virtual table is one tab stop and keeps the focused cell while scrolling", async ({
  page,
}) => {
  const { host, rows, focus, scrollTo } = await openTable(page)

  await page.keyboard.press("Tab")
  await page.keyboard.press("ArrowDown")
  await page.keyboard.press("ArrowRight")
  await page.keyboard.press("Tab")
  await expect(page.locator("#after-table")).toBeFocused()
  await page.keyboard.press("Shift+Tab")
  await expect.poll(focus).toEqual({ row: 3, column: 1, visible: true })
  await page.keyboard.press("Shift+Tab")
  await expect(page.locator("#before-table")).toBeFocused()
  await page.keyboard.press("Tab")
  await expect.poll(focus).toEqual({ row: 3, column: 1, visible: true })

  // Scrolling away and back keeps the focus where it is.
  await scrollTo(1_000_000)
  expect(await focus()).toEqual({ row: 3, column: 1, visible: false })
  await scrollTo(0)
  expect(await focus()).toEqual({ row: 3, column: 1, visible: true })

  // A key press continues from the focused cell.
  await scrollTo(1_000_000)
  await page.keyboard.press("ArrowDown")
  expect(await focus()).toEqual({ row: 4, column: 1, visible: true })

  // Tab comes back to that cell after its row left the DOM.
  await scrollTo(1_000_000)
  await page.keyboard.press("Tab")
  await expect(page.locator("#after-table")).toBeFocused()
  await expect(host.locator("[aria-rowindex='4']")).toHaveCount(0)
  await page.keyboard.press("Shift+Tab")
  await expect.poll(focus).toEqual({ row: 4, column: 1, visible: true })
  expect(await rows.count()).toBeLessThan(40)
})

test("virtual table sorts from the first row and keeps focus and selection", async ({ page }) => {
  const { host, viewport, rows, focus, scrollTo, sortButton } = await openTable(page)
  const selected = host.locator("[data-selected-count]")

  await rows.first().getByRole("gridcell").first().click()
  await expect(rows.first()).toHaveAttribute("aria-selected", "true")
  await page.keyboard.press("ArrowDown")
  await page.keyboard.press("Space")
  await expect(selected).toHaveText("2")
  await page.keyboard.press("Space")
  await expect(selected).toHaveText("1")

  // From the middle of the list, sorting shows the first rows of the new order.
  await scrollTo(1_000_000)
  await sortButton("Order").click()
  await expect(rows.first().getByRole("rowheader")).toHaveText("#50000")
  await expect(rows.first()).toHaveAttribute("aria-rowindex", "2")
  expect(await viewport.evaluate((element) => element.scrollTop)).toBe(0)

  // The focus stays on the button, also when the keyboard pressed it.
  expect(await focus()).toEqual({ row: 1, column: 0, visible: true })
  await page.keyboard.press("Enter")
  await expect(rows.first().getByRole("rowheader")).toHaveText("#1")
  expect(await focus()).toEqual({ row: 1, column: 0, visible: true })

  // The same order is still selected, wherever the sorting puts it.
  await expect(selected).toHaveText("1")
  await expect(rows.first()).toHaveAttribute("aria-selected", "true")
  await page.keyboard.press("Enter")
  await expect(rows.first()).toHaveAttribute("aria-selected", "false")
  await page.keyboard.press("Control+End")
  await expect(rows.last().getByRole("rowheader")).toHaveText("#1")
  await expect(rows.last()).toHaveAttribute("aria-selected", "true")
})

test("virtual table shows the first rows when the focus goes up to the header", async ({
  page,
}) => {
  const { viewport, rows, focus, scrollTo, sortButton } = await openTable(page)
  const scrollTop = () => viewport.evaluate((element) => element.scrollTop)

  await rows.nth(5).getByRole("gridcell").first().click()
  await scrollTo(100)
  await page.keyboard.press("PageUp")
  expect(await focus()).toEqual({ row: 1, column: 1, visible: true })
  expect(await scrollTop()).toBe(0)

  // Inside the header, the rows stay where they are.
  await scrollTo(100_000)
  await sortButton("Order").focus()
  for (const [key, column] of [
    ["ArrowRight", 1],
    ["PageUp", 1],
    ["ArrowUp", 1],
    ["Home", 0],
  ] as const) {
    await page.keyboard.press(key)
    expect(await focus(), key).toEqual({ row: 1, column, visible: true })
    expect(await scrollTop(), key).toBe(100_000)
  }

  await page.keyboard.press("Control+Home")
  expect(await focus()).toEqual({ row: 1, column: 0, visible: true })
  expect(await scrollTop()).toBe(0)
})

test("virtual table leaves keys to other controls and to input methods", async ({ page }) => {
  const { host, rows, focus } = await openTable(page)
  const selected = host.locator("[data-selected-count]")
  const cell = rows.nth(1).getByRole("gridcell").first()

  // Playwright can't compose text, so these events are made by hand.
  type Press = { key: string; ctrlKey?: boolean; shiftKey?: boolean; isComposing?: boolean }
  const isCanceled = (press: Press) =>
    cell.evaluate((element, options) => {
      const event = new KeyboardEvent("keydown", {
        ...options,
        bubbles: true,
        cancelable: true,
        composed: true,
      })
      return !element.dispatchEvent(event)
    }, press)
  await cell.focus()
  expect(await isCanceled({ key: "ArrowDown", isComposing: true })).toBe(false)
  expect(await isCanceled({ key: " ", isComposing: true })).toBe(false)
  expect(await isCanceled({ key: " ", ctrlKey: true })).toBe(false)
  expect(await focus()).toEqual({ row: 3, column: 1, visible: true })
  await expect(selected).toHaveText("0")
  expect(await isCanceled({ key: " ", shiftKey: true })).toBe(true)
  await expect(selected).toHaveText("1")

  // In an input, the arrow keys move the caret and Space writes a space.
  await cell.evaluate((element) => {
    element.innerHTML = `<input value="ab">`
    const input = element.querySelector("input")!
    input.focus()
    input.setSelectionRange(0, 0)
  })
  await page.keyboard.press("ArrowRight")
  await page.keyboard.press("Space")
  await expect(cell.locator("input")).toBeFocused()
  await expect(cell.locator("input")).toHaveValue("a b")

  // Space presses a button in a cell.
  await cell.evaluate((element) => {
    element.innerHTML = `<button type="button" tabindex="-1">Open</button>`
    const button = element.querySelector("button")!
    button.addEventListener("click", (event) => {
      event.stopPropagation()
      button.textContent = "Opened"
    })
    button.focus()
  })
  await page.keyboard.press("Space")
  await expect(cell.getByRole("button")).toHaveText("Opened")
  await expect(selected).toHaveText("1")
  await page.keyboard.press("ArrowDown")
  expect(await focus()).toEqual({ row: 4, column: 1, visible: true })
})
