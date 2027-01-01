import { expect, test, type JSHandle, type Page } from "@playwright/test"

import type { ListKind, mountDriverList } from "../fixtures/virtual-place/driver-list.ts"

/**
 * CSS `zoom` on a scroll container, the `<body>` or the root element. Client
 * rects and page positions contain it, other sizes and positions don't. All
 * distances here are in pixels of the list.
 */

type Place = "box" | "body" | "html"
type Options = NonNullable<Parameters<typeof mountDriverList>[1]> & {
  kind: ListKind
  /** Where the zoom is. */
  place?: Place
  zoom?: number
}
type DriverList = ReturnType<typeof mountDriverList>
type Jump = [index: number, align: "start" | "center" | "end" | "nearest"]

const SELECTORS = { box: "[data-box]", body: "body", html: "html" }
const LISTS = {
  "in a scroll box": { kind: "container" },
  "that is its own scroll box": { kind: "container", self: true },
  "on the page": { kind: "container", onPage: true },
  "in the window": { kind: "window" },
  "that is scaled": { kind: "scaled", maxScrollSize: 20_000 },
  "from left to right": { kind: "scaled", columns: "ltr" },
  "from right to left": { kind: "scaled", columns: "rtl" },
} satisfies Record<string, Options>
const JUMPS: Jump[] = [
  [500, "start"],
  [700, "center"],
  [300, "end"],
  [640, "nearest"],
  [999, "end"],
  [0, "start"],
]

const isOnPage = ({ kind, onPage }: Options): boolean => onPage || kind === "window"
/**
 * How many pixels off still counts as right. WebKit rounds positions down to
 * pixels of the page, and again to those of the scroll box when it reports them.
 * The rows of a scaled list get their place from there, before and after a step.
 */
const tolerance = (browser: string, { kind, zoom = 1 }: Options): number =>
  browser !== "webkit" || Number.isInteger(zoom) ? 1.2 : kind === "scaled" ? 4.5 : 2.3

/** Every zoom, each on another element. */
const zooms = (options: Options): [zoom: number, place: Place][] => [
  [0.9, "body"],
  [1.25, isOnPage(options) ? "body" : "box"],
  [2, "html"],
]

test.beforeEach(({ page }) => page.goto("/virtual-place.html"))

function driverList(
  page: Page,
  { kind, zoom = 1, place = "body", css = "", ...options }: Options,
): Promise<JSHandle<DriverList>> {
  const all = { ...options, css: `body { margin: 0 } ${SELECTORS[place]} { zoom: ${zoom} } ${css}` }
  return page.evaluateHandle(
    async ({ kind, all }) => {
      const path = "/fixtures/virtual-place/driver-list.ts"
      const fixture = (await import(path)) as { mountDriverList: typeof mountDriverList }
      document.body.style.zoom = document.documentElement.style.zoom = ""
      const list = fixture.mountDriverList(kind, all)
      list.set(Array.from({ length: 1000 }, (_, id) => ({ id })))
      await list.settle()
      return list
    },
    { kind, all },
  )
}

/** Scrolls to some places and returns what is wrong with the rows that the reader sees there. */
const scrollAround = (
  list: JSHandle<DriverList>,
  parts: number[],
  pageZoom: number,
  slack: number,
): Promise<string[]> =>
  list.evaluate(
    async (list, { parts, pageZoom, slack }) => {
      const { box } = list
      const horizontal = box.scrollWidth > box.clientWidth + 1
      const sign = getComputedStyle(box).direction === "rtl" ? -1 : 1
      const scroll = (px: number) =>
        box.scrollBy({ [horizontal ? "left" : "top"]: px * sign, behavior: "instant" })
      const wrong: string[] = []
      for (const part of parts) {
        const from = Math.abs(horizontal ? box.scrollLeft : box.scrollTop)
        scroll(part * (horizontal ? box.scrollWidth : box.scrollHeight) - from)
        await list.settle()
        const rows = list
          .items()
          .map(({ id }) => ({ id, gaps: list.gaps(id) }))
          .filter(({ gaps: [start, end] }) => start > -100 && end > -100)
          .sort((a, b) => a.gaps[0] - b.gaps[0])
        const [start, end] = [rows[0]?.gaps[0], rows.at(-1)?.gaps[1]]
        if (!(start! < 20 && end! < 20)) {
          wrong.push(`at ${part}: no rows for ${start}px and ${end}px`)
          continue
        }
        // The rows move as far as the reader scrolls, also when new ones show up.
        const { id } = rows[1]!
        for (let i = 0; i < 2; i += 1) {
          const before = list.gaps(id)[0]
          scroll(20)
          await list.settle(2)
          const off = before - list.gaps(id)[0] - 20 / pageZoom
          if (!(Math.abs(off) <= slack)) wrong.push(`at ${part}: the rows jump by ${off}px`)
        }
      }
      return wrong
    },
    { parts, pageZoom, slack },
  )

/** Jumps to rows and returns how far the browser's own `scrollIntoView()` still goes from there. */
const jumpAround = (
  list: JSHandle<DriverList>,
  jumps: Jump[],
  slack: number,
  behavior: "instant" | "smooth" = "instant",
): Promise<string[]> =>
  list.evaluate(
    async (list, { jumps, slack, behavior }) => {
      const wrong: string[] = []
      for (const [index, align] of jumps) {
        list.driver.scrollToIndex(index, { align, behavior })
        if (behavior === "smooth") await new Promise((resolve) => setTimeout(resolve, 60))
        await list.settle(behavior === "smooth" ? 12 : 4)
        const [start, end] = list.gaps(index)
        document
          .querySelector(`[data-id="${index}"]`)
          ?.scrollIntoView({ block: align, inline: align, behavior: "instant" })
        const off = list.gaps(index)[0] - start
        if (!(Math.abs(off) <= slack && start > -slack && end > -slack)) {
          wrong.push(`${align} ${index}: ${off}px, ${start}px and ${end}px from the edges`)
        }
        await list.settle()
      }
      return wrong
    },
    { jumps, slack, behavior },
  )

/** Adds and removes rows before the reader, and returns how far that moved their row. */
const changeRows = (list: JSHandle<DriverList>, slack: number): Promise<string[]> =>
  list.evaluate(async (list, slack) => {
    const wrong: string[] = []
    list.driver.scrollToIndex(500, { align: "start", behavior: "instant" })
    await list.settle()
    const { id } = list.items()[list.firstIndex() + 1]!
    const [before] = list.gaps(id)
    for (const [from, to] of [
      [-20, 1000],
      [15, 1000],
      [5, 1030],
    ] as const) {
      list.set(Array.from({ length: to - from }, (_, i) => ({ id: from + i })))
      await list.settle()
      const moved = list.gaps(id)[0] - before
      if (!(Math.abs(moved) <= slack)) wrong.push(`rows ${from} to ${to}: ${moved}px`)
    }
    return wrong
  }, slack)

const onlyWrong = (results: Record<string, string[]>) =>
  Object.fromEntries(Object.entries(results).filter(([, { length }]) => length))

for (const [name, options] of Object.entries(LISTS) as [string, Options][]) {
  const onPage = isOnPage(options)

  for (const [zoom, place] of zooms(options)) {
    test(`a list ${name} works with zoom ${zoom} on the ${place}`, async ({
      page,
      browserName,
    }) => {
      const css = `
        .row { margin: 6px }
        ${onPage ? "html" : "[data-box]"} { ${onPage && place === "body" ? "" : "scroll-padding: 24px 24px 12px 12px"} }`
      const slack = tolerance(browserName, { ...options, zoom })
      const wrong: Record<string, string[]> = {}
      for (const measured of [false, true]) {
        const list = await driverList(page, { ...options, zoom, place, measured, css })
        const kind = measured ? "measured" : "fixed"
        wrong[`${kind}, scroll`] = await scrollAround(
          list,
          [0.1, 0.93, 0.45],
          onPage ? zoom : 1,
          slack,
        )
        wrong[`${kind}, jump`] = await jumpAround(list, JUMPS, slack)
        // These take long, and all other jumps do what these do.
        const smooth = measured ? JUMPS.slice(1, 3) : []
        wrong[`${kind}, smooth jump`] = await jumpAround(list, smooth, slack, "smooth")
        wrong[`${kind}, rows change`] = await changeRows(list, slack)
      }
      expect(onlyWrong(wrong)).toEqual({})
    })
  }

  test(`a chat ${name} stays at its end with zoom`, async ({ page, browserName }) => {
    const wrong: Record<string, string[]> = {}
    for (const [zoom, place] of zooms(options)) {
      for (const measured of [false, true]) {
        const all = { ...options, zoom, place, measured, anchor: "end" } as const
        const list = await driverList(page, all)
        wrong[`${zoom}, ${measured ? "measured" : "fixed"}`] = await list.evaluate(
          async (list, slack) => {
            const wrong: string[] = []
            const check = (step: string, off: number) => {
              if (!(Math.abs(off) <= slack)) wrong.push(`${step}: ${off}px`)
            }
            const last = () => list.gaps(list.items().at(-1)!.id)[1]
            const append = async (added: number) => {
              const from = list.items().length
              list.set([
                ...list.items(),
                ...Array.from({ length: added }, (_, i) => ({ id: from + i })),
              ])
              await list.settle()
            }
            check("at first", last())
            for (let i = 0; i < 3; i += 1) await append(i * 3 + 1)
            check("with new rows", last())
            // A reader further up stays there.
            list.driver.scrollToIndex(980, { align: "start", behavior: "instant" })
            await list.settle()
            const [before] = list.gaps(980)
            await append(3)
            check("further up", list.gaps(980)[0] - before)
            list.driver.scrollToIndex(list.items().length - 1, {
              align: "end",
              behavior: "instant",
            })
            await list.settle()
            await append(2)
            check("back at the end", last())
            return wrong
          },
          tolerance(browserName, all),
        )
      }
    }
    expect(onlyWrong(wrong)).toEqual({})
  })

  test(`a list ${name} shows its rows after its zoom changed`, async ({ page, browserName }) => {
    const slack = tolerance(browserName, { ...options, zoom: 1.25 })
    const wrong: Record<string, string[]> = {}
    for (const place of onPage ? (["body", "html"] as const) : (["box", "body"] as const)) {
      const list = await driverList(page, options)
      await list.evaluate(async (list, selector) => {
        list.driver.scrollToIndex(500, { align: "start", behavior: "instant" })
        await list.settle()
        document.querySelector<HTMLElement>(selector)!.style.setProperty("zoom", "1.25")
        await list.settle()
      }, SELECTORS[place])
      wrong[`${place}, scroll`] = await scrollAround(list, [0.47, 0.1], onPage ? 1.25 : 1, slack)
      wrong[`${place}, jump`] = await jumpAround(list, JUMPS.slice(0, 2), slack)
    }
    expect(onlyWrong(wrong)).toEqual({})
  })
}

test("rounded positions don't add up in a scaled list with zoom", async ({ page }) => {
  const moved: Record<string, number> = {}
  for (const measured of [false, true]) {
    for (const row of [300, 517, 744]) {
      const list = await driverList(page, { ...LISTS["that is scaled"], zoom: 0.9, measured })
      moved[`${measured ? "measured" : "fixed"}, ${row}`] = await list.evaluate(
        async (list, row) => {
          list.driver.scrollToIndex(row, { align: "start", behavior: "instant" })
          await list.settle()
          const [before] = list.gaps(row)
          // Rows come and go above the reader.
          for (let i = 1; i <= 24; i += 1) {
            const from = i % 2 ? -20 : 0
            list.set(Array.from({ length: 1000 - from }, (_, at) => ({ id: from + at })))
            await list.settle(2)
          }
          return Math.abs(list.gaps(row)[0] - before)
        },
        row,
      )
    }
  }
  expect(Math.max(...Object.values(moved)), JSON.stringify(moved)).toBeLessThan(3)
})

for (const options of [LISTS["in a scroll box"], LISTS["that is scaled"]] as Options[]) {
  test(`a ${options.kind} list works where client rects don't contain the zoom`, async ({
    page,
    browserName,
  }) => {
    // As in Safari before 26.4, and in apps built for an older iOS.
    await page.evaluate(() => {
      const rectOf = Element.prototype.getBoundingClientRect
      const zoomOf = (at: Element | null): number =>
        at ? Number(getComputedStyle(at).zoom) * zoomOf(at.parentElement) : 1
      Element.prototype.getBoundingClientRect = function (this: Element) {
        const zoom = zoomOf(this)
        const { x, y, width, height } = rectOf.call(this)
        return new DOMRect(x / zoom, y / zoom, width / zoom, height / zoom)
      }
    })
    const wrong: Record<string, string[]> = {}
    for (const [zoom, place] of zooms(options)) {
      const slack = tolerance(browserName, { ...options, zoom })
      const css = ".row { margin: 6px }"
      const list = await driverList(page, { ...options, zoom, place, measured: true, css })
      wrong[`${zoom}, scroll`] = await scrollAround(list, [0.1, 0.93, 0.45], 1, slack)
      wrong[`${zoom}, jump`] = await jumpAround(list, JUMPS, slack)
    }
    expect(onlyWrong(wrong)).toEqual({})
  })
}

for (const kind of ["container", "window"] as const) {
  test(`a jump on a page with zoom keeps its row clear of a sticky header (${kind})`, async ({
    page,
  }) => {
    for (const zoom of [0.9, 1.25, 2]) {
      const css = "html { scroll-padding-top: 48px }"
      const list = await driverList(page, { kind, onPage: true, zoom, place: "body", css })
      const gap = await list.evaluate(async (list) => {
        const header = document.createElement("header")
        header.style.cssText = "position:sticky;top:0;height:48px;margin-bottom:-48px"
        document.body.prepend(header)
        list.driver.scrollToIndex(500, { align: "start", behavior: "instant" })
        await list.settle()
        const row = document.querySelector('[data-id="500"]')!.getBoundingClientRect()
        return row.top - header.getBoundingClientRect().bottom
      })
      expect(Math.abs(gap), `zoom ${zoom}`).toBeLessThanOrEqual(1.2)
    }
  })
}
