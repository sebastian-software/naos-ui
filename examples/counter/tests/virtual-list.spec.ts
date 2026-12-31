import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"

import { expect, test, type Page } from "@playwright/test"
import { renderDeclarativeShadowDom } from "@naos-ui/compiler"

test("virtualized 100k list mounts only a small DOM window and jumps/filters cleanly", async ({
  page,
}) => {
  await page.goto("/")

  const host = page.locator("#virtual-list-case demo-virtual-list")
  const viewport = host.locator("ul[part='viewport']")
  const rows = viewport.locator("li[role='option']")

  await expect(host.locator("[data-total-count]")).toHaveText("100,000")
  await expect.poll(() => rows.count()).toBeGreaterThan(5)
  expect(await rows.count()).toBeLessThan(40)

  await expect(rows.first()).toHaveAttribute("aria-setsize", "100000")
  await expect(rows.first()).toHaveAttribute("aria-posinset", "1")

  const reportedMounted = Number(await host.locator("[data-mounted-count]").textContent())
  expect(reportedMounted).toBeGreaterThan(5)
  expect(reportedMounted).toBeLessThan(40)

  // Jump to the middle (row ~50,000) and verify window shifts without inflating DOM count.
  await host.locator("[data-jump='middle']").click()
  await expect
    .poll(async () => Number(await rows.first().getAttribute("aria-posinset")))
    .toBeGreaterThan(49_000)
  expect(await rows.count()).toBeLessThan(40)

  // Click row #50,001 (centered inside the viewport, not an overscan row) to select it.
  const targetRow = viewport.locator("li[data-row-id='50000']")
  await targetRow.click()
  await expect(targetRow).toHaveAttribute("aria-selected", "true")
  await expect(host.locator("[data-selected-row]")).toHaveText("#50001")

  // Filter down to Alerts (every 10th row -> 10,000 rows) and jump back to top.
  await host.locator("[data-filter='alert']").click()
  await expect(host.locator("[data-total-count]")).toHaveText("10,000")
  await host.locator("[data-jump='start']").click()
  await expect.poll(async () => rows.first().getAttribute("aria-setsize")).toBe("10000")
  await expect(rows.first()).toHaveAttribute("aria-posinset", "1")
  expect(await rows.count()).toBeLessThan(40)
})

test("measured chat demo mounts pinned to end, streams replies, and prepends without jumping", async ({
  page,
}) => {
  await page.goto("/")

  const host = page.locator("#virtual-list-case demo-virtual-chat")
  const feed = host.locator("ul[part='feed']")
  const items = feed.locator("li[data-msg-id]")

  await expect(host.locator("[data-message-count]")).toHaveText("28")

  // Initial mount with anchor: "end" pins the viewport to the latest message (#127).
  await expect
    .poll(async () => {
      return feed.evaluate((el) => {
        const atBottom = el.scrollHeight - el.clientHeight - el.scrollTop <= 4
        const hasLast = el.querySelector("li[data-msg-id='127']") !== null
        return atBottom && hasLast
      })
    })
    .toBe(true)

  // Streaming a new reply keeps the feed pinned at the bottom and renders #128.
  await host.locator("[data-action='stream']").click()
  await expect(host.locator("[data-message-count]")).toHaveText("29")
  await expect
    .poll(async () => {
      return feed.evaluate((el) => {
        const atBottom = el.scrollHeight - el.clientHeight - el.scrollTop <= 4
        const hasNew = el.querySelector("li[data-msg-id='128']") !== null
        return atBottom && hasNew
      })
    })
    .toBe(true)

  // Verify variable heights were actually measured (tall messages > short messages).
  const heights = await feed.evaluate((el) =>
    Array.from(el.querySelectorAll("li[data-msg-id]")).map((li) =>
      Math.round(li.getBoundingClientRect().height),
    ),
  )
  expect(Math.max(...heights)).toBeGreaterThan(Math.min(...heights) + 20)

  // Scroll up slightly to inspect a mid-feed anchor message, then prepend 12 older messages
  // via shiftNext() and confirm the anchor stays stable in the viewport.
  const anchorBefore = await feed.evaluate((el) => {
    el.scrollTop = Math.max(0, el.scrollTop - 160)
    el.dispatchEvent(new Event("scroll"))
    return el.scrollTop
  })
  await expect
    .poll(() =>
      feed.evaluate((el) => {
        const feedRect = el.getBoundingClientRect()
        for (const li of el.querySelectorAll("li[data-msg-id]")) {
          const rect = li.getBoundingClientRect()
          if (rect.top >= feedRect.top - 2 && rect.top < feedRect.bottom) {
            return {
              id: li.getAttribute("data-msg-id"),
              topOffset: Math.round(rect.top - feedRect.top),
            }
          }
        }
        return null
      }),
    )
    .not.toBeNull()

  const anchor = await feed.evaluate((el) => {
    const feedRect = el.getBoundingClientRect()
    for (const li of el.querySelectorAll("li[data-msg-id]")) {
      const rect = li.getBoundingClientRect()
      if (rect.top >= feedRect.top - 2 && rect.top < feedRect.bottom) {
        return {
          id: li.getAttribute("data-msg-id")!,
          scrollTop: el.scrollTop,
          topOffset: rect.top - feedRect.top,
        }
      }
    }
    throw new Error("No visible anchor message found.")
  })

  expect(anchor.scrollTop).toBeCloseTo(anchorBefore, -1)

  await host.locator("[data-action='prepend']").click()
  await expect(host.locator("[data-message-count]")).toHaveText("41")

  // ScrollTop must have increased to compensate for the 12 prepended older messages,
  // keeping the anchored message visually in place.
  await expect
    .poll(() =>
      feed.evaluate(
        (el, { anchorId, prevScrollTop, prevTopOffset }) => {
          const target = el.querySelector(`li[data-msg-id='${anchorId}']`)
          if (!target) return false
          const scrollDelta = el.scrollTop - prevScrollTop
          const topDrift = Math.abs(
            target.getBoundingClientRect().top - el.getBoundingClientRect().top - prevTopOffset,
          )
          return scrollDelta > 200 && topDrift <= 8
        },
        {
          anchorId: anchor.id,
          prevScrollTop: anchor.scrollTop,
          prevTopOffset: anchor.topOffset,
        },
      ),
    )
    .toBe(true)

  // Confirm total DOM rows remain windowed (< total 41).
  expect(await items.count()).toBeLessThan(30)
})

test("paged virtual feed loads subsequent cursor pages via onRangeChange and resets on topic switch", async ({
  page,
}) => {
  await page.goto("/")

  const host = page.locator("#virtual-list-case demo-virtual-paged")
  const viewport = host.locator("ul[part='viewport']")
  const rows = viewport.locator("li[data-entry-id]")

  // Initial page 1 loads 30 of 150 items while keeping DOM rows windowed.
  await expect(host.locator("[data-loaded-count]")).toHaveText("30")
  await expect(host.locator("[data-total-count]")).toHaveText("150")
  await expect.poll(() => rows.count()).toBeGreaterThan(4)
  expect(await rows.count()).toBeLessThan(25)

  // Scroll to the bottom of page 1 -> onRangeChange fires loadMore() -> page 2 appends to 60 items.
  await viewport.evaluate((el) => {
    el.scrollTop = el.scrollHeight
    el.dispatchEvent(new Event("scroll"))
  })
  await expect(host.locator("[data-loaded-count]")).toHaveText("60")
  await expect.poll(() => rows.first().getAttribute("aria-setsize")).toBe("60")
  expect(await rows.count()).toBeLessThan(25)

  // Switching topic disposes the old resource and loads page 1 of Deploy (30 / 90) cleanly.
  await host.locator("[data-topic-btn='deploy']").click()
  await expect(host.locator("[data-loaded-count]")).toHaveText("30")
  await expect(host.locator("[data-total-count]")).toHaveText("90")
  await expect(rows.first()).toHaveAttribute("data-entry-topic", "deploy")
  await expect(rows.first()).toHaveAttribute("aria-posinset", "1")
})

test("sparse pagedWindowResource pairs with <For virtual> without dense totalCount allocation (#427)", async ({
  page,
}) => {
  await page.goto("/")

  const host = page.locator("#virtual-list-case demo-virtual-window")
  const viewport = host.locator("ul[part='viewport']")
  const rows = viewport.locator("li[data-row-index]")

  // Initial load resolves page 0 out of 50,000 total rows while mounting only a small DOM window.
  await expect(host.locator("[data-window-total]")).toHaveText("50,000")
  await expect(viewport.locator("li[data-row-index='0']")).toHaveAttribute("data-row-kind", "item")
  await expect(viewport.locator("li[data-row-index='0']")).toContainText("Order #1 (page 1)")
  await expect(rows.first()).toHaveAttribute("aria-setsize", "50000")
  expect(await rows.count()).toBeLessThan(30)

  // Jump straight to row #25,000 -> onRangeChange feeds setRange() -> loads only that offset's band.
  await host.locator("[data-window-jump='middle']").click()
  const middleRow = viewport.locator("li[data-row-index='24999']")
  await expect(middleRow).toHaveAttribute("data-row-kind", "item")
  await expect(middleRow).toHaveAttribute("aria-posinset", "25000")
  await expect(middleRow).toContainText("Settlement #25000 (page 250)")
  expect(await rows.count()).toBeLessThan(30)

  // Jump near the end (#49,950) and confirm bounded page fetches (never fetching all 500 pages).
  await host.locator("[data-window-jump='end']").click()
  const endRow = viewport.locator("li[data-row-index='49949']")
  await expect(endRow).toHaveAttribute("data-row-kind", "item")
  await expect(endRow).toHaveAttribute("aria-posinset", "49950")
  await expect(endRow).toContainText("Shipment #49950 (page 500)")

  const cachedPages = Number(await host.locator("[data-window-cached-pages]").textContent())
  const fetchedPages = Number(await host.locator("[data-window-fetched-pages]").textContent())
  expect(cachedPages).toBeLessThanOrEqual(8)
  expect(fetchedPages).toBeLessThanOrEqual(12)

  // Switching sort resets to row #1 of the Priority resource cleanly.
  await host.locator("[data-sort-btn='priority']").click()
  await expect(viewport.locator("li[data-row-index='0']")).toHaveAttribute("data-row-kind", "item")
  await expect(viewport.locator("li[data-row-index='0']")).toContainText(
    "P0 Escalation #1 (page 1)",
  )
})

test("virtual list keeps a constant width while scrolling", async ({ page }) => {
  await page.goto("/")

  const measureWidth = async (locator: ReturnType<typeof page.locator>) => {
    const box = await locator.boundingBox()
    expect(box).not.toBeNull()
    return box!.width
  }

  const fixedList = page.locator("#virtual-list-case demo-virtual-list ul")
  const fixedBefore = await measureWidth(fixedList)
  await fixedList.evaluate((el) => {
    el.scrollTop = 2_000_000
  })
  await expect
    .poll(() => fixedList.locator("li").first().getAttribute("aria-posinset"))
    .not.toBe("1")
  const fixedAfter = await measureWidth(fixedList)
  expect(Math.abs(fixedAfter - fixedBefore)).toBeLessThanOrEqual(0.5)
})

type JumpRow = { id: number; size: number }
type JumpProbe = HTMLElement & { rows: readonly JumpRow[]; start: number }

/** Where rows are in their list: top and bottom distance to its edges, in px. */
type RowPlace = { bottom: number; top: number } | null

/**
 * Adds a `<demo-virtual-jump-probe>` with 1,000 rows of different heights and
 * returns what its first painted frame shows, plus every row it ever created.
 */
async function mountJumpProbe(
  page: Page,
  { start = -1, rows = "before", html = "" }: { start?: number; rows?: string; html?: string } = {},
): Promise<{ created: number[]; first: RowPlace }> {
  await page.goto("/")
  return page.evaluate(
    async ({ start, rows: when, html }) => {
      const rows = Array.from({ length: 1000 }, (_, id) => ({ id, size: 30 + ((id * 37) % 60) }))
      const holder = document.createElement("div")
      document.body.prepend(holder)
      if (html) holder.setHTMLUnsafe(html)
      const probe = (holder.firstElementChild ??
        document.createElement("demo-virtual-jump-probe")) as JumpProbe
      if (when === "before") probe.rows = rows
      if (!html) {
        probe.start = start
        holder.append(probe)
      }
      const list = probe.shadowRoot!.querySelector("[data-list='rows']")!
      const created = new Set<number>()
      const collect = (nodes: Iterable<Node>) => {
        for (const node of nodes) {
          if (node instanceof HTMLElement && node.dataset.row) created.add(Number(node.dataset.row))
        }
      }
      collect(list.children)
      const observer = new MutationObserver((records) => {
        for (const record of records) collect(record.addedNodes)
      })
      observer.observe(list, { childList: true })
      if (when === "after") probe.rows = rows
      if (when === "microtask") queueMicrotask(() => (probe.rows = rows))

      // The message arrives after the first frame was laid out and painted.
      await new Promise((resolve) => {
        requestAnimationFrame(() => {
          const { port1, port2 } = new MessageChannel()
          port1.onmessage = resolve
          port2.postMessage(null)
        })
      })
      const row = list.querySelector(`[data-row="${start}"]`)?.getBoundingClientRect()
      const box = list.getBoundingClientRect()
      return {
        created: [...created],
        first: row ? { bottom: box.bottom - row.bottom, top: row.top - box.top } : null,
      }
    },
    { html, rows, start },
  )
}

/** Clicks a button of the probe and returns where `row` is right after the next paint. */
async function jump(page: Page, action: string, list: string, row: number): Promise<RowPlace> {
  return page.locator("demo-virtual-jump-probe").evaluate(
    async (probe, { action, list, row }) => {
      const root = probe.shadowRoot!
      root.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)!.click()
      await new Promise((resolve) => {
        requestAnimationFrame(() => {
          const { port1, port2 } = new MessageChannel()
          port1.onmessage = resolve
          port2.postMessage(null)
        })
      })
      const viewport = root.querySelector(`[data-list="${list}"]`)!
      const target = viewport.querySelector(`[data-row="${row}"]`)?.getBoundingClientRect()
      const box = viewport.getBoundingClientRect()
      return target ? { bottom: box.bottom - target.bottom, top: target.top - box.top } : null
    },
    { action, list, row },
  )
}

for (const rows of ["before", "after", "microtask"]) {
  test(`a jump from onConnected() shows its row in the first frame (rows set ${rows} connecting)`, async ({
    page,
  }) => {
    const { created, first } = await mountJumpProbe(page, { rows, start: 500 })
    expect(Math.abs(first!.top)).toBeLessThanOrEqual(1)
    // No row at the top of the list was ever created.
    expect(Math.min(...created)).toBeGreaterThan(480)
  })
}

test("a jump from onConnected() shows its row in the first frame after hydration", async ({
  page,
}) => {
  const filename = fileURLToPath(new URL("../src/virtual-jump-probe.wc.tsx", import.meta.url))
  const { html } = renderDeclarativeShadowDom({ filename, source: readFileSync(filename, "utf8") })
  const { created, first } = await mountJumpProbe(page, {
    html: html.replace("<demo-virtual-jump-probe", '$& start="500"'),
    rows: "after",
    start: 500,
  })
  expect(Math.abs(first!.top)).toBeLessThanOrEqual(1)
  expect(Math.min(...created)).toBeGreaterThan(480)
})

test("a jump right after a state change reaches the row it added", async ({ page }) => {
  await mountJumpProbe(page)
  for (const row of [1000, 1001]) {
    const place = await jump(page, "append", "rows", row)
    expect(Math.abs(place!.bottom)).toBeLessThanOrEqual(1)
  }
})

test("a row that wasn't rendered can take the focus right after a jump", async ({ page }) => {
  await mountJumpProbe(page)
  const place = await jump(page, "focus", "rows", 500)
  expect(Math.abs(place!.top - place!.bottom)).toBeLessThanOrEqual(2)
  const row = page.locator("demo-virtual-jump-probe [data-list='rows'] [data-row='500']")
  await expect(row).toBeFocused()

  // The focused row stays mounted while it is scrolled away, and leaves with the focus.
  const list = page.locator("demo-virtual-jump-probe [data-list='rows']")
  await list.evaluate((element) => (element.scrollTop = 0))
  await expect(list.locator("[data-row='0']")).toBeAttached()
  await expect(row).toBeFocused()
  await row.evaluate((element) => element.blur())
  await expect(row).not.toBeAttached()
})

test("the focus recipe also works under CSS scroll-behavior: smooth", async ({ page }) => {
  await mountJumpProbe(page)
  const probe = page.locator("demo-virtual-jump-probe")
  for (const [action, list] of [
    ["focus", "rows"],
    ["focus-scaled", "scaled"],
  ] as const) {
    await probe
      .locator(`[data-list='${list}']`)
      .evaluate((element) => (element.style.scrollBehavior = "smooth"))
    // In view, but not always in the exact center: the correction for measured
    // rows still animates here.
    const place = await jump(page, action, list, 500)
    expect(Math.min(place!.top, place!.bottom), list).toBeGreaterThanOrEqual(0)
    await expect(probe.locator(`[data-list='${list}'] [data-row='500']`)).toBeFocused()
  }
})

test("a list that starts at its end can start at another row", async ({ page }) => {
  await page.goto("/")
  await mountPageProbe(page, { chat: 1000, start: 1 })
  const row = page.locator("demo-virtual-page-jump-probe [data-list='chat'] [data-row='1']")
  await expect(row).toBeInViewport()
  expect(await page.evaluate(() => scrollY)).toBeLessThanOrEqual(40)
})

type PageProbe = HTMLElement & {
  chat: readonly number[]
  rowSize: number
  rows: readonly number[]
  start: number
}

/** Adds lists that scroll with the page at its top, and waits for two frames. */
async function mountPageProbe(
  page: Page,
  options: {
    chat?: number
    hidden?: boolean
    holder?: "details" | "div"
    rowSize?: number
    rows?: number
    start: number
  },
): Promise<void> {
  await page.evaluate(
    async ({ chat = 0, hidden = false, rowSize = 40, rows = 0, start, ...rest }) => {
      const holder = document.createElement(rest.holder ?? "div")
      holder.id = "holder"
      if (holder instanceof HTMLDetailsElement) holder.open = true
      holder.style.display = hidden ? "none" : ""
      document.body.prepend(holder)
      const probe = document.createElement("demo-virtual-page-jump-probe") as PageProbe
      probe.chat = Array.from({ length: chat }, (_, row) => row)
      probe.rows = Array.from({ length: rows }, (_, row) => row)
      probe.rowSize = rowSize
      probe.start = start
      holder.append(probe)
      for (let i = 0; i < 2; i += 1) await new Promise(requestAnimationFrame)
    },
    options,
  )
}

/** Shows the lists in `#holder` and returns the first row of one in view after the next paint. */
async function showHolder(page: Page, selector: string): Promise<number | null> {
  return page.locator(selector).evaluate(async (list) => {
    const holder = document.querySelector<HTMLElement>("#holder")!
    holder.style.display = ""
    if (holder instanceof HTMLDetailsElement) holder.open = true
    await new Promise((resolve) => {
      requestAnimationFrame(() => {
        const { port1, port2 } = new MessageChannel()
        port1.onmessage = resolve
        port2.postMessage(null)
      })
    })
    const top = Math.max(0, list.getBoundingClientRect().top)
    for (const row of list.querySelectorAll<HTMLElement>("[data-row]")) {
      if (row.getBoundingClientRect().bottom > top + 1) return Number(row.dataset.row)
    }
    return null
  })
}

test("a jump to a hidden list runs in the frame that shows it", async ({ page }) => {
  await page.goto("/")
  await page.evaluate(async () => {
    const holder = document.createElement("div")
    holder.id = "holder"
    holder.style.display = "none"
    document.body.prepend(holder)
    const probe = document.createElement("demo-virtual-jump-probe") as JumpProbe
    probe.rows = Array.from({ length: 1000 }, (_, id) => ({ id, size: 30 + ((id * 37) % 60) }))
    probe.start = 500
    holder.append(probe)
    for (let i = 0; i < 2; i += 1) await new Promise(requestAnimationFrame)
  })
  // A list with rows of a fixed size, which would otherwise show its end.
  await page.locator("demo-virtual-jump-probe").evaluate(async (probe) => {
    probe.shadowRoot!.querySelector<HTMLButtonElement>("[data-action='chat']")!.click()
    for (let i = 0; i < 2; i += 1) await new Promise(requestAnimationFrame)
  })
  expect(await showHolder(page, "demo-virtual-jump-probe [data-list='chat']")).toBe(20)
  expect(await showHolder(page, "demo-virtual-jump-probe [data-list='rows']")).toBe(500)

  // Hiding and showing the list again leaves the reader where they are.
  const list = page.locator("demo-virtual-jump-probe [data-list='rows']")
  await list.evaluate((element) => (element.scrollTop = 0))
  await expect(list.locator("[data-row='0']")).toBeAttached()
  await page.locator("#holder").evaluate(async (holder) => {
    holder.style.display = "none"
    await new Promise(requestAnimationFrame)
  })
  expect(await showHolder(page, "demo-virtual-jump-probe [data-list='rows']")).toBe(0)
})

test("a jump to a hidden list that scrolls with the page runs once it shows", async ({ page }) => {
  await page.goto("/")
  await mountPageProbe(page, { hidden: true, rows: 1000, start: 500 })
  await showHolder(page, "demo-virtual-page-jump-probe [data-list='rows']")
  const row = page.locator("demo-virtual-page-jump-probe [data-list='rows'] [data-row='500']")
  await expect(row).toBeInViewport()
})

test("a hidden list that stays at its end leaves the page alone when rows arrive", async ({
  page,
}) => {
  await page.goto("/")
  await mountPageProbe(page, { hidden: true, start: 1 })
  const tops = await page.evaluate(async () => {
    const filler = document.createElement("div")
    filler.style.height = "3000px"
    document.querySelector("#holder")!.after(filler)
    const probe = document.querySelector("demo-virtual-page-jump-probe") as PageProbe
    const tops: number[] = []
    for (const count of [1000, 1001]) {
      probe.chat = Array.from({ length: count }, (_, row) => row)
      for (let i = 0; i < 3; i += 1) await new Promise(requestAnimationFrame)
      tops.push(scrollY)
    }
    return tops
  })
  expect(tops).toEqual([0, 0])

  // The jump that waits for the list isn't taken for the reader's own scrolling.
  expect(await showHolder(page, "demo-virtual-page-jump-probe [data-list='chat']")).toBe(1)
})

for (const holder of ["div", "details"] as const) {
  // Rows with another size than estimated make the list correct its scroll
  // offset as soon as it shows. That isn't the reader's scrolling either.
  for (const rowSize of [40, 56]) {
    test(`a measured list in a hidden ${holder} jumps again with rows of ${rowSize}px`, async ({
      page,
    }) => {
      await page.goto("/")
      await mountPageProbe(page, { holder, rowSize, rows: 1000, start: 300 })
      const probe = page.locator("demo-virtual-page-jump-probe")
      await expect(probe.locator("[data-row='300']")).toBeInViewport()

      const moved = await probe.evaluate(async (element) => {
        const frames = async () => {
          for (let i = 0; i < 3; i += 1) await new Promise(requestAnimationFrame)
        }
        const box = document.querySelector<HTMLElement>("#holder")!
        if (box instanceof HTMLDetailsElement) box.open = false
        else box.style.display = "none"
        await frames()
        const before = scrollY
        element.shadowRoot!.querySelector("button")!.click()
        await frames()
        return scrollY - before
      })
      expect(moved).toBe(0)
      expect(await showHolder(page, "demo-virtual-page-jump-probe [data-list='rows']")).toBe(500)
    })
  }
}

for (const waitsFor of ["rows", "a viewport"]) {
  test(`a jump that waits for ${waitsFor} is dropped when the reader scrolls first`, async ({
    page,
  }) => {
    await page.goto("/")
    const hidden = waitsFor === "a viewport"
    await mountPageProbe(page, { hidden, rows: hidden ? 1000 : 0, start: 500 })
    await page.mouse.move(300, 300)
    await page.mouse.wheel(0, 200)
    await expect.poll(() => page.evaluate(() => scrollY)).toBe(200)
    await page.locator("demo-virtual-page-jump-probe").evaluate((probe) => {
      ;(probe as PageProbe).rows = Array.from({ length: 1000 }, (_, row) => row)
    })
    await showHolder(page, "demo-virtual-page-jump-probe [data-list='rows']")
    const rows = page.locator("demo-virtual-page-jump-probe [data-list='rows']")
    await expect(rows.locator("[data-row='5']")).toBeAttached()
    await expect(rows.locator("[data-row='500']")).not.toBeAttached()
    expect(await page.evaluate(() => scrollY)).toBe(200)
  })
}

test("every virtual list of a component has its own ref", async ({ page }) => {
  await mountJumpProbe(page)
  // The jump also replaces the scroll that keeps the chat at its end.
  const message = await jump(page, "chat", "chat", 20)
  expect(Math.abs(message!.top)).toBeLessThanOrEqual(1)
  const probe = page.locator("demo-virtual-jump-probe")
  await expect(probe.locator("[data-list='rows'] [data-row='0']")).toBeAttached()

  // A list inside <Show> jumps as soon as its branch shows, and again later.
  for (let i = 0; i < 2; i += 1) {
    const detail = await jump(page, "details", "details", 300)
    expect(Math.abs(detail!.top)).toBeLessThanOrEqual(1)
    await probe.locator("[data-list='details']").evaluate((element) => (element.scrollTop = 0))
    await probe.locator("[data-action='details']").click()
    await expect(probe.locator("[data-list='details']")).toBeHidden()
  }
})
