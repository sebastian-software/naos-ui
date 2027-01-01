import { expect, test, type JSHandle, type Page } from "@playwright/test"

import type { ListKind, mountDriverList } from "../fixtures/virtual-place/driver-list.ts"

/**
 * Lists whose spacing comes from CSS, with everything that moves rows: new rows
 * above the reader, a new viewport size, and a theme or media query that changes
 * the spacing itself.
 */

type Options = NonNullable<Parameters<typeof mountDriverList>[1]>
type DriverList = ReturnType<typeof mountDriverList>

const BASE = `
  html { --space: 8px }
  html.wide { --space: 18px }
  @media (max-width: 500px) { html { --space: 18px } }
  [data-box] { height: 50vh !important }
  .row { box-sizing: border-box }
  td { padding: 0 }
`
const SPACING: Record<string, Options> = {
  gap: {
    css: `${BASE} .list { display: flex; flex-direction: column; gap: var(--space) } .row { flex: none }`,
  },
  margin: { css: `${BASE} .row { margin-block: 3px var(--space) }` },
  "border-spacing": {
    css: `${BASE} table { border-collapse: separate; border-spacing: 0 var(--space) }`,
    rowsIn: "table",
  },
}
/** Every spacing with fixed and measured rows, and some of them next to a header. */
const CASES = Object.entries(SPACING).flatMap(([spacing, options]) =>
  [false, true].map((measured) => {
    const rowsIn = options.rowsIn ?? (measured === (spacing === "gap") ? "wrapper" : undefined)
    const name = [spacing, measured && "measured", rowsIn].filter(Boolean).join(" ")
    return { name, options: { ...options, measured, rowsIn } }
  }),
)
const MEASURED = CASES.filter(({ options }) => options.measured)
const KINDS = ["container", "window", "scaled"] as const

/** Runs `check` for every case, and expects each number it returns to be within a pixel of 0. */
async function checkCases(
  page: Page,
  kind: ListKind,
  cases: typeof CASES,
  { count = 1000, ...extra }: Options & { count?: number },
  check: (list: JSHandle<DriverList>) => Promise<Record<string, number>>,
): Promise<void> {
  await page.goto("/virtual-place.html")
  await page.setViewportSize({ width: 800, height: 600 })
  const wrong: string[] = []
  for (const { name, options } of cases) {
    const maxScrollSize = kind === "scaled" ? 20_000 : undefined
    const list = await page.evaluateHandle(
      async ({ kind, options, count }) => {
        const path = "/fixtures/virtual-place/driver-list.ts"
        const fixture = (await import(path)) as { mountDriverList: typeof mountDriverList }
        document.documentElement.className = ""
        scrollTo(0, 0)
        const list = fixture.mountDriverList(kind, options)
        list.set(Array.from({ length: count }, (_, id) => ({ id })))
        return list
      },
      { kind, options: { ...options, ...extra, maxScrollSize }, count },
    )
    const off = await check(list)
    for (const [step, px] of Object.entries(off)) {
      if (!(Math.abs(px) <= 1.01)) wrong.push(`${name}, ${step}: ${px}px`)
    }
    await list.evaluate((list) => list.driver.destroy())
    await list.dispose()
  }
  expect(wrong).toEqual([])
}

/** Moves the reader into row 500 and returns the row. */
async function readRow500(list: JSHandle<DriverList>): Promise<{ id: number; top: number }> {
  return list.evaluate(async (list) => {
    await list.settle()
    list.driver.scrollToIndex(500, { align: "start" })
    await list.settle()
    const scrolled = new Promise((resolve) =>
      list.events.addEventListener("scroll", resolve, { once: true }),
    )
    list.box.scrollTo({ top: list.box.scrollTop + 13, behavior: "instant" })
    await scrolled
    await list.settle()
    const { id } = list.items()[list.firstIndex()]!
    return { id, top: list.rowTop(id) }
  })
}

/** How far a row moved on screen since `readRow500()`. */
const moved = (list: JSHandle<DriverList>, row: { id: number; top: number }): Promise<number> =>
  list.evaluate(async (list, { id, top }) => {
    await list.settle()
    return list.rowTop(id) - top
  }, row)

for (const kind of KINDS) {
  test(`rows with spacing stay in place when rows change above them (${kind})`, async ({
    page,
  }) => {
    await checkCases(page, kind, CASES, {}, async (list) => {
      const row = await readRow500(list)
      return list.evaluate(async (list, { id, top }) => {
        const frame = () => new Promise((resolve) => requestAnimationFrame(resolve))
        const off: Record<string, number> = {}
        const rows = (from: number, to: number) =>
          Array.from({ length: to - from }, (_, i) => ({ id: from + i }))

        list.set([...rows(-20, 0), ...list.items()])
        await list.settle()
        off["20 rows added"] = list.rowTop(id) - top
        list.set(list.items().slice(35))
        await list.settle()
        off["35 rows removed"] = list.rowTop(id) - top
        for (let added = 1; added <= 40; added += 1) {
          list.set([{ id: -100 - added }, ...list.items()])
          await frame()
        }
        await list.settle()
        off["40 times one row added"] = list.rowTop(id) - top
        list.driver.scrollToIndex(300, { align: "start" })
        await list.settle()
        off["jump"] = list.rowTop(list.items()[300]!.id)
        return off
      }, row)
    })
  })

  test(`a single long row stays in place when the first rows appear above it (${kind})`, async ({
    page,
  }) => {
    // Its spacing shows only now, while the list is about to scroll for the new rows.
    await checkCases(page, kind, CASES, { count: 1, size: 1000 }, async (list) =>
      list.evaluate(async (list) => {
        await list.settle()
        const scrolled = new Promise((resolve) =>
          list.events.addEventListener("scroll", resolve, { once: true }),
        )
        list.box.scrollTo({ top: 300, behavior: "instant" })
        await scrolled
        await list.settle()
        const top = list.rowTop(0)
        list.set([-5, -4, -3, -2, -1, 0].map((id) => ({ id })))
        await list.settle()
        return { "5 rows added": list.rowTop(0) - top }
      }),
    )
  })

  test(`rows with spacing stay in place when the spacing changes (${kind})`, async ({ page }) => {
    await checkCases(page, kind, CASES, {}, async (list) => {
      let row = await readRow500(list)
      const off: Record<string, number> = await list.evaluate(async (list, { id, top }) => {
        document.documentElement.className = "wide"
        list.set([{ id: -2 }, { id: -1 }, ...list.items()])
        await list.settle()
        const theme = list.rowTop(id) - top
        document.documentElement.className = ""
        list.set(list.items().slice(2))
        await list.settle()
        return { "with a theme and new rows": theme, "back again": list.rowTop(id) - top }
      }, row)

      if (kind !== "window") {
        row = await readRow500(list)
        const hidden = await list.evaluate(async (list, { id, top }) => {
          list.box.style.display = "none"
          await list.settle()
          document.documentElement.className = "wide"
          await list.settle()
          list.box.style.display = ""
          await list.settle()
          const px = list.rowTop(id) - top
          document.documentElement.className = ""
          return px
        }, row)
        // Shown again, a scroller is at a whole pixel, which is 3px of the scaled list.
        off["with a theme while the list is hidden"] =
          kind === "scaled" && Math.abs(hidden) < 3 ? 0 : hidden
      }

      // A media query, first on its own and then with new rows.
      const scrollTop = (list: DriverList) =>
        list.settle().then(() => Math.round(list.box.scrollTop))
      await list.evaluate((list) => list.box.scrollTo({ top: 0, behavior: "instant" }))
      await list.evaluate(scrollTop)
      await page.setViewportSize({ width: 480, height: 600 })
      const atTop = await list.evaluate(scrollTop)
      await page.setViewportSize({ width: 800, height: 600 })
      row = await readRow500(list)
      await page.setViewportSize({ width: 480, height: 600 })
      const query = await moved(list, row)
      // The new spacing can be there when the scroll ends, but isn't painted yet.
      await page.setViewportSize({ width: 800, height: 600 })
      row = await readRow500(list)
      await list.evaluate((list) => list.box.scrollBy({ top: -5, behavior: "instant" }))
      await page.setViewportSize({ width: 480, height: 600 })
      const scrolled = (await moved(list, row)) - 5
      await page.setViewportSize({ width: 800, height: 600 })
      row = await readRow500(list)
      await list.evaluate((list) => {
        matchMedia("(max-width: 500px)").addEventListener(
          "change",
          () => list.set([{ id: -2 }, { id: -1 }, ...list.items()]),
          { once: true },
        )
      })
      await page.setViewportSize({ width: 480, height: 600 })
      const both = await moved(list, row)
      const jump = await list.evaluate(async (list) => {
        list.driver.scrollToIndex(300, { align: "start" })
        await list.settle()
        return list.rowTop(list.items()[300]!.id)
      })
      await page.setViewportSize({ width: 800, height: 600 })
      return {
        ...off,
        "with a media query at the very top": atTop,
        "with a media query": query,
        "with a media query right after a scroll": scrolled,
        "with a media query and new rows": both,
        "jump after it": jump,
      }
    })
  })

  // Measured rows send another scroll event after a resize; fixed ones don't.
  for (const spacing of [CASES[0]!, ...MEASURED]) {
    test(`a chat stays at its end when the viewport changes (${kind}, ${spacing.name})`, async ({
      page,
    }) => {
      await checkCases(page, kind, [spacing], { anchor: "end", footer: 0 }, async (list) => {
        const off: Record<string, number> = {}
        // Space below the last row counts as its end, too.
        const toEnd = (added = 0) =>
          list.evaluate(async (list, added) => {
            const last = list.items().at(-1)!.id
            const rows = Array.from({ length: added }, (_, i) => ({ id: last + 1 + i }))
            if (added) list.set([...list.items(), ...rows])
            await list.settle()
            const px = list.lastRowToEnd()
            return px < 0 ? Math.min(0, px + 18) : px
          }, added)
        const resize = (height: number, width = 800) => page.setViewportSize({ width, height })

        off["at first"] = await toEnd()
        for (const height of [400, 700]) {
          await resize(height)
          off[`${height}px high`] = await toEnd()
          off[`${height}px high and new rows`] = await toEnd(20)
        }
        await readRow500(list)
        await list.evaluate((list) =>
          list.driver.scrollToIndex(list.items().length - 1, { align: "end" }),
        )
        off["jump to the last row"] = await toEnd()
        off["jump to the last row and new rows"] = await toEnd(20)
        // The first unread message.
        off["jump to the first of 100 new rows"] = await list.evaluate(async (list) => {
          const first = list.items().at(-1)!.id + 1
          const rows = Array.from({ length: 101 }, (_, i) => ({ id: first + i }))
          list.set([...list.items(), ...rows.slice(0, 100)])
          list.driver.scrollToIndex(list.items().length - 100, { align: "start" })
          await list.settle()
          list.set([...list.items(), rows[100]!])
          await list.settle()
          return list.rowTop(first)
        })
        const row = await readRow500(list)
        await resize(400)
        off["row 500 in a smaller viewport"] = await moved(list, row)

        for (const [height, width] of [[700], [400], [700, 480]] as const) {
          const name = `smooth jump while it gets ${height}px high${width ? " and the spacing changes" : ""}`
          await list.evaluate(async (list) => {
            list.driver.scrollToIndex(900, { align: "start" })
            await list.settle()
            const last = list.items().length - 1
            const from = list.box.scrollTop
            list.driver.scrollToIndex(last, { align: "end", behavior: "smooth" })
            while (Math.abs(list.box.scrollTop - from) < 2) {
              await new Promise((resolve) => requestAnimationFrame(resolve))
            }
          })
          await resize(height, width)
          await list.evaluate((list) => list.settle(15))
          off[name] = await toEnd()
          off[`${name}, and new rows`] = await toEnd(20)
        }
        await page.setViewportSize({ width: 800, height: 600 })
        return off
      })
    })
  }

  test(`a busy page doesn't stop a smooth jump to the end of measured rows (${kind})`, async ({
    page,
  }) => {
    await checkCases(page, kind, MEASURED, { anchor: "end" }, async (list) =>
      list.evaluate(async (list) => {
        await list.settle()
        list.driver.scrollToIndex(700, { align: "start" })
        await list.settle()
        list.driver.scrollToIndex(999, { align: "end", behavior: "smooth" })
        for (let i = 0; i < 2; i += 1) {
          await new Promise((resolve) => setTimeout(resolve, 60))
          for (const from = Date.now(); Date.now() - from < 200;);
        }
        await list.settle(15)
        const px = list.lastRowToEnd()
        return { end: px < 0 ? Math.min(0, px + 18) : px }
      }),
    )
  })
}

// A page can't scroll to rows it doesn't have yet.
for (const kind of ["container", "scaled"] as const) {
  test(`a jump before the first render finds its row (${kind})`, async ({ page }) => {
    await checkCases(page, kind, CASES, { count: 0 }, async (list) =>
      list.evaluate(async (list) => {
        await list.settle()
        const rows = Array.from({ length: 1000 }, (_, id) => ({ id }))
        list.set(rows, () => list.driver.scrollToIndex(500, { align: "start" }))
        await list.settle()
        return { "row 500": list.rowTop(500) }
      }),
    )
  })
}
