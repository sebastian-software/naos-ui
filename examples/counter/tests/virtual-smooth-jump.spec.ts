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
    /** `"ahead"` is a row just after the ones that show by then. */
    to: number | "ahead"
    align: Align
    /** Adds rows this many milliseconds after the last jump started. */
    addRows?: number
    /** Blocks the page for this long in every frame. */
    busy?: number
  },
): Promise<number> =>
  list.evaluate(async (list, { from, via, align, addRows, busy = 0, ...jump }) => {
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
    const to = jump.to === "ahead" ? list.firstIndex() + 12 : jump.to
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
          // Firefox is too fast to stop there, and turns around.
          { from: 0, via: [90_000, ms], to: "ahead", align: "start" },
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

// On a busy page, Chromium goes back to where the jump went, a frame after the
// list scrolled on to its new end.
for (const kind of ["container", "window", "scaled"] as const) {
  test(`a chat stays at its end when the browser undoes its scroll there (${kind})`, async ({
    page,
  }) => {
    for (const measured of [false, true]) {
      const list = await driverList(page, { kind, measured, anchor: "end", footer: 0 })
      const missed = await list.evaluate(async (list) => {
        const { box, driver, events } = list
        const isAtEnd = () => Math.abs(list.lastRowToEnd()) < 1
        const add = () => list.set([...list.items(), { id: list.items().length }])
        driver.scrollToIndex(950, { align: "start", behavior: "instant" })
        await list.settle()
        driver.scrollToIndex(999, { align: "end", behavior: "smooth" })
        const goal = box.scrollHeight - box.clientHeight
        add()
        let wasAtEnd = false
        let isUndone = false
        const check = () => {
          isUndone ||= wasAtEnd && !isAtEnd()
          wasAtEnd = isAtEnd()
        }
        events.addEventListener("scroll", check, true)
        while (!isAtEnd()) await new Promise(requestAnimationFrame)
        // Chromium does it after the events of the list's own scroll. Right away,
        // WebKit on Linux would fire the `scrollend` of that before this `scroll`.
        await list.settle(2)
        // The list scrolls again only once. Under load, Chromium was faster here.
        if (!isUndone) box.scrollTo({ top: goal, behavior: "instant" })
        await list.settle()
        const missed = [list.lastRowToEnd()]
        add()
        await list.settle()
        return [...missed, list.lastRowToEnd()].map((px) => Math.round(px) + 0)
      })
      expect(missed, `measured: ${measured}`).toEqual([0, 0])
    }
  })
}

// Rows smaller than expected move the end of the list up on the way. WebKit can
// stop there although other rows have moved it down again by then.
for (const kind of ["container", "window", "scaled"] as const) {
  test(`a smooth jump goes on when it ends where the end of the list was before (${kind})`, async ({
    page,
  }) => {
    const small = [3, 4, 5, 6, 7, 8].map((id) => `.row[data-id^="${id}"]`).join()
    const css = `${small} { height: 20px !important }`
    const list = await driverList(page, { kind, measured: true, footer: 0, css })
    const missed = await list.evaluate(async (list, kind) => {
      const { box, driver } = list
      let arrived = false
      addEventListener("scrollend", () => (arrived = true), true)
      const grow = () => {
        document.querySelector("style")!.textContent +=
          `.row[data-id^="99"] { height: 90px !important }`
      }
      const stop = () => {
        const end = box.scrollHeight - box.clientHeight
        if (arrived || box.scrollTop < end - 1) return
        arrived = true
        box.scrollTo({ top: end - 1, behavior: "instant" })
        // As in a browser, the list gets to know this end before rows move it.
        const target = kind === "window" ? window : box
        target.addEventListener("scroll", grow, { once: true })
      }
      addEventListener("scroll", stop, true)
      driver.scrollToIndex(999, { align: "end", behavior: "smooth" })
      await new Promise((resolve) => setTimeout(resolve, 60))
      await list.settle(15)
      return Math.round(list.lastRowToEnd()) + 0
    }, kind)
    expect(missed).toBe(0)
  })
}

// What the two tests above check must not take the list away from a reader.
for (const kind of ["container", "window", "scaled"] as const) {
  test(`a reader can go back to where a smooth jump went (${kind})`, async ({ page }) => {
    const list = await driverList(page, { kind })
    const moved = await list.evaluate(async ({ box, driver, settle }) => {
      driver.scrollToIndex(200, { align: "start", behavior: "instant" })
      await settle()
      driver.scrollToIndex(0, { align: "start", behavior: "smooth" })
      await new Promise((resolve) => setTimeout(resolve, 60))
      await settle(15)
      const top = box.scrollTop
      driver.scrollToIndex(750, { align: "start", behavior: "instant" })
      await settle()
      box.scrollTo({ top, behavior: "instant" })
      await settle()
      return box.scrollTop - top
    })
    expect(moved).toBe(0)
  })

  test(`a list doesn't fight another script over its position (${kind})`, async ({ page }) => {
    const list = await driverList(page, { kind, anchor: "end", footer: 0 })
    const { restored, moved } = await list.evaluate(async (list) => {
      const { box, driver, events } = list
      driver.scrollToIndex(950, { align: "start", behavior: "instant" })
      await list.settle()
      driver.scrollToIndex(999, { align: "end", behavior: "smooth" })
      const goal = box.scrollHeight - box.clientHeight
      let restored = 0
      events.addEventListener("scroll", () => {
        if (box.scrollTop < goal + 1) return
        restored += 1
        box.scrollTo({ top: goal, behavior: "instant" })
      })
      list.set([...list.items(), { id: 1000 }])
      await new Promise((resolve) => setTimeout(resolve, 60))
      await list.settle(30)
      return { restored, moved: box.scrollTop - goal }
    })
    // The list goes on to its new end, and once more when that is undone.
    expect(restored).toBeLessThanOrEqual(2)
    expect(moved).toBe(0)
  })
}

for (const kind of ["container", "window"] as const) {
  for (const by of ["script", "wheel"] as const) {
    test(`a reader who turns back during a smooth jump stays there (${kind}, ${by})`, async ({
      page,
      browserName,
    }) => {
      // Chromium ends the jump then, and doesn't report a step back before. In the
      // others, a smooth scroll goes on, in plain HTML too.
      test.skip(by === "wheel" && browserName !== "chromium", "only Chromium stops for a wheel")
      const small = [3, 4, 5, 6, 7, 8].map((id) => `.row[data-id^="${id}"]`).join()
      const css = `${small} { height: 12px !important } .row[data-id^="9"] { height: 180px !important }`
      const list = await driverList(page, { kind, measured: true, footer: 0, css })
      await page.mouse.move(100, 100)
      await page.exposeFunction("turnWheel", () => page.mouse.wheel(0, -100))
      const [turnedBack, toEnd] = await list.evaluate(async (list, by) => {
        const { box, driver } = list
        let isOver = false
        let turnedBack = false
        addEventListener("scrollend", () => (isOver = true), true)
        driver.scrollToIndex(999, { align: "end", behavior: "smooth" })
        for (let nearestEnd = Infinity; !isOver && !turnedBack;) {
          await new Promise(requestAnimationFrame)
          nearestEnd = Math.min(nearestEnd, box.scrollHeight - box.clientHeight)
          if (isOver || box.scrollTop < nearestEnd + 350) continue
          // Still further than the end of the list was on the way.
          if (by === "script") box.scrollTo({ top: nearestEnd + 100, behavior: "instant" })
          else await (Reflect.get(window, "turnWheel") as () => Promise<void>)()
          turnedBack = true
        }
        await new Promise((resolve) => setTimeout(resolve, 60))
        await list.settle(15)
        return [turnedBack, box.scrollHeight - box.clientHeight - box.scrollTop] as const
      }, by)
      // WebKit can end the jump before that.
      if (turnedBack) expect(toEnd).toBeGreaterThan(1000)
    })
  }
}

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

test("a smooth jump ends at its row when the list starts or stops being scaled", async ({
  page,
}) => {
  for (const measured of [false, true]) {
    for (const [before, after] of [
      [1000, 2000],
      [2000, 1000],
    ] as const) {
      const list = await driverList(page, {
        kind: "scaled",
        maxScrollSize: 60_000,
        measured,
        count: before,
      })
      const missed = await list.evaluate(async (list, after) => {
        list.driver.scrollToIndex(800, { align: "start", behavior: "smooth" })
        await new Promise((resolve) => setTimeout(resolve, 100))
        list.set(Array.from({ length: after }, (_, id) => ({ id })))
        await list.settle(15)
        return Math.round(list.gaps(800)[0]) + 0
      }, after)
      expect(missed, `${before} to ${after}, measured: ${measured}`).toBe(0)
    }
  }
})

/** As in Safari before 26.2. */
const withoutScrollEnd = (page: Page): Promise<unknown> =>
  page.addInitScript(() => {
    window.addEventListener("scrollend", (event) => event.stopImmediatePropagation(), true)
    for (const owner of [window, Document.prototype, HTMLElement.prototype, Element.prototype]) {
      Reflect.deleteProperty(owner, "onscrollend")
    }
  })

test("a reader who turns around before a smooth jump moved isn't taken to its row", async ({
  page,
}) => {
  // Scaling starts with the new rows.
  const list = await driverList(page, { kind: "scaled", maxScrollSize: 60_000 })
  const { before, after } = await list.evaluate(async (list) => {
    const { box, driver } = list
    driver.scrollToIndex(400, { align: "start", behavior: "instant" })
    await list.settle()
    driver.scrollToIndex(800, { align: "start", behavior: "smooth" })
    box.scrollTo({ top: 15_000, behavior: "smooth" })
    while (box.scrollTop > 15_800) await new Promise(requestAnimationFrame)
    const before = list.firstIndex()
    list.set(Array.from({ length: 2000 }, (_, id) => ({ id })))
    await list.settle(15)
    return { before, after: list.firstIndex() }
  })
  // The browser may still go on to where the reader wanted to go, row 375.
  expect(after).toBeLessThanOrEqual(before + 1)
  expect(after).toBeGreaterThanOrEqual(374)
})

for (const kind of ["container", "window", "scaled"] as const) {
  test(`rows stay when a reader turned around in a smooth jump, without scrollend (${kind})`, async ({
    page,
  }) => {
    await withoutScrollEnd(page)
    const maxScrollSize = kind === "scaled" ? 20_000 : undefined
    for (const measured of [false, true]) {
      const list = await driverList(page, { kind, maxScrollSize, measured })
      const moved = await list.evaluate(async (list) => {
        const { box, driver } = list
        driver.scrollToIndex(400, { align: "start", behavior: "instant" })
        await list.settle()
        driver.scrollToIndex(800, { align: "start", behavior: "smooth" })
        for (let i = 0; i < 2; i += 1) {
          box.scrollTo({ top: box.scrollTop - 60, behavior: "instant" })
          await new Promise(requestAnimationFrame)
          await new Promise(requestAnimationFrame)
        }
        const { id } = list.items()[list.firstIndex() + 2]!
        const [before] = list.gaps(id)
        list.set([{ id: -1 }, ...list.items()])
        await list.settle()
        return Math.round(list.gaps(id)[0] - before) + 0
      })
      expect(moved, measured ? "measured" : "fixed").toBe(0)
    }
  })
}

test("the rows follow a reader who interrupted a smooth jump, without scrollend", async ({
  page,
}) => {
  await withoutScrollEnd(page)
  for (const measured of [false, true]) {
    const list = await driverList(page, {
      kind: "scaled",
      maxScrollSize: 20_000,
      count: 100_000,
      measured,
    })
    const moved = await list.evaluate(async (list) => {
      const { box, driver } = list
      driver.scrollToIndex(90_000, { align: "start", behavior: "smooth" })
      while (box.scrollTop < 3000) await new Promise(requestAnimationFrame)
      box.scrollTo({ top: box.scrollTop - 700, behavior: "instant" })
      await list.settle(5)
      const { id } = list.items()[list.firstIndex() + 4]!
      const [before] = list.gaps(id)
      box.scrollTo({ top: box.scrollTop + 80, behavior: "instant" })
      await list.settle()
      return Math.round(before - list.gaps(id)[0])
    })
    expect(moved, measured ? "measured" : "fixed").toBe(80)
  }
})

test("a reader who stops a smooth jump close to its end stays there", async ({ page }) => {
  const list = await driverList(page, { kind: "scaled", maxScrollSize: 20_000, count: 1_000_000 })
  const { target, rows } = await list.evaluate(async (list) => {
    const { box, driver } = list
    driver.scrollToIndex(800_000, { align: "start", behavior: "instant" })
    const target = box.scrollTop
    driver.scrollToIndex(0, { align: "start", behavior: "instant" })
    await list.settle()
    driver.scrollToIndex(800_000, { align: "start", behavior: "smooth" })
    while (box.scrollTop < 14_000) await new Promise(requestAnimationFrame)
    const rows: number[] = []
    // The rows are 125 rows away from the target here.
    box.scrollTo({ top: 15_198, behavior: "instant" })
    box.addEventListener("scroll", () => rows.push(driver.start), { once: true })
    await list.settle(15)
    rows.push(driver.start)
    return { target, rows }
  })
  expect(target).toBeCloseTo(15_200, 0)
  expect(rows).toEqual([rows[0], rows[0]])
})
