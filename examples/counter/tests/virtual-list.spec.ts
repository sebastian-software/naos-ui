import { expect, test } from "@playwright/test"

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

  // Verify the imperative range() getter on Symbol.for("naos.virtual").
  const initialRange = await host.evaluate((el) => {
    const handle = (
      el as unknown as Record<symbol, { range(): { start: number; end: number; count: number } }>
    )[Symbol.for("naos.virtual")]
    return handle?.range()
  })
  expect(initialRange?.start).toBe(0)
  expect(initialRange?.count).toBe(30)
  expect(initialRange?.end).toBeGreaterThan(5)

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

test("virtualized naos-listbox renders 10k data items with custom renderItem and keyboard navigation", async ({
  page,
}) => {
  await page.goto("/")

  const host = page.locator("#virtual-list-case #virtual-listbox-demo")
  const content = host.locator("[part='content']")
  const options = content.locator("[role='option']")

  await expect(content).toHaveAttribute("data-virtual", "")
  await expect.poll(() => options.count()).toBeGreaterThan(4)
  expect(await options.count()).toBeLessThan(30)
  await expect(options.first()).toHaveAttribute("aria-setsize", "10000")
  await expect(options.first()).toHaveAttribute("aria-posinset", "1")
  await expect(options.first().locator("[data-member-row='member-0']")).toBeVisible()

  // Focus listbox, press End to jump across 10,000 unmounted items to member-9999, then select via Enter.
  await content.focus()
  await page.keyboard.press("End")
  const lastOption = content.locator("[data-value='member-9999']")
  await expect(lastOption).toBeVisible()
  await expect(lastOption).toHaveAttribute("data-highlighted", "")
  await expect(lastOption).toHaveAttribute("aria-posinset", "10000")
  const lastId = await lastOption.getAttribute("id")
  expect(lastId).toBeTruthy()
  await expect(content).toHaveAttribute("aria-activedescendant", lastId!)

  await page.keyboard.press("Enter")
  await expect(lastOption).toHaveAttribute("aria-selected", "true")
  await expect(page.locator("#virtual-listbox-event")).toHaveText("Selected members: member-9999")

  // Press Home to jump back to member-0 and add it to the multiple selection.
  await page.keyboard.press("Home")
  const firstOption = content.locator("[data-value='member-0']")
  await expect(firstOption).toBeVisible()
  await page.keyboard.press("Enter")
  await expect(firstOption).toHaveAttribute("aria-selected", "true")
  await expect(page.locator("#virtual-listbox-event")).toHaveText(
    "Selected members: member-9999, member-0",
  )

  // Confirm DOM stays windowed (< 30 rows out of 10,000).
  expect(await options.count()).toBeLessThan(30)
})

test("virtualized naos-select opens 10k popup, navigates to End, and updates trigger label", async ({
  page,
}) => {
  await page.goto("/")

  const host = page.locator("#virtual-list-case #virtual-select-demo")
  const trigger = host.locator("[part='trigger']")
  const list = host.locator("[part='list']")
  const options = list.locator("[role='option']")

  await trigger.click()
  await expect(host.locator("[part='content']")).toBeVisible()
  await expect.poll(() => options.count()).toBeGreaterThan(3)
  expect(await options.count()).toBeLessThan(30)
  await expect(options.first()).toHaveAttribute("aria-setsize", "10000")

  await page.keyboard.press("End")
  const lastOption = list.locator("[data-value='dest-9999']")
  await expect(lastOption).toBeVisible()
  await expect(lastOption).toHaveAttribute("aria-posinset", "10000")

  await page.keyboard.press("Enter")
  await expect(host.locator("[part='value']")).toHaveText("Cluster #10000")
  await expect(page.locator("#virtual-select-event")).toHaveText("Selected destination: dest-9999")
  await expect(host.locator("[part='content']")).toBeHidden()
})

test("async paged naos-combobox searches server pages, highlights with renderItem, and loads page 2", async ({
  page,
}) => {
  await page.goto("/")

  const demo = page.locator("#virtual-list-case demo-virtual-combobox")
  const combobox = demo.locator("naos-combobox")
  const input = combobox.locator("[part='input']")
  const list = combobox.locator("[part='list']")

  // Initial page 1 loads 25 of 240 cities.
  await expect(demo.locator("[data-city-loaded]")).toHaveText("25")
  await expect(demo.locator("[data-city-total]")).toHaveText("240")

  // Focus input and type "Neo" -> server-paged resource switches to 30 Neo* cities (25 on page 1),
  // rendered with custom <mark> highlights via renderItem.
  await input.click()
  await input.fill("Neo")
  await expect(demo.locator("[data-city-total]")).toHaveText("30")
  await expect(demo.locator("[data-city-loaded]")).toHaveText("25")
  await expect(list.locator("mark").first()).toHaveText("Neo")

  // Navigate to the end of page 1 -> naos-load-more fetches the remaining 5 items -> 30 / 30 loaded.
  await page.keyboard.press("End")
  await expect(demo.locator("[data-city-loaded]")).toHaveText("30")

  // Press Enter to select the highlighted match.
  await page.keyboard.press("Enter")
  await expect(demo.locator("[data-city-selected]")).toHaveText(/^city-\d{3}$/)
  await expect(combobox.locator("[part='content']")).toBeHidden()
})

test("virtual demos and popups keep constant width while scrolling", async ({ page }) => {
  await page.goto("/")

  const measureWidth = async (locator: ReturnType<typeof page.locator>) => {
    const box = await locator.boundingBox()
    expect(box).not.toBeNull()
    return box!.width
  }

  // 1. 100k fixed virtual list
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

  // 2. Virtualized naos-listbox (10k items)
  const listboxContent = page.locator("#virtual-list-case #virtual-listbox-demo [part='content']")
  const listboxBefore = await measureWidth(listboxContent)
  await listboxContent.evaluate((el) => {
    el.scrollTop = 220_000
  })
  await expect
    .poll(() => listboxContent.locator("[role='option']").first().getAttribute("aria-posinset"))
    .not.toBe("1")
  const listboxAfter = await measureWidth(listboxContent)
  expect(Math.abs(listboxAfter - listboxBefore)).toBeLessThanOrEqual(0.5)

  // 3. Virtualized naos-select popup (10k items) matches trigger width and never shifts on scroll
  const selectHost = page.locator("#virtual-list-case #virtual-select-demo")
  const selectTrigger = selectHost.locator("[part='trigger']")
  const selectContent = selectHost.locator("[part='content']")
  const selectList = selectHost.locator("[part='list']")
  const triggerWidth = await measureWidth(selectTrigger)
  await selectTrigger.click()
  await expect(selectContent).toBeVisible()
  const selectBefore = await measureWidth(selectContent)
  expect(Math.abs(selectBefore - triggerWidth)).toBeLessThanOrEqual(1)
  await selectList.evaluate((el) => {
    el.scrollTop = 210_000
  })
  await expect
    .poll(() => selectList.locator("[role='option']").first().getAttribute("aria-posinset"))
    .not.toBe("1")
  const selectAfter = await measureWidth(selectContent)
  expect(Math.abs(selectAfter - selectBefore)).toBeLessThanOrEqual(0.5)
  await page.keyboard.press("Escape")

  // 4. Async virtualized naos-combobox popup matches control width and never shifts on scroll
  const comboHost = page.locator("#virtual-list-case demo-virtual-combobox naos-combobox")
  const comboControl = comboHost.locator("[part='control']")
  const comboContent = comboHost.locator("[part='content']")
  const comboList = comboHost.locator("[part='list']")
  const controlWidth = await measureWidth(comboControl)
  await comboHost.locator("[part='input']").click()
  await expect(comboContent).toBeVisible()
  const comboBefore = await measureWidth(comboContent)
  expect(Math.abs(comboBefore - controlWidth)).toBeLessThanOrEqual(1)
  await comboList.evaluate((el) => {
    el.scrollTop = 600
  })
  await expect(
    page.locator("#virtual-list-case demo-virtual-combobox [data-city-loaded]"),
  ).toHaveText("50")
  const comboAfter = await measureWidth(comboContent)
  expect(Math.abs(comboAfter - comboBefore)).toBeLessThanOrEqual(0.5)
})
