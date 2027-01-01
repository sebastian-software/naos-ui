import { expect, test, type JSHandle, type Page } from "@playwright/test"

import type { ListKind, mountDriverList } from "../fixtures/virtual-place/driver-list.ts"

/** Smooth jumps end at the row they were sent to, whatever happens on the way. */

type Options = NonNullable<Parameters<typeof mountDriverList>[1]> & {
  kind: ListKind
  count?: number
}
type DriverList = ReturnType<typeof mountDriverList>
type Align = "start" | "center" | "end" | "nearest"

const LISTS = {
  "top to bottom": { kind: "scaled", maxScrollSize: 20_000 },
  "left to right": { kind: "scaled", maxScrollSize: 20_000, columns: "ltr" },
  "right to left": { kind: "scaled", maxScrollSize: 20_000, columns: "rtl" },
} satisfies Record<string, Options>

async function driverList(page: Page, options: Options): Promise<JSHandle<DriverList>> {
  await page.goto("/virtual-place.html")
  return page.evaluateHandle(async ({ kind, count = 1000, ...options }) => {
    const path = "/fixtures/virtual-place/driver-list.ts"
    const fixture = (await import(path)) as { mountDriverList: typeof mountDriverList }
    const list = fixture.mountDriverList(kind, options)
    list.set(Array.from({ length: count }, (_, id) => ({ id })))
    await list.settle()
    return list
  }, options)
}

/**
 * Jumps from one row to another, by way of the jumps in between, and returns
 * how far the last row is from where it should be.
 */
const missedBy = (
  list: JSHandle<DriverList>,
  jump: {
    from: number
    /** Starts to go there, and is replaced after some milliseconds. */
    via?: readonly [index: number, ms: number]
    to: number
    align: Align
    /** Adds rows this many milliseconds after the last jump started. */
    addRows?: number
    /** Blocks the page for this long in every frame. */
    busy?: number
  },
): Promise<number> =>
  list.evaluate(async (list, { from, via, to, align, addRows, busy = 0 }) => {
    const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
    list.driver.scrollToIndex(from, { align: "start", behavior: "instant" })
    await list.settle(6)
    const block = async () => {
      for (let i = 0; i < 25; i += 1) {
        await new Promise((resolve) => requestAnimationFrame(resolve))
        for (const start = performance.now(); performance.now() - start < busy;);
      }
    }
    if (busy) void block()
    if (via) {
      list.driver.scrollToIndex(via[0], { align: "start", behavior: "smooth" })
      await wait(via[1])
    }
    list.driver.scrollToIndex(to, { align, behavior: "smooth" })
    if (addRows) {
      await wait(addRows)
      const added = list.items().length
      list.set([{ id: -added - 1 }, { id: -added }, ...list.items()])
    }
    await wait(60)
    await list.settle(busy ? 40 : 15)
    const [start, end] = list.gaps(list.items()[to]!.id)
    const isAtStart = align === "start" || (align === "nearest" && to < from)
    // `NaN` if the row isn't there at all. Adding 0 turns -0 into 0.
    return Math.round(align === "center" ? (start - end) / 2 : isAtStart ? start : end) + 0
  }, jump)

for (const [name, options] of Object.entries(LISTS)) {
  for (const measured of [false, true]) {
    const kind = `${name}${measured ? ", measured" : ""}`

    test(`a smooth jump ends at its row (${kind})`, async ({ page }) => {
      const list = await driverList(page, { ...options, measured })
      for (const jump of [
        { from: 0, to: 999, align: "end" },
        // All rows on the way are new again, and the DOM is already close to its end.
        { from: 920, to: 999, align: "end" },
        { from: 920, to: 0, align: "start" },
        { from: 0, to: 600, align: "start" },
        { from: 980, to: 400, align: "center" },
        { from: 0, to: 700, align: "nearest" },
      ] as const) {
        expect(await missedBy(list, jump), JSON.stringify(jump)).toBe(0)
      }
    })

    test(`a smooth jump that replaces another one ends at its row (${kind})`, async ({ page }) => {
      // So much is scaled here that a single step in the wrong place is a long way.
      const count = 100_000
      const list = await driverList(page, { ...options, measured, maxScrollSize: 200_000, count })
      for (const ms of [40, 130, 320]) {
        for (const jump of [
          { from: 0, via: [90_000, ms], to: 31_000, align: "start" },
          { from: 99_000, via: [10, ms], to: 99_999, align: "end" },
        ] as const) {
          expect(await missedBy(list, jump), JSON.stringify(jump)).toBe(0)
        }
      }
    })
  }

  test(`a smooth jump ends at its row on a busy page (${name})`, async ({ page }) => {
    const list = await driverList(page, { ...options, measured: true })
    for (const jump of [
      { from: 0, to: 999, align: "end", busy: 30 },
      { from: 0, via: [900, 130], to: 310, align: "start", busy: 30 },
    ] as const) {
      expect(await missedBy(list, jump), JSON.stringify(jump)).toBe(0)
    }
  })

  test(`a reader who stops a smooth jump stays there (${name})`, async ({ page }) => {
    for (const measured of [false, true]) {
      const list = await driverList(page, { ...options, measured })
      const result = await list.evaluate(async (list) => {
        list.driver.scrollToIndex(900, { align: "start", behavior: "smooth" })
        // Early on its way. Firefox ignores a scroll to where it is.
        await new Promise<void>((resolve) => {
          list.box.addEventListener("scroll", function stop() {
            const { scrollLeft: left, scrollTop: top } = list.box
            if (Math.abs(left + top) < 2000) return
            list.box.removeEventListener("scroll", stop)
            list.box.scrollTo({ left: left * 0.95, top: top * 0.95, behavior: "instant" })
            resolve()
          })
        })
        await list.settle()
        const id = Math.floor((list.driver.start + list.driver.end) / 2)
        const [before] = list.gaps(id)
        await new Promise((resolve) => setTimeout(resolve, 400))
        return { id, moved: Math.round(list.gaps(id)[0] - before) }
      })
      expect(result.id).toBeLessThan(890)
      expect(result.moved).toBe(0)
    }
  })
}

test("rows smaller than their estimate don't stop a smooth jump before the end", async ({
  page,
}) => {
  const list = await driverList(page, {
    ...LISTS["top to bottom"],
    measured: true,
    css: `.row { height: 22px !important } .row[data-id$="3"] { height: 90px !important }`,
  })
  for (const from of [0, 500, 900]) {
    expect(await missedBy(list, { from, to: 999, align: "end" }), `from ${from}`).toBe(0)
  }
})

for (const kind of ["container", "window", "scaled"] as const) {
  test(`a smooth jump that replaces another one arrives while rows are added (${kind})`, async ({
    page,
  }) => {
    const maxScrollSize = kind === "scaled" ? 20_000 : undefined
    for (const measured of [false, true]) {
      const list = await driverList(page, { kind, maxScrollSize, measured })
      for (const ms of [40, 130, 320]) {
        const jump = { from: 0, via: [900, ms], to: 310, align: "start", addRows: 30 } as const
        expect(await missedBy(list, jump), `${measured}, after ${ms} ms`).toBe(0)
      }
    }
  })
}
