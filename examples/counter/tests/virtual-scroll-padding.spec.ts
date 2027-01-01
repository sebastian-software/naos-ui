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
        ["calc(10% - 20px)", size / 10 - 20],
        // Browsers write this one as `calc(-10% + 100px)`.
        ["calc(100px - 10%)", 100 - size / 10],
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

for (const [name, options] of Object.entries({ ...ROWS, ...COLUMNS })) {
  test(`a jump shows its row when the scroll-padding leaves no room for it (${name})`, async ({
    page,
  }) => {
    const list = await driverList(page, options)
    for (const padding of ["900px 0px", "0px 900px", "50%"]) {
      const jumps = await list.evaluate(async (list, padding) => {
        list.box.style.scrollPaddingBlock = padding
        list.box.style.scrollPaddingInline = padding
        const jumps: Array<{ focused: boolean; gaps: [number, number] }> = []
        for (const align of ["start", "center", "end", "nearest"] as const) {
          for (const index of [500, 800]) {
            list.driver.scrollToIndex(index, { align, behavior: "instant" })
            const row = document.querySelector<HTMLElement>(`[data-id="${index}"]`)
            row?.setAttribute("tabindex", "-1")
            row?.focus({ preventScroll: true })
            const focused = row !== null && document.activeElement === row
            await list.settle()
            jumps.push({ focused, gaps: list.gaps(index) })
          }
        }
        return jumps
      }, padding)
      for (const { focused, gaps } of jumps) {
        expect(focused, padding).toBe(true)
        expect(Math.min(...gaps), `${padding}: ${gaps}`).toBeGreaterThanOrEqual(-1)
      }
    }
  })

  for (const measured of [false, true]) {
    test(`the row below a sticky header stays there when one behind it goes (${name}${measured ? ", measured" : ""})`, async ({
      page,
    }) => {
      const list = await driverList(page, { ...options, measured })
      const places = await list.evaluate(async (list) => {
        list.box.style.scrollPadding = "80px"
        list.driver.scrollToIndex(500, { align: "start" })
        await list.settle()
        const places = [list.gaps(500)[0]]
        const without = (...ids: number[]) => list.items().filter(({ id }) => !ids.includes(id))
        list.set(without(499))
        await list.settle()
        places.push(list.gaps(500)[0])
        list.set(without(300, 498))
        await list.settle()
        places.push(list.gaps(500)[0])
        list.set([{ id: -1 }, ...list.items()])
        await list.settle()
        places.push(list.gaps(500)[0])
        return places
      })
      for (const px of places) expect(Math.abs(px - 80), `${places}`).toBeLessThanOrEqual(1)
    })
  }
}

const ON_PAGE = {
  window: { kind: "window" },
  "container, on the page": { kind: "container", onPage: true },
  "scaled, on the page": { kind: "scaled", onPage: true },
} satisfies Record<string, Options>

for (const [name, options] of Object.entries({ ...ROWS, ...ON_PAGE })) {
  test(`scrolling through measured rows doesn't read the scroll-padding (${name})`, async ({
    page,
  }) => {
    const list = await driverList(page, { ...options, measured: true, anchor: "end" })
    const counts = await list.evaluate(async (list) => {
      const { box, driver } = list
      const frame = () => new Promise((resolve) => requestAnimationFrame(resolve))
      driver.scrollToIndex(500, { align: "start" })
      await list.settle()

      const getStyle = window.getComputedStyle
      const counts = { reads: 0, resizes: 0 }
      // The end of a scroll does read the CSS `zoom`.
      window.getComputedStyle = (element, pseudo) =>
        new Proxy(getStyle(element, pseudo), {
          get(style, name) {
            if (element === box && String(name).startsWith("scrollPadding")) counts.reads += 1
            return Reflect.get(style, name, style) as unknown
          },
        })
      const rows = new ResizeObserver(() => (counts.resizes += 1))
      rows.observe(document.querySelector("[data-list]")!)
      await frame()
      counts.resizes = 0
      for (let i = 0; i < 30; i += 1) {
        box.scrollBy({ top: 320, behavior: "instant" })
        await frame()
      }
      await frame()
      const whileScrolling = { ...counts }
      driver.scrollToIndex(300, { align: "start" })
      window.getComputedStyle = getStyle
      rows.disconnect()
      return { ...whileScrolling, jump: counts.reads - whileScrolling.reads }
    })
    expect(counts.reads).toBe(0)
    expect(counts.jump).toBeGreaterThan(0)
    // A list as long as the browser allows always has the same size.
    if (name !== "scaled") expect(counts.resizes).toBeGreaterThan(10)
  })
}

for (const [name, options] of Object.entries(ON_PAGE)) {
  test(`a chat knows the scroll-padding of a page that changes its size (${name})`, async ({
    page,
  }) => {
    const css = `
      html { scroll-padding-bottom: 10% }
      @media (max-width: 500px) { html { scroll-padding-bottom: 50px } }
    `
    const list = await driverList(page, { ...options, anchor: "end", css })
    for (const [width, height, padding] of [
      [800, 400, 40],
      [800, 500, 50],
      [800, 300, 30],
      [450, 300, 50],
    ] as const) {
      await page.setViewportSize({ width, height })
      const end = await list.evaluate(async (list) => {
        await list.settle()
        return list.lastRowToEnd()
      })
      expect(Math.abs(end + padding), `${width} x ${height}: ${end}`).toBeLessThanOrEqual(1)
    }
  })
}

for (const name of ["container", "scaled"] as const) {
  test(`a list knows the scroll-padding of a box that changes its size (${name})`, async ({
    page,
  }) => {
    const list = await driverList(page, ROWS[name])
    const places = await list.evaluate(async (list) => {
      const { box } = list
      const places: number[] = []
      // A new row goes below the first one that isn't behind the header.
      const addBelow = async (index: number, id: number) => {
        list.set(list.items().toSpliced(index + 1, 0, { id }))
        await list.settle()
        places.push(Math.round(list.gaps(index)[0]) || 0)
      }
      box.style.scrollPaddingTop = "20%"
      list.driver.scrollToIndex(500, { align: "start" })
      await list.settle()
      await addBelow(500, -1)
      box.style.height = "200px"
      await list.settle()
      await addBelow(499, -2)
      box.style.width = "300px"
      box.style.scrollPaddingTop = "0"
      await list.settle()
      await addBelow(498, -3)
      return places
    })
    expect(places).toEqual([80, 40, 0])
  })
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
      do {
        await scrollUp()
        const from = list.box.scrollTop
        toLastRow("smooth")
        while (list.box.scrollTop === from) await new Promise(requestAnimationFrame)
        // Once more if it is there already: the row has to come on the way.
      } while (!Number.isNaN(list.lastRowToEnd()))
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
