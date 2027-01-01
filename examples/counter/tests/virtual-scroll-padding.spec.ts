import { expect, test, type JSHandle, type Page } from "@playwright/test"

import type { ListKind, mountDriverList } from "../fixtures/virtual-place/driver-list.ts"

/** `scrollToIndex()` keeps rows clear of the `scroll-padding`, as `scrollIntoView()` does. */

type Options = NonNullable<Parameters<typeof mountDriverList>[1]> & { kind: ListKind }
type DriverList = ReturnType<typeof mountDriverList>

const ROWS = {
  container: { kind: "container" },
  window: { kind: "window" },
  scaled: { kind: "scaled", maxScrollSize: 20_000 },
} satisfies Record<string, Options>
const COLUMNS = {
  "left to right": { kind: "scaled", columns: "ltr" },
  "right to left": { kind: "scaled", columns: "rtl" },
} satisfies Record<string, Options>

async function driverList(page: Page, options: Options): Promise<JSHandle<DriverList>> {
  await page.goto("/virtual-place.html")
  await page.setViewportSize({ width: 800, height: 600 })
  return page.evaluateHandle(async ({ kind, ...options }) => {
    const path = "/fixtures/virtual-place/driver-list.ts"
    const fixture = (await import(path)) as { mountDriverList: typeof mountDriverList }
    const list = fixture.mountDriverList(kind, options)
    list.set(Array.from({ length: 1000 }, (_, id) => ({ id })))
    await list.settle()
    return list
  }, options)
}

/** Jumps, and returns how far the row is from the start and the end of the viewport. */
const jump = (
  list: JSHandle<DriverList>,
  index: number,
  align: "start" | "center" | "end" | "nearest",
  behavior: ScrollBehavior = "instant",
): Promise<{ start: number; end: number; left: number }> =>
  list.evaluate(
    async (list, { index, align, behavior }) => {
      list.driver.scrollToIndex(index, { align, behavior })
      await list.settle(behavior === "smooth" ? 20 : undefined)
      const [start, end] = list.gaps(index)
      const before = list.box.scrollTop + list.box.scrollLeft
      const row = document.querySelector(`[data-id="${index}"]`)!
      row.scrollIntoView({ block: align, inline: align, behavior: "instant" })
      // What the browser still scrolls for the same row.
      const left = list.box.scrollTop + list.box.scrollLeft - before
      const round = (px: number) => Math.round(px) || 0
      return { start: round(start), end: round(end), left: round(left) }
    },
    { index, align, behavior },
  )

for (const [name, options] of Object.entries({ ...ROWS, ...COLUMNS })) {
  for (const measured of [false, true]) {
    const kind = `${name}${measured ? ", measured" : ""}`

    test(`jumps keep rows clear of the scroll-padding (${kind})`, async ({ page }) => {
      const list = await driverList(page, { ...options, measured })
      // Jumps read it, so it can change at any time. The other direction doesn't count.
      const setPadding = (padding: string) =>
        list.evaluate(({ box }, padding) => {
          box.style.scrollPaddingBlock = box.dir ? "7px" : padding
          box.style.scrollPaddingInline = box.dir ? padding : "7px"
          return box.dir ? box.clientWidth : box.clientHeight
        }, padding)
      const size = await setPadding("60px calc(10% + 8px)")
      const end = size / 10 + 8

      expect(await jump(list, 500, "start")).toMatchObject({ start: 60, left: 0 })
      const inside = await jump(list, 503, "nearest")
      expect(inside.start).toBeGreaterThan(60)
      expect(inside.left).toBe(0)
      expect(await jump(list, 500, "nearest"), "still there").toMatchObject({ start: 60, left: 0 })
      expect(await jump(list, 499, "nearest")).toMatchObject({ start: 60, left: 0 })
      expect(await jump(list, 530, "nearest")).toMatchObject({ end, left: 0 })
      expect(await jump(list, 700, "end")).toMatchObject({ end, left: 0 })
      const center = await jump(list, 300, "center")
      expect(Math.abs(center.start - 60 - (center.end - end))).toBeLessThanOrEqual(2)
      expect(Math.abs(center.left)).toBeLessThanOrEqual(1)

      for (const [padding, px] of [
        ["auto", 0],
        ["calc(20% - 10px)", size / 5 - 10],
        ["calc(10% - 90px)", 0],
      ] as const) {
        await setPadding(padding)
        expect(await jump(list, 500, "start"), padding).toMatchObject({ start: px, left: 0 })
        expect(await jump(list, 700, "end"), padding).toMatchObject({ end: px, left: 0 })
      }
    })

    test(`a row that is too long shows from the side it comes from (${kind})`, async ({ page }) => {
      const list = await driverList(page, { ...options, measured, size: 560 })
      await list.evaluate((list) => {
        list.box.style.scrollPadding = "60px"
      })
      await jump(list, 10, "start")
      for (const time of ["first", "second"]) {
        expect(await jump(list, 12, "nearest"), time).toMatchObject({ start: 60, left: 0 })
      }
      for (const time of ["first", "second"]) {
        expect(await jump(list, 11, "nearest"), time).toMatchObject({ end: 60, left: 0 })
      }
    })
  }
}

const COMPOSER = `
  html, [data-box] { scroll-padding-bottom: 60px }
  [data-box]::after { content: ""; display: block; position: sticky; bottom: 0; height: 60px }
`

for (const [name, options] of Object.entries(ROWS)) {
  for (const measured of [false, true]) {
    for (const behavior of ["instant", "smooth"] as const) {
      test(`a jump to the end of a chat stops above its composer (${name}${measured ? ", measured" : ""}, ${behavior})`, async ({
        page,
      }) => {
        const list = await driverList(page, {
          ...options,
          measured,
          anchor: "end",
          css: COMPOSER,
          footer: 60,
        })
        const places = await list.evaluate(async (list, behavior) => {
          const places: Record<string, number> = { "at first": list.lastRowToEnd() }
          list.driver.scrollToIndex(300, { align: "start" })
          await list.settle()
          list.driver.scrollToIndex(999, { align: "end", behavior })
          await list.settle(behavior === "smooth" ? 20 : undefined)
          places["after the jump"] = list.lastRowToEnd()
          for (let id = 1000; id < 1003; id += 1) {
            list.set([...list.items(), { id }])
            await list.settle()
            places[`with row ${id}`] = list.lastRowToEnd()
          }
          return places
        }, behavior)
        for (const [step, px] of Object.entries(places)) {
          expect(Math.abs(px + 60), `${step}: ${px}`).toBeLessThanOrEqual(1)
        }
      })
    }
  }
}

// A `scaled` list isn't scaled before it is too long for the browser.
for (const [name, options] of Object.entries({
  ...ROWS,
  "not scaled yet": { kind: "scaled" as const },
})) {
  test(`a chat follows with less room below it than the scroll-padding (${name})`, async ({
    page,
  }) => {
    const css = `
      html, [data-box] { scroll-padding-bottom: 200px }
      [data-box]::after { content: ""; display: block; height: 20px }
    `
    const list = await driverList(page, { ...options, anchor: "end", css, footer: 20 })
    const places = await list.evaluate(async (list) => {
      const places: Record<string, number> = {}
      const addRow = () => list.set([...list.items(), { id: list.items().length }])
      const toLastRow = (behavior: ScrollBehavior) =>
        list.driver.scrollToIndex(list.items().length - 1, { align: "end", behavior })
      const scrollUp = async () => {
        list.driver.scrollToIndex(300, { align: "start" })
        await list.settle()
      }

      await scrollUp()
      toLastRow("instant")
      addRow()
      await list.settle()
      places["right after a jump"] = list.lastRowToEnd()
      await scrollUp()
      toLastRow("smooth")
      await new Promise((resolve) => setTimeout(resolve, 100))
      addRow()
      await list.settle(20)
      places["during a smooth jump"] = list.lastRowToEnd()
      toLastRow("smooth")
      addRow()
      await list.settle(20)
      places["after a jump to the same place"] = list.lastRowToEnd()
      return places
    })
    for (const [step, px] of Object.entries(places)) {
      expect(Math.abs(px + 20), `${step}: ${px}`).toBeLessThanOrEqual(1)
    }
  })
}

for (const name of ["container", "scaled"] as const) {
  test(`the first and last row stop next to a sticky header and footer (${name})`, async ({
    page,
  }) => {
    const css = `
      [data-box] { scroll-padding-block: 60px 50px }
      [data-box]::before, [data-box]::after { content: ""; display: block; position: sticky }
      [data-box]::before { top: 0; height: 60px }
      [data-box]::after { bottom: 0; height: 50px }
    `
    const list = await driverList(page, { ...ROWS[name], css })
    for (const align of ["start", "nearest", "center", "end"] as const) {
      await jump(list, 300, "start")
      expect(await jump(list, 0, align), align).toMatchObject({ start: 60, left: 0 })
      await jump(list, 300, "start")
      expect(await jump(list, 999, align), align).toMatchObject({ end: 50, left: 0 })
    }
    // The list ends above the footer, where this one starts.
    expect(await jump(list, 980, "start", "smooth")).toMatchObject({ start: 60, left: 0 })
    expect(await jump(list, 999, "end", "smooth")).toMatchObject({ end: 50, left: 0 })
  })

  test(`a smooth jump to measured rows arrives next to a sticky header or footer (${name})`, async ({
    page,
  }) => {
    const css = `
      [data-box] { scroll-padding-block: 60px 50px }
      [data-box]::before, [data-box]::after { content: ""; display: block; position: sticky }
      [data-box]::before { top: 0; height: 60px }
      [data-box]::after { bottom: 0; height: 50px }
    `
    const list = await driverList(page, { ...ROWS[name], measured: true, css })
    // Rows measured on the way can leave a scaled list up to a row away from its end.
    const { end } = await jump(list, 999, "end", "smooth")
    expect(Math.abs(end - 50)).toBeLessThan(name === "scaled" ? 60 : 2)
    await jump(list, 300, "start")
    expect(await jump(list, 0, "start", "smooth")).toMatchObject({ start: 60, left: 0 })
  })

  test(`the last row stays below a sticky header when much follows the list (${name})`, async ({
    page,
  }) => {
    const css = `
      [data-box] { scroll-padding-top: 100px }
      [data-box]::after { content: ""; display: block; height: 320px }
    `
    const list = await driverList(page, { ...ROWS[name], anchor: "end", css })
    await jump(list, 300, "start")
    const places = await list.evaluate(async (list) => {
      list.driver.scrollToIndex(999, { align: "end" })
      await list.settle()
      const before = list.gaps(999)
      list.set([...list.items(), { id: 1000 }])
      await list.settle()
      return [before, list.gaps(999)]
    })
    // The end of the list is above the end of the scroll container, so the list doesn't follow.
    expect(places).toEqual([
      [360, 0],
      [360, 0],
    ])
  })
}
