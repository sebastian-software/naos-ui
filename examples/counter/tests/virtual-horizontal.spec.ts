import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"

import { expect, test, type Page } from "@playwright/test"
import { renderDeclarativeShadowDom } from "@naos-ui/compiler"

type Handle = { scrollToIndex(index: number, options?: object): void }
type Probe = HTMLElement & {
  count: number
  layout: string
  lists: Record<"rows" | "strip" | "tags", Handle>
  onLists: (lists: Probe["lists"]) => void
  start: number
  tags: readonly { id: number; width: number }[]
}

/** The rows a list shows: distances to its start and end edge, in reading direction. */
type Place = { end: number; row: number; start: number }

/** What the lists show in the frame callback, and right after that frame was painted. */
type Frame = Record<"callback" | "painted", Record<"strip" | "tags", Place[]>>

declare global {
  interface Window {
    /** Every rendered row of a list of the probe that is at least partly visible. */
    placesOf(list: Element): Place[]
  }
}

const TAG = "demo-virtual-horizontal-probe"
const COUNT = 1000

type ProbeOptions = {
  /** Whether the element gets its items before or after it is in the page. */
  connect?: "after" | "before"
  count?: number
  dir?: string
  html?: string
  layout?: string
  start?: number
}

test.beforeEach(({ page }) =>
  page.addInitScript(() => {
    window.placesOf = (list) => {
      const scroller = list.closest(".panel") ?? list
      const box = scroller.getBoundingClientRect()
      const rtl = getComputedStyle(scroller).direction === "rtl"
      return [...list.querySelectorAll<HTMLElement>("[data-row]")]
        .map((row) => {
          const rect = row.getBoundingClientRect()
          const [start, end] = [rect.left - box.left, box.right - rect.right]
          return {
            // Adding zero turns -0 into 0.
            end: Math.round(rtl ? start : end) + 0,
            row: Number(row.dataset.row),
            start: Math.round(rtl ? end : start) + 0,
          }
        })
        .filter(({ end, start }) => start < box.width && end < box.width)
    }
  }),
)

/** Adds a probe and returns its first frame, plus every item of the strip it ever created. */
async function mountProbe(
  page: Page,
  {
    connect = "before",
    count = COUNT,
    dir = "ltr",
    html = "",
    layout = "flex",
    start = -1,
  }: ProbeOptions = {},
): Promise<{ created: number[]; frame: Frame }> {
  await page.goto("/")
  return page.evaluate(
    async ({ connect, count, dir, html, layout, start, tag }) => {
      const holder = document.createElement("div")
      holder.dir = dir
      // Not in the page yet, so prerendered HTML isn't hydrated yet either.
      if (html) holder.setHTMLUnsafe(html)
      else holder.append(document.createElement(tag))
      const probe = holder.firstElementChild as Probe
      if (!html) {
        Object.assign(probe, {
          layout,
          start,
          onLists: (lists: Probe["lists"]) => (probe.lists = lists),
        })
      }
      const root = probe.shadowRoot!
      const created: number[] = []
      new MutationObserver((records) => {
        for (const { addedNodes, target } of records) {
          for (const node of addedNodes) {
            if (!(node instanceof HTMLElement)) continue
            // An item may be gone from the strip again by now.
            const items = (target as Element).matches?.("[data-list='strip']")
              ? [node]
              : node.querySelectorAll<HTMLElement>("[data-list='strip'] > *")
            for (const { dataset } of items) if (dataset.row) created.push(Number(dataset.row))
          }
        }
      }).observe(root, { childList: true, subtree: true })

      const setItems = () => {
        probe.count = count
        probe.tags = Array.from({ length: count }, (_, id) => ({
          id,
          width: 50 + ((id * 37) % 90),
        }))
      }
      if (connect === "after") setItems()
      document.body.prepend(holder)
      if (connect === "before") setItems()

      const read = () => ({
        strip: window.placesOf(root.querySelector("[data-list='strip']")!),
        tags: window.placesOf(root.querySelector("[data-list='tags']")!),
      })
      const frame = await new Promise<Frame>((resolve) => {
        requestAnimationFrame(() => {
          const callback = read()
          // The message arrives after the frame was laid out and painted.
          const { port1, port2 } = new MessageChannel()
          port1.onmessage = () => resolve({ callback, painted: read() })
          port2.postMessage(null)
        })
      })
      return { created, frame }
    },
    { connect, count, dir, html, layout, start, tag: TAG },
  )
}

/** Every rendered row of `list` that is at least partly visible. */
const places = (page: Page, list: string): Promise<Place[]> =>
  page.locator(`${TAG} [data-list='${list}']`).evaluate((element) => window.placesOf(element))

/** Expects a full viewport of consecutive rows without gaps between them. */
function expectFilled(visible: Place[], width = 600) {
  expect(visible[0]!.start).toBeLessThanOrEqual(1)
  expect(visible.at(-1)!.end).toBeLessThanOrEqual(1)
  for (const [index, place] of visible.entries()) {
    if (index === 0) continue
    const previous = visible[index - 1]!
    expect(place.row).toBe(previous.row + 1)
    expect(Math.abs(width - previous.end - place.start)).toBeLessThanOrEqual(1)
  }
}

/** Expects both lists at row 500 from the first frame on, and no earlier rows ever. */
function expectStartAt500({ created, frame }: Awaited<ReturnType<typeof mountProbe>>) {
  // The tags are measured between the callback and the paint, so only the
  // painted frame has them in place.
  for (const visible of [frame.callback.strip, frame.painted.strip, frame.painted.tags]) {
    expect(visible[0]).toMatchObject({ row: 500, start: 0 })
    expectFilled(visible)
  }
  expect(Math.min(...created)).toBeGreaterThan(480)
}

/** Waits until everything a frame callback did is done. */
const nextFrame = (page: Page) =>
  page.evaluate(() => new Promise((done) => requestAnimationFrame(() => setTimeout(done, 50))))

const jump = (page: Page, list: "rows" | "strip" | "tags", index: number, options: object) =>
  page
    .locator(TAG)
    .evaluate(
      (probe, { index, list, options }) =>
        (probe as Probe).lists[list].scrollToIndex(index, options),
      { index, list, options },
    )

test("the photo strip demo mounts a small window and jumps sideways", async ({ page }) => {
  await page.goto("/")
  const demo = page.locator("#virtual-list-case demo-virtual-strip")
  const strip = demo.locator("ul")
  const photos = strip.locator("li[data-photo]")
  await expect(photos.first()).toHaveAttribute("aria-setsize", "10000")
  expect(await photos.count()).toBeLessThan(40)

  /** How far a photo is from the middle, the start and the end of the strip. */
  const place = (photo: number) =>
    strip.evaluate((element, photo) => {
      const rect = element.querySelector(`[data-photo="${photo}"]`)?.getBoundingClientRect()
      const box = element.getBoundingClientRect()
      if (!rect) return null
      const [start, end] = [rect.left - box.left, box.right - rect.right]
      return {
        end: Math.abs(Math.round(end)),
        middle: Math.abs(Math.round((start - end) / 2)),
        start: Math.abs(Math.round(start)),
      }
    }, photo)
  await demo.locator("[data-jump='end']").click()
  await expect.poll(() => place(9_999)).toMatchObject({ end: 0 })
  await expect(demo.locator("[data-range]")).toHaveText(/–10000$/)
  await demo.locator("[data-jump='middle']").click()
  // Snapping moves the strip to the nearest photo.
  await expect.poll(async () => (await place(5_000))?.middle ?? Infinity).toBeLessThanOrEqual(80)
  await demo.locator("[data-jump='start']").click()
  await expect.poll(() => place(0)).toMatchObject({ start: 0 })
  expect(await photos.count()).toBeLessThan(40)

  // The strip follows its buttons in the tab order, and the arrow keys scroll it.
  await demo.locator("[data-jump='end']").focus()
  await page.keyboard.press("Tab")
  await expect(strip).toBeFocused()
  // WebKit doesn't scroll for a key that is released at once, in any list.
  await page.keyboard.press("ArrowRight", { delay: 200 })
  await expect.poll(() => strip.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0)
})

for (const dir of ["ltr", "rtl"]) {
  for (const layout of ["flex", "inline-block", "grid"]) {
    test(`a horizontal list renders and scrolls its window (${layout}, ${dir})`, async ({
      page,
    }) => {
      const { frame } = await mountProbe(page, { dir, layout })
      for (const { strip } of [frame.callback, frame.painted]) {
        expect(strip.map(({ row }) => row)).toEqual([0, 1, 2, 3, 4])
        expect(strip[0]!.start).toBe(0)
        expectFilled(strip)
      }

      const list = page.locator(`${TAG} [data-list='strip']`)
      const items = list.locator("li[data-row]")
      expect(await items.count()).toBeLessThan(20)
      await expect(items.first()).toHaveAttribute("aria-setsize", String(COUNT))
      const reach = await list.evaluate((element) => element.scrollWidth)
      expect(reach).toBe(COUNT * 120)

      await list.evaluate(
        (element, sign) => element.scrollTo({ left: sign * 60_060 }),
        dir === "rtl" ? -1 : 1,
      )
      await expect(items.first()).not.toHaveAttribute("aria-posinset", "1")
      const scrolled = await places(page, "strip")
      expect(scrolled[0]).toMatchObject({ row: 500, start: -60 })
      expectFilled(scrolled)
      // The spacers keep the list exactly as long as it was.
      expect(await list.evaluate((element) => element.scrollWidth)).toBe(reach)
      await expect(page.locator(`${TAG} output`)).toHaveText(/^49\d-50\d of 1000$/)
    })
  }

  test(`a horizontal list jumps along the inline axis (${dir})`, async ({ page }) => {
    await mountProbe(page, { dir })
    for (const list of ["strip", "tags"] as const) {
      await jump(page, list, 500, { align: "start" })
      await expect
        .poll(async () => (await places(page, list))[0])
        .toMatchObject({ row: 500, start: 0 })
      expectFilled(await places(page, list))

      await jump(page, list, 700, { align: "center" })
      const centered = async () => (await places(page, list)).find(({ row }) => row === 700)
      await expect
        .poll(async () => {
          const place = await centered()
          return place ? Math.abs(place.start - place.end) : Infinity
        })
        .toBeLessThanOrEqual(2)

      await jump(page, list, COUNT - 1, { align: "end" })
      await expect
        .poll(async () => (await places(page, list)).at(-1))
        .toMatchObject({ end: 0, row: COUNT - 1 })
      expectFilled(await places(page, list))
    }
  })

  // Connected before its items are set, the strip is empty and has no height.
  // That doesn't make it a hidden one.
  for (const connect of ["before", "after"] as const) {
    test(`a horizontal list starts at a row in its first frame (${dir}, connected ${connect} its items are set)`, async ({
      page,
    }) => {
      expectStartAt500(await mountProbe(page, { connect, dir, start: 500 }))
    })
  }
}

for (const dir of ["ltr", "rtl"]) {
  test(`a horizontal list with \`anchor: "end"\` stays at its end (${dir})`, async ({ page }) => {
    await mountProbe(page, { dir })
    const feed = page.locator(`${TAG} [data-list='feed']`)
    const last = async () => (await places(page, "feed")).at(-1)
    await expect.poll(last).toEqual({ end: 0, row: COUNT - 1, start: 480 })

    const setCount = (count: number) =>
      page.locator(TAG).evaluate((probe: Probe, count) => {
        probe.count = count
      }, count)
    await setCount(COUNT + 5)
    await expect.poll(last).toEqual({ end: 0, row: COUNT + 4, start: 480 })

    // Once the reader left the end, new items don't move them.
    await feed.evaluate((list) => {
      list.scrollLeft = 0
    })
    await expect.poll(last).toEqual({ end: 0, row: 4, start: 480 })
    await setCount(COUNT + 10)
    await expect(feed.locator("[data-row]").first()).toHaveAttribute(
      "aria-setsize",
      String(COUNT + 10),
    )
    expect(await last()).toEqual({ end: 0, row: 4, start: 480 })
  })
}

test("a horizontal list starts at a row in its first frame after hydration", async ({ page }) => {
  const filename = fileURLToPath(new URL("../src/virtual-horizontal-probe.wc.tsx", import.meta.url))
  const { html } = renderDeclarativeShadowDom({ filename, source: readFileSync(filename, "utf8") })
  expect(html).toContain('aria-orientation="horizontal"')
  expectStartAt500(await mountProbe(page, { html: html.replace(`<${TAG}`, '$& start="500"') }))
})

test("a vertical list works next to horizontal ones", async ({ page }) => {
  await mountProbe(page)
  const rows = page.locator(`${TAG} [data-list='rows']`)
  await jump(page, "rows", 500, { align: "start" })
  await expect.poll(() => rows.evaluate((element) => element.scrollTop)).toBe(20_000)
  await expect(rows.locator("[data-row='500']")).toBeVisible()
  // The horizontal ones didn't move.
  expect((await places(page, "strip"))[0]).toMatchObject({ row: 0, start: 0 })
})

test("a horizontal list with scroll snapping reaches every item", async ({ page }) => {
  await mountProbe(page, { layout: "snap" })
  const list = page.locator(`${TAG} [data-list='strip']`)
  // `li { scroll-snap-align: start }` applies to the spacers as well. If they
  // were snap positions, Chromium would follow them away from the items.
  for (const [left, row] of [
    [3010, 25],
    [60_010, 500],
  ] as const) {
    await list.evaluate((element, left) => element.scrollTo({ left }), left)
    await expect.poll(async () => (await places(page, "strip"))[0]).toMatchObject({ row, start: 0 })
    expectFilled(await places(page, "strip"))
  }
})

test("a focused item stays rendered after it scrolled away sideways", async ({ page }) => {
  await mountProbe(page)
  const list = page.locator(`${TAG} [data-list='strip']`)
  const item = list.locator("[data-row='2']")
  await item.focus()
  await jump(page, "strip", 800, { align: "start" })
  await expect
    .poll(async () => (await places(page, "strip"))[0])
    .toMatchObject({ row: 800, start: 0 })
  await expect(item).toBeFocused()
  expect(await list.evaluate((element) => element.scrollWidth)).toBe(COUNT * 120)
  await item.evaluate((element) => element.blur())
  await expect(item).not.toBeAttached()
})

test("a waiting jump is dropped when the reader scrolls sideways first", async ({ page }) => {
  await mountProbe(page, { count: 0 })
  const panel = page.locator(`${TAG} .panel`)
  // Something to scroll while the list has no items.
  await panel.locator("header").evaluate((element) => (element.style.inlineSize = "2000px"))
  await jump(page, "tags", 500, { align: "start" })
  await nextFrame(page)
  await panel.evaluate((element) => (element.scrollLeft = 300))
  await page.locator(TAG).evaluate((probe) => {
    ;(probe as Probe).tags = Array.from({ length: 1000 }, (_, id) => ({ id, width: 80 }))
  })
  await expect(panel.locator("[data-row='0']")).toBeAttached()
  await expect(panel.locator("[data-row='500']")).not.toBeAttached()
  expect(await panel.evaluate((element) => element.scrollLeft)).toBe(300)
})

for (const { layout, warning } of [
  { layout: "block", warning: "aren't side by side in one line" },
  { layout: "shrink", warning: "its rows are only" },
  { layout: "clip", warning: "can't scroll sideways" },
  { layout: "snap-mandatory", warning: "stops at the last rendered row" },
  { layout: "snap", warning: "" },
  { layout: "flex", warning: "" },
]) {
  test(`development builds ${warning ? "warn about" : "accept"} the CSS of a horizontal list (${layout})`, async ({
    page,
  }) => {
    const warnings: string[] = []
    page.on("console", (message) => {
      if (message.text().includes("horizontal virtual list")) warnings.push(message.text())
    })
    await mountProbe(page, { layout })
    await jump(page, "strip", 100, { align: "start" })
    await nextFrame(page)
    expect(warnings).toHaveLength(warning ? 1 : 0)
    if (warning) expect(warnings[0]).toContain(warning)
  })
}
