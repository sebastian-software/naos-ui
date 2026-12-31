import { expect, test, type JSHandle, type Page } from "@playwright/test"
import type { ListKind, mountDriverList } from "../fixtures/virtual-place/driver-list.ts"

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

  // Filter down to Alerts (every 10th row -> 10,000 rows). The selected row is one of
  // them and keeps its place in the list. The line above the list may wrap differently.
  const rowTop = () =>
    targetRow.evaluate(
      (row) => row.getBoundingClientRect().top - row.parentElement!.getBoundingClientRect().top,
    )
  const topBefore = await rowTop()
  await host.locator("[data-filter='alert']").click()
  await expect(host.locator("[data-total-count]")).toHaveText("10,000")
  await expect(targetRow).toHaveAttribute("aria-posinset", "5001")
  expect(Math.abs((await rowTop()) - topBefore)).toBeLessThanOrEqual(1)

  // Without an alert on screen, the list goes on with the next one.
  await host.locator("[data-filter='all']").click()
  await expect(host.locator("[data-total-count]")).toHaveText("100,000")
  await viewport.evaluate((list) => (list.scrollTop = 30_001 * 40))
  await expect(viewport.locator("li[data-row-id='30001']")).toBeAttached()
  await host.locator("[data-filter='alert']").click()
  const nextAlert = viewport.locator("li[data-row-id='30010']")
  await expect(nextAlert).toHaveAttribute("aria-posinset", "3002")
  await expect(nextAlert).toBeInViewport({ ratio: 0.9 })

  // Jump back to top.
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
  // and confirm the anchor stays in place. The demo only updates its state.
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

for (const [name, scroller] of [
  ["fixed", "ul"],
  ["scaled", "ul"],
  ["panel", ".panel"],
  ["window", null],
] as const) {
  test(`rows stay in place when rows change above the reader (${name} list)`, async ({ page }) => {
    await page.goto("/virtual-place.html")
    const tag = `demo-place-${name}-list`
    await page.waitForFunction((tagName) => customElements.get(tagName) !== undefined, tag)

    const results = await page.evaluate(
      async ({ tagName, selector, varied }) => {
        type Row = { id: number; height: number }
        const frame = () => new Promise((resolve) => requestAnimationFrame(resolve))
        const settle = async () => {
          for (let i = 0; i < 6; i += 1) await frame()
        }
        const range = (from: number, to: number): Row[] =>
          Array.from({ length: to - from }, (_, i) => ({
            id: from + i,
            height: varied ? 30 + (((from + i) * 37 + 6000) % 60) : 40,
          }))

        const mount = async (rows: Row[], top: number) => {
          const host = document.createElement(tagName) as HTMLElement & { rows: Row[] }
          host.rows = rows
          document.body.replaceChildren(host)
          await settle()
          const root = host.shadowRoot!
          const scroller = selector ? root.querySelector(selector)! : document.scrollingElement!
          const viewTop = () => (selector ? scroller.getBoundingClientRect().top : 0)
          scroller.scrollTop = top
          await settle()
          const rowTop = (id: number) =>
            (root.querySelector(`li[data-id="${id}"]`)?.getBoundingClientRect().top ?? Number.NaN) -
            viewTop()
          const firstVisible = () =>
            [...root.querySelectorAll<HTMLElement>("li[data-id]")]
              .filter((row) => row.getBoundingClientRect().bottom > viewTop() + 1)
              .map((row) => Number(row.dataset.id))
              .sort((a, b) => rowTop(a) - rowTop(b))[0]!
          return { host, root, scroller, rowTop, firstVisible }
        }

        const drifts: Record<string, number[]> = {}
        const changes: Record<string, (rows: Row[]) => Row[]> = {
          "added above": (rows) => [...range(-20, 0), ...rows],
          "added at both ends": (rows) => [...range(-20, 0), ...rows, ...range(1000, 1030)],
          "removed above": (rows) => rows.filter((row) => row.id < 10 || row.id >= 30),
          "fixed length": (rows) => [...rows.slice(3), ...range(1000, 1003)],
        }
        for (const [label, change] of Object.entries(changes)) {
          const rows = range(0, 1000)
          const view = await mount(rows, 4015)
          const id = view.firstVisible()
          const before = view.rowTop(id)
          view.host.rows = change(rows)
          await frame()
          // Right after the update, and once every new row is measured.
          const first = view.rowTop(id) - before
          await settle()
          drifts[label] = [first, view.rowTop(id) - before]
        }

        const top = await mount(range(0, 1000), 0)
        top.host.rows = range(-20, 1000)
        await settle()
        const firstAtTop = [top.firstVisible(), top.scroller.scrollTop]

        const sorted = await mount(range(0, 1000), 4015)
        const offset = sorted.scroller.scrollTop
        sorted.host.rows = range(0, 1000).reverse()
        await settle()
        const reversedBy = sorted.scroller.scrollTop - offset

        return { drifts, firstAtTop, reversedBy }
      },
      { tagName: tag, selector: scroller, varied: name === "panel" || name === "window" },
    )

    for (const [change, drift] of Object.entries(results.drifts)) {
      for (const px of drift) expect(Math.abs(px), change).toBeLessThanOrEqual(1.01)
    }
    // A reader at the very top sees the new rows.
    expect(results.firstAtTop).toEqual([-20, 0])
    // A new order isn't followed. Measuring the new rows can move it by a few pixels.
    expect(Math.abs(results.reversedBy)).toBeLessThan(100)
  })
}

type DriverList = ReturnType<typeof mountDriverList>

/** Mounts a list that is driven without a component. */
async function driverList(
  page: Page,
  kind: ListKind,
  options: Parameters<typeof mountDriverList>[1],
): Promise<JSHandle<DriverList>> {
  await page.goto("/virtual-place.html")
  return page.evaluateHandle(
    async ({ kind, options }) => {
      const path = "/fixtures/virtual-place/driver-list.ts"
      const fixture = (await import(path)) as { mountDriverList: typeof mountDriverList }
      return fixture.mountDriverList(kind, options)
    },
    { kind, options },
  )
}

for (const kind of ["container", "window", "scaled"] as const) {
  test(`rows don't drift when the browser rounds each correction (${kind})`, async ({ page }) => {
    const handle = await driverList(page, kind, { size: 40.5 })
    const drift = await handle.evaluate(async (list) => {
      const frame = () => new Promise((resolve) => requestAnimationFrame(resolve))
      list.set(Array.from({ length: 500 }, (_, id) => ({ id })))
      await frame()
      list.box.scrollTo({ top: 4010, behavior: "instant" })
      await frame()
      await frame()
      const { id } = list.items()[list.firstIndex()]!
      const before = list.rowTop(id)
      for (let added = 1; added <= 40; added += 1) {
        list.set([{ id: -added }, ...list.items()])
        await frame()
      }
      return list.rowTop(id) - before
    })
    expect(Math.abs(drift)).toBeLessThanOrEqual(1)
  })

  for (const cssSmooth of [false, true]) {
    test(`a smooth scrollToIndex() arrives while rows are added above it (${kind}${cssSmooth ? ", CSS" : ""})`, async ({
      page,
    }) => {
      const options = { cssSmooth, maxScrollSize: kind === "scaled" ? 20_000 : undefined }
      const handle = await driverList(page, kind, options)
      const result = await handle.evaluate(async (list) => {
        const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
        const event = (type: string) =>
          new Promise((resolve) => list.events.addEventListener(type, resolve, { once: true }))
        list.set(Array.from({ length: 3000 }, (_, id) => ({ id })))
        await wait(50)
        const animates = getComputedStyle(list.box).scrollBehavior === "smooth"
        const moving = event("scroll")
        const arrived = event("scrollend").then(() => true)
        list.driver.scrollToIndex(2500, {
          align: "start",
          behavior: animates ? "auto" : "smooth",
        })
        await moving
        const startedAt = list.firstIndex()
        // Once it has arrived, rows are held again.
        for (let added = 1, end = false; !end && list.firstIndex() < 2500; added += 1) {
          const ids = Array.from({ length: 5 }, (_, i) => ({ id: -5 * added + i }))
          list.set([...ids, ...list.items()])
          end = Boolean(await Promise.race([arrived, wait(40)]))
        }
        await wait(50)
        return { startedAt, index: list.firstIndex() }
      })
      // It was on its way when the first rows arrived, and got to the index it was sent to.
      expect(result.startedAt).toBeLessThan(2400)
      expect(result.index).toBe(2500)
    })
  }

  test(`a smooth jump to the end stays there with the rows that arrive on the way (${kind})`, async ({
    page,
  }) => {
    const handle = await driverList(page, kind, { anchor: "end" })
    const result = await handle.evaluate(async (list) => {
      const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
      list.set(Array.from({ length: 3000 }, (_, id) => ({ id })))
      await wait(50)
      list.driver.scrollToIndex(100, { align: "start", behavior: "instant" })
      await wait(50)
      const arrived = new Promise((resolve) =>
        list.events.addEventListener("scrollend", resolve, { once: true }),
      )
      list.driver.scrollToIndex(2999, { align: "end", behavior: "smooth" })
      await wait(100)
      list.set([{ id: -1 }, ...list.items()])
      await wait(20)
      const onTheWay = list.distanceToEnd()
      list.set([...list.items(), { id: 3000 }])
      await arrived
      await wait(50)
      const there = list.distanceToEnd()
      // The reader is at the end now, so the list stays there.
      list.set([...list.items(), { id: 3001 }])
      await wait(50)
      return { onTheWay, there, later: list.distanceToEnd() }
    })
    expect(result.onTheWay).toBeGreaterThan(1000)
    expect(Math.abs(result.there)).toBeLessThanOrEqual(1)
    expect(Math.abs(result.later)).toBeLessThanOrEqual(1)
  })

  test(`rows are held again after a smooth jump that stopped without a scrollend (${kind})`, async ({
    page,
  }) => {
    // Safari has the event only since 26.2.
    await page.addInitScript(() =>
      window.addEventListener("scrollend", (event) => event.stopImmediatePropagation(), true),
    )
    for (const anchor of [undefined, "end"] as const) {
      const handle = await driverList(page, kind, { anchor })
      const drift = await handle.evaluate(async (list) => {
        const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
        list.set(Array.from({ length: 3000 }, (_, id) => ({ id })))
        await wait(50)
        list.driver.scrollToIndex(100, { align: "start", behavior: "instant" })
        await wait(50)
        list.driver.scrollToIndex(2999, { align: "end", behavior: "smooth" })
        await wait(100)
        // Stops the animation where it is, like a finger on the list.
        list.box.scrollTo({ top: list.box.scrollTop, behavior: "instant" })
        await wait(1200)
        const { id } = list.items()[list.firstIndex()]!
        const before = list.rowTop(id)
        list.set([{ id: -2 }, { id: -1 }, ...list.items()])
        await wait(50)
        return list.rowTop(id) - before
      })
      expect(Math.abs(drift)).toBeLessThanOrEqual(1)
    }
  })

  test(`a list stays at its end without animating under CSS smooth scrolling (${kind})`, async ({
    page,
  }) => {
    const handle = await driverList(page, kind, { cssSmooth: true, anchor: "end" })
    const distances = await handle.evaluate(async (list) => {
      const frame = () => new Promise((resolve) => requestAnimationFrame(resolve))
      list.set(Array.from({ length: 300 }, (_, id) => ({ id })))
      await frame()
      const opened = list.distanceToEnd()
      list.set(Array.from({ length: 320 }, (_, id) => ({ id })))
      await frame()
      return [opened, list.distanceToEnd()]
    })
    for (const distance of distances) expect(Math.abs(distance)).toBeLessThanOrEqual(1)
  })
}
