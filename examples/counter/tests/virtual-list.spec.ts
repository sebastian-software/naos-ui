import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"

import { expect, test, type JSHandle, type Page } from "@playwright/test"
import { renderDeclarativeShadowDom } from "@naos-ui/compiler"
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
  // With a sticky header.
  ["table", ".viewport"],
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
            (root.querySelector(`[data-id="${id}"]`)?.getBoundingClientRect().top ?? Number.NaN) -
            viewTop()
          const firstVisible = () =>
            [...root.querySelectorAll<HTMLElement>("[data-id]")]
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

  test(`a jump in the same tick as rows added above goes to its row (${name} list)`, async ({
    page,
  }) => {
    await page.goto("/virtual-place.html")
    const tag = `demo-place-${name}-list`
    await page.waitForFunction((tagName) => customElements.get(tagName) !== undefined, tag)

    const tops = await page.evaluate(
      async ({ tagName, selector, varied }) => {
        type Row = { id: number; height: number }
        type List = { scrollToIndex(index: number, options: { align: "start" }): void }
        const settle = async () => {
          for (let i = 0; i < 6; i += 1) await new Promise(requestAnimationFrame)
        }
        const range = (from: number, to: number): Row[] =>
          Array.from({ length: to - from }, (_, i) => ({
            id: from + i,
            height: varied ? 30 + (((from + i) * 37 + 6000) % 60) : 40,
          }))
        const tops: number[] = []
        for (const jumpFirst of [false, true]) {
          let list!: List
          const host = document.createElement(tagName) as HTMLElement & {
            rows: Row[]
            onList: (list: List) => void
          }
          host.onList = (handle) => (list = handle)
          host.rows = range(0, 1000)
          document.body.replaceChildren(host)
          await settle()
          const root = host.shadowRoot!
          const scroller = selector ? root.querySelector(selector)! : document.scrollingElement!
          scroller.scrollTop = 4015
          await settle()

          const jump = () => list.scrollToIndex(320, { align: "start" })
          if (jumpFirst) jump()
          host.rows = range(-20, 1000)
          if (!jumpFirst) jump()
          await settle()
          const viewTop = selector ? scroller.getBoundingClientRect().top : 0
          const row = root.querySelector('[data-id="300"]')
          tops.push((row?.getBoundingClientRect().top ?? Number.NaN) - viewTop)
        }
        return tops
      },
      { tagName: tag, selector: scroller, varied: name === "panel" || name === "window" },
    )
    // Below the sticky header.
    const start = name === "table" ? 40 : 0
    for (const top of tops) expect(Math.abs(top - start)).toBeLessThanOrEqual(1.01)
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
          // The jump can be there before its rows are.
          await new Promise((resolve) => requestAnimationFrame(resolve))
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
    const maxScrollSize = kind === "scaled" ? 20_000 : undefined
    const handle = await driverList(page, kind, { anchor: "end", maxScrollSize })
    const result = await handle.evaluate(async (list) => {
      const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
      list.set(Array.from({ length: 3000 }, (_, id) => ({ id })))
      await wait(50)
      list.driver.scrollToIndex(100, { align: "start", behavior: "instant" })
      // Until its `scrollend`, too, which can come late.
      await list.settle()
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

  test(`a smooth jump that starts right after another scroll arrives (${kind})`, async ({
    page,
  }) => {
    const maxScrollSize = kind === "scaled" ? 20_000 : undefined
    for (const measured of [false, true]) {
      for (const anchor of [undefined, "end"] as const) {
        const handle = await driverList(page, kind, { anchor, maxScrollSize, measured })
        await handle.evaluate(async (list, anchor) => {
          const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
          list.set(Array.from({ length: 3000 }, (_, id) => ({ id })))
          await wait(100)
          list.driver.scrollToIndex(100, { align: "start", behavior: "instant" })
          // The `scrollend` of the first scroll comes when this one runs already.
          list.driver.scrollToIndex(anchor ? 2999 : 1500, {
            align: anchor ?? "start",
            behavior: "smooth",
          })
          await wait(100)
          if (anchor) list.set([{ id: -1 }, ...list.items()])
        }, anchor)
        const missedBy = () =>
          handle.evaluate(
            (list, anchor) => Math.abs(anchor ? list.distanceToEnd() : list.rowTop(1500)),
            anchor,
          )
        const name = `${measured ? "measured" : "fixed"}, ${anchor ? "end" : "row 1500"}`
        await expect.poll(missedBy, name).toBeLessThanOrEqual(1)
      }
    }
  })

  test(`rows are held again after a smooth jump that stopped without a scrollend (${kind})`, async ({
    page,
  }) => {
    // Safari has the event only since 26.2.
    await page.addInitScript(() =>
      window.addEventListener("scrollend", (event) => event.stopImmediatePropagation(), true),
    )
    const maxScrollSize = kind === "scaled" ? 20_000 : undefined
    for (const anchor of [undefined, "end"] as const) {
      const handle = await driverList(page, kind, { anchor, maxScrollSize })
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

  test(`a list next to other elements keeps its row sizes while a \`<Show>\` is closed (${kind})`, async ({
    page,
  }) => {
    const handle = await driverList(page, kind, { measured: true, rowsIn: "wrapper" })
    const result = await handle.evaluate(async (list) => {
      // The list has no box of its own, and the closed `<Show>` hides only the rows.
      const wrapper = document.querySelector<HTMLElement>("[data-list]")!
      const jump = async () => {
        list.driver.scrollToIndex(500, { align: "start" })
        await list.settle()
        return { top: list.rowTop(500), total: list.driver.total }
      }
      list.set(Array.from({ length: 1000 }, (_, id) => ({ id })))
      await list.settle()
      const before = await jump()
      wrapper.style.display = "none"
      await list.settle()
      wrapper.style.display = "contents"
      await list.settle()
      const total = list.driver.total
      return { before, total, after: await jump() }
    })
    expect(Math.abs(result.before.top)).toBeLessThanOrEqual(1)
    expect(result.total).toBe(result.before.total)
    expect(Math.abs(result.after.top)).toBeLessThanOrEqual(1)
  })

  test(`rows added to a hidden list leave the content around it alone (${kind})`, async ({
    page,
  }) => {
    for (const anchor of [undefined, "end"] as const) {
      for (const at of ["middle", "end"] as const) {
        const handle = await driverList(page, kind, { anchor })
        const result = await handle.evaluate(async (list, at) => {
          const settle = async () => {
            for (let i = 0; i < 4; i += 1) await new Promise(requestAnimationFrame)
          }
          const element = document.querySelector<HTMLElement>("[data-list]")!
          const article = document.createElement("div")
          article.style.height = "40000px"
          element.after(article)
          // Only the list may scroll here, not the browser's scroll anchoring.
          list.box.style.overflowAnchor = "none"
          list.set(Array.from({ length: 500 }, (_, id) => ({ id })))
          await settle()
          list.driver.scrollToIndex(at === "end" ? 499 : 250, {
            align: at === "end" ? at : "start",
          })
          await settle()
          const before = list.box.scrollTop
          const add = (count: number) =>
            list.set([
              ...Array.from({ length: count }, (_, i) => ({ id: list.items()[0]!.id - count + i })),
              ...list.items(),
            ])
          // Hidden in the same render, and later while it is hidden.
          add(10)
          element.style.display = "none"
          await settle()
          const tops = [list.box.scrollTop]
          add(20)
          await settle()
          tops.push(list.box.scrollTop)
          return { before, tops }
        }, at)
        expect(result.before).toBeGreaterThan(5000)
        expect(result.tops, `${anchor} ${at}`).toEqual([result.before, result.before])
      }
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

test("the focus recipe also works when the scroll-padding leaves no room", async ({ page }) => {
  await mountJumpProbe(page)
  const probe = page.locator("demo-virtual-jump-probe")
  for (const [action, list] of [
    ["focus", "rows"],
    ["focus-scaled", "scaled"],
  ] as const) {
    await probe
      .locator(`[data-list='${list}']`)
      .evaluate((element) => (element.style.scrollPaddingTop = "900px"))
    const place = await jump(page, action, list, 500)
    expect(Math.abs(place!.top - place!.bottom), list).toBeLessThanOrEqual(2)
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

test("virtual list keeps rows in place when CSS puts margins between them", async ({ page }) => {
  await page.goto("/")

  const host = page.locator("#virtual-list-case demo-virtual-list")
  const viewport = host.locator("ul[part='viewport']")
  await expect.poll(() => viewport.locator("li[role='option']").count()).toBeGreaterThan(5)

  await host.evaluate((el) => {
    const style = document.createElement("style")
    style.textContent = "ul li[role='option'] { margin-bottom: 8px }"
    el.shadowRoot!.append(style)
  })
  // The list notices the new spacing once it scrolls: 100,000 rows of 40px + 8px.
  await viewport.evaluate((el) => {
    el.scrollTop = 200
  })
  await expect
    .poll(() => viewport.evaluate((el) => el.scrollHeight))
    .toBeGreaterThanOrEqual(100_000 * 48 - 8)

  await host.locator("[data-jump='middle']").click()
  const row = viewport.locator("li[data-row-id='50000']")
  const offset = () =>
    row.evaluate(
      (el) => el.getBoundingClientRect().top - el.parentElement!.getBoundingClientRect().top,
    )
  // Centered in the 280px viewport.
  await expect.poll(offset).toBeGreaterThan(80)
  const before = await offset()
  expect(before).toBeLessThan(160)

  // Every 40px step moves the row by 40px.
  for (let step = 1; step <= 4; step += 1) {
    await viewport.evaluate((el) => {
      el.scrollTop += 40
    })
    await expect.poll(offset).toBeCloseTo(before - step * 40, 0)
  }
})

test("measured chat stays at its end when it shrinks and grows", async ({ page }) => {
  await page.goto("/")

  const feed = page.locator("#virtual-list-case demo-virtual-chat ul[part='feed']")
  const belowEnd = () =>
    feed.evaluate((el) => {
      const last = el.querySelector("li[data-msg-id='127']")
      return last ? el.scrollHeight - el.clientHeight - el.scrollTop : Number.NaN
    })
  await expect.poll(belowEnd).toBeLessThanOrEqual(1)

  // The keyboard opens and closes.
  for (const height of ["140px", "300px"]) {
    await feed.evaluate((el, next) => {
      el.style.height = next
    }, height)
    await expect.poll(belowEnd).toBeLessThanOrEqual(1)
  }

  // A reader who scrolled up keeps their place.
  await feed.evaluate((el) => {
    el.scrollTop -= 600
  })
  await page.waitForTimeout(300)
  const scrollTop = await feed.evaluate((el) => el.scrollTop)
  await feed.evaluate((el) => {
    el.style.height = "140px"
  })
  await page.waitForTimeout(300)
  expect(await feed.evaluate((el) => el.scrollTop)).toBeCloseTo(scrollTop, 0)
})

type PinnedList = {
  driver: "containerDriver" | "scaledContainerDriver" | "windowDriver"
  /** The page scrolls instead of a scroller of 600px. */
  onPage?: boolean
  /** Row heights: what the list is told, and what they are. */
  size?: number
  estimate?: number
  rowHeight: number
  /** Row counts, one after the other. */
  counts: number[]
}

/** Renders a list that is pinned to its end, in a scroller of 600px or on the page. */
async function growPinnedList(page: Page, options: PinnedList) {
  await page.goto("/")
  return page.evaluate(async ({ driver: kind, onPage, size, estimate, rowHeight, counts }) => {
    const path = "/@id/@naos-ui/virtual"
    const { fixedLayout, measuredLayout, syncSpacer, ...drivers } = (await import(
      /* @vite-ignore */ path
    )) as typeof import("@naos-ui/virtual")
    const isWindow = onPage || kind === "windowDriver"
    const view = document.createElement("div")
    if (!isWindow) view.style.cssText = "height:600px;overflow:auto"
    const list = document.createElement("ul")
    list.style.cssText = "margin:0;padding:0;list-style:none"
    view.append(list)
    document.body.style.margin = "0"
    document.body.replaceChildren(view)

    let count = 0
    let renders = 0
    const rows = new Map<number, HTMLElement>()
    const render = () => {
      renders += 1
      // Without a limit, a failing list would block this page.
      if (renders > 200) return
      driver.setLength(count)
      const nodes: HTMLElement[] = []
      for (const segment of driver.segments()) {
        if (segment.kind === "spacer") {
          nodes.push(syncSpacer(list, undefined, segment.size))
          continue
        }
        for (let i = segment.start; i < segment.end; i += 1) {
          let row = rows.get(i)
          if (!row) {
            row = document.createElement("li")
            row.style.height = `${rowHeight}px`
            rows.set(i, row)
          }
          nodes.push(row)
        }
      }
      for (const [i, row] of rows) {
        if (nodes.includes(row)) continue
        driver.unobserveRow(row)
        rows.delete(i)
      }
      list.replaceChildren(...nodes)
      if (estimate) for (const [i, row] of rows) driver.observeRow(row, i)
    }
    const driver = drivers[kind](list, {
      layout: estimate ? measuredLayout(estimate) : fixedLayout(size!),
      anchor: "end",
      ...(onPage ? { scroller: document.scrollingElement as HTMLElement } : {}),
      onRange: () => queueMicrotask(render),
    })

    let mostRenders = 0
    let mostBelow = -Infinity
    for (const next of counts) {
      count = next
      renders = 0
      render()
      for (let frame = 0; frame < 4; frame += 1) await new Promise(requestAnimationFrame)
      const end = isWindow ? innerHeight : view.getBoundingClientRect().bottom
      const last = rows.get(count - 1)?.getBoundingClientRect().bottom ?? Infinity
      mostRenders = Math.max(mostRenders, renders)
      mostBelow = Math.max(mostBelow, last - end)
    }
    driver.destroy()
    // `Infinity` when the last row isn't rendered.
    return { mostRenders, mostBelow: String(Math.round(mostBelow)) }
  }, options)
}

// Firefox rounds positions this far down, so the list ends up a pixel off. That
// used to render forever and block the page.
for (const [name, options] of [
  ["starts with more rows than a scroller holds", { size: 120, rowHeight: 120, counts: [160_000] }],
  ["grows past what a scroller holds", { size: 120, rowHeight: 120, counts: [1000, 160_000] }],
  ["starts with rows below their estimate", { estimate: 72, rowHeight: 24, counts: [400_000] }],
] as const) {
  test(`a list pinned to its end ${name}`, async ({ page }) => {
    const { mostRenders, mostBelow } = await growPinnedList(page, {
      driver: "scaledContainerDriver",
      ...options,
      counts: [...options.counts],
    })
    expect(mostRenders).toBeLessThan(20)
    expect(Math.abs(Number(mostBelow))).toBeLessThanOrEqual(1)
  })
}

test("a reader can scroll to the content below a chat on the page", async ({ page }) => {
  await page.goto("/")
  await page.setViewportSize({ width: 800, height: 600 })
  await mountPageProbe(page, { chat: 1000, start: 999 })
  const step = (action: "scroll on" | "bottom" | "new row" | "wait") =>
    page.evaluate(async (action) => {
      const holder = document.querySelector("#holder")!
      const probe = holder.querySelector("demo-virtual-page-jump-probe") as PageProbe
      let footer = document.querySelector("footer.below")
      if (!footer) {
        footer = Object.assign(document.createElement("footer"), { className: "below" })
        footer.setAttribute("style", "display:block;height:900px")
        document.body.replaceChildren(holder, footer)
      }
      if (action === "scroll on") scrollBy({ top: 120, behavior: "instant" })
      if (action === "bottom") scrollTo({ top: 1e6, behavior: "instant" })
      if (action === "new row") probe.chat = [...probe.chat, probe.chat.length]
      for (let i = 0; i < 4; i += 1) await new Promise(requestAnimationFrame)
      const { top, bottom } = footer.getBoundingClientRect()
      return { top: Math.round(top), toBottom: Math.round(bottom - innerHeight) }
    }, action)

  expect(await step("wait")).toMatchObject({ top: 600 })
  // The list renders again on the way, and would go back to its end.
  for (const top of [480, 360, 240]) expect(await step("scroll on")).toMatchObject({ top })
  await page.setViewportSize({ width: 800, height: 500 })
  expect(await step("wait")).toMatchObject({ top: 240 })

  expect(await step("bottom")).toMatchObject({ toBottom: 0 })
  for (const height of [400, 800, 600]) {
    await page.setViewportSize({ width: 800, height })
    expect(await step("wait"), `${height}px high`).toMatchObject({ toBottom: 0 })
  }
  expect(await step("new row")).toMatchObject({ toBottom: 0 })
})

test("a chat keeps following when it grows past the viewport", async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 600 })
  for (const [driver, onPage] of [
    ["containerDriver", false],
    ["containerDriver", true],
    ["scaledContainerDriver", false],
    ["scaledContainerDriver", true],
    ["windowDriver", true],
  ] as const) {
    for (const counts of [Array.from({ length: 30 }, (_, i) => i + 3), [1000, 1001]]) {
      const options = { driver, onPage, estimate: 72, rowHeight: 24, counts }
      const { mostBelow } = await growPinnedList(page, options)
      const name = `${driver}${onPage ? " on the page" : ""}, from ${counts[0]} rows`
      expect(mostBelow, name).toBe("0")
    }
  }
})

test.describe("on a display with a fractional scale", () => {
  test.use({ deviceScaleFactor: 1.25 })

  // Firefox rounds the height of spacers this large.
  test("a list with a million rows and margins jumps to the right row", async ({ page }) => {
    await page.goto("/")
    const offsets = await page.evaluate(async () => {
      const path = "/@id/@naos-ui/virtual"
      const { fixedLayout, scaledContainerDriver, syncSpacer } = (await import(
        /* @vite-ignore */ path
      )) as typeof import("@naos-ui/virtual")
      const list = document.createElement("ul")
      list.style.cssText = "height:400px;overflow:auto;margin:0;padding:0;list-style:none"
      document.body.append(list)

      const rows = (start: number, end: number) =>
        Array.from({ length: end - start }, (_, i) => {
          const row = document.createElement("li")
          row.style.cssText = "height:40px;margin-bottom:8px"
          row.id = `row-${start + i}`
          return row
        })
      const render = () => {
        driver.setLength(1_000_000)
        const nodes = driver
          .segments()
          .flatMap((segment) =>
            segment.kind === "spacer"
              ? [syncSpacer(list, undefined, segment.size)]
              : rows(segment.start, segment.end),
          )
        list.replaceChildren(...nodes)
      }
      const driver = scaledContainerDriver(list, {
        layout: fixedLayout(40),
        onRange: () => queueMicrotask(render),
        scroller: "self",
      })
      render()

      const result: number[] = []
      for (const index of [500_000, 123_457, 900_000]) {
        driver.scrollToIndex(index, { align: "start" })
        for (let frame = 0; frame < 4; frame += 1) await new Promise(requestAnimationFrame)
        const row = document.querySelector(`#row-${index}`)
        const top = list.getBoundingClientRect().top
        result.push(row ? Math.abs(row.getBoundingClientRect().top - top) : Number.NaN)
      }
      driver.destroy()
      list.remove()
      return result
    })
    // Browsers round positions this far down to a fraction of a pixel.
    expect(offsets.filter((offset) => !(offset < 1))).toEqual([])
  })
})
