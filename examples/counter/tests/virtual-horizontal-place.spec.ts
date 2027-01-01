import { expect, test, type Page } from "@playwright/test"

import type { mountStrips, StripList, StripSpacing } from "../fixtures/virtual-place/strips.ts"

/**
 * Horizontal lists with everything that moves items: spacing from CSS, items
 * added and removed before the reader, a list that hides, and a very long one.
 */

type Fixture = typeof import("../fixtures/virtual-place/strips.ts")
type Strip = Awaited<ReturnType<typeof mountStrips>>
type Offsets = Record<string, number>

const DIRS = ["ltr", "rtl"] as const
/** Every kind of list with some of the spacings. */
const CASES: Record<StripList, StripSpacing[]> = {
  fixed: ["", "margin"],
  measured: ["gap", "inline"],
  "fixed-end": ["grid"],
  "measured-end": ["", "margin"],
  shown: ["gap", "between"],
}
const LISTS = Object.keys(CASES) as StripList[]

declare global {
  interface Window {
    strips: Fixture
  }
}

test.beforeEach(async ({ page }) => {
  await page.goto("/virtual-place.html")
  await page.evaluate(async () => {
    const path = "/fixtures/virtual-place/strips.ts"
    window.strips = (await import(path)) as Fixture
  })
})

/**
 * Runs `check` in the page for every spacing of the lists. It returns how far
 * items are from where they belong, which has to be less than a pixel.
 */
async function checkStrips(
  page: Page,
  { count = 1000, dir, lists }: { count?: number; dir: string; lists: StripList[] },
  check: (strip: Strip) => Promise<Offsets>,
): Promise<void> {
  const wrong: string[] = []
  for (const list of lists) {
    for (const spacing of CASES[list]) {
      const strip = await page.evaluateHandle(
        ({ count, dir, list, spacing }) => window.strips.mountStrips(list, { count, dir, spacing }),
        { count, dir, list, spacing },
      )
      for (const [step, px] of Object.entries(await strip.evaluate(check))) {
        if (!(Math.abs(px) <= 1.01)) wrong.push(`${list} ${spacing}, ${step}: ${px}px`)
      }
      await strip.dispose()
    }
  }
  expect(wrong).toEqual([])
}

for (const dir of DIRS) {
  for (const list of LISTS) {
    test(`a jump lands on its item and scrolling doesn't drift (${list}, ${dir})`, async ({
      page,
    }) => {
      await checkStrips(page, { dir, lists: [list] }, async (strip) => {
        const off: Offsets = {}
        await strip.settle()
        strip.jump(700, { align: "end" })
        await strip.settle()
        off["jump to an end"] = strip.endOf(700)
        strip.jump(300, { align: "center" })
        await strip.settle()
        off["jump to the center"] = (strip.startOf(300) - strip.endOf(300)) / 2
        strip.jump(310, { align: "start", behavior: "smooth" })
        await strip.settle(12)
        off["smooth jump"] = strip.startOf(310)
        strip.jump(500, { align: "start" })
        await strip.settle()
        off["jump to a start"] = strip.startOf(500)

        // Back over items it has not measured yet, and forward again.
        let furthest = 0
        for (const px of [-330, -330, -330, -330, -330, -330, 330, 330, 330, 330, 330, 330]) {
          const id = strip.first()
          const expected = strip.startOf(id) - px
          strip.scrollBy(px)
          await strip.settle(2)
          furthest = Math.max(furthest, Math.abs(strip.startOf(id) - expected))
        }
        off["furthest step"] = furthest
        off["there and back"] = strip.startOf(500)
        return off
      })
    })

    test(`items stay in place when items before them come and go (${list}, ${dir})`, async ({
      page,
    }) => {
      await checkStrips(page, { dir, lists: [list] }, async (strip) => {
        const { items } = window.strips
        const off: Offsets = {}
        await strip.settle()
        strip.jump(500, { align: "start" })
        await strip.settle()
        strip.scrollBy(13)
        await strip.settle()
        const id = strip.first()
        const before = strip.startOf(id)
        const change = async (step: string, from: number, to: number) => {
          strip.set(items(from, to))
          await strip.frame()
          // Right after the update, and once every new item is measured.
          off[`${step}, first frame`] = strip.startOf(id) - before
          await strip.settle()
          off[step] = strip.startOf(id) - before
        }

        await change("20 items added", -20, 1000)
        await change("35 items removed", 15, 1000)
        await change("items added at both ends", 5, 1030)
        for (let first = 4; first > -35; first -= 1) {
          strip.set(items(first, 1030))
          await strip.frame()
        }
        await change("40 times one item added", -35, 1030)
        strip.jump(300, { align: "start" })
        await strip.settle()
        off["jump"] = strip.startOf(300 - 35)
        return off
      })
    })
  }

  for (const list of ["fixed", "measured-end"] as const) {
    test(`a smooth jump sideways arrives while items come and go around it (${list}, ${dir})`, async ({
      page,
    }) => {
      await checkStrips(page, { dir, lists: [list] }, async (strip) => {
        const { items } = window.strips
        const off: Offsets = {}
        await strip.settle()
        strip.jump(300, { align: "start" })
        await strip.settle()
        for (const [step, from, to] of [
          ["items added before it", -5, 1000],
          ["items added at the end", -5, 1100],
          ["items removed at the end", -5, 900],
        ] as const) {
          const index = step === "items added at the end" ? 300 : 320
          const start = strip.position()
          strip.jump(index, { align: "start", behavior: "smooth" })
          while (Math.abs(strip.position() - start) < 20) await strip.frame()
          strip.set(items(from, to))
          await strip.settle(12)
          off[step] = strip.startOf(index - 5)
        }
        if (!strip.box.dataset.list!.endsWith("end")) return off
        strip.jump(880, { align: "start" })
        await strip.settle()
        const start = strip.position()
        strip.jump(904, { align: "end", behavior: "smooth" })
        while (Math.abs(strip.position() - start) < 20) await strip.frame()
        strip.set(items(-5, 901))
        await strip.settle(12)
        off["to its end"] = strip.toEnd(900)
        return off
      })
    })
  }

  for (const [name, stall] of [
    ["when the browser undoes its scroll there", 0],
    // The list doesn't know any more then that the jump is still running.
    ["after the page stood still during a smooth jump", 1200],
  ] as const) {
    test(`a horizontal list stays at its end ${name} (${dir})`, async ({ page }) => {
      await page.evaluate((stall) => Object.assign(window, { stall }), stall)
      await checkStrips(page, { dir, lists: ["measured-end"] }, async (strip) => {
        const { items } = window.strips
        const { stall } = window as unknown as { stall: number }
        const { box } = strip
        const max = () => box.scrollWidth - box.clientWidth
        await strip.settle()
        strip.jump(970, { align: "start" })
        await strip.settle()
        const before = max()
        const start = strip.position()
        // Up to the margin after the last item.
        const { marginInlineEnd } = getComputedStyle(box.querySelector("[data-id]")!)
        const goal = before - Number.parseFloat(marginInlineEnd)
        strip.jump(999, { align: "end", behavior: "smooth" })
        while (Math.abs(strip.position() - start) < 20) await strip.frame()
        strip.set(items(0, 1001))
        await strip.frame()
        for (const from = performance.now(); performance.now() - from < stall;);
        if (!stall) {
          while (strip.toEnd(1000) !== 0) await strip.frame()
          // In RTL, Chromium counts from the other end, which has moved.
          const left = box.matches(":dir(rtl)") ? before - max() - goal : goal
          box.scrollTo({ left, behavior: "instant" })
        }
        await strip.settle(12)
        const off: Offsets = { "to its end": strip.toEnd(1000) }
        strip.set(items(0, 1002))
        await strip.settle()
        off["to the next item"] = strip.toEnd(1001)
        return off
      })
    })
  }

  // On the way, every item turns out to be wider or narrower than estimated. On
  // a busy page, WebKit ends the jump with the length from a few frames before.
  for (const list of ["measured", "measured-end"] as const) {
    test(`a long smooth jump reaches its item on a busy page (${list}, ${dir})`, async ({
      page,
    }) => {
      await checkStrips(page, { dir, lists: [list] }, async (strip) => {
        const off: Offsets = {}
        await strip.settle()
        strip.jump(100, { align: "start" })
        await strip.settle()
        for (const index of [700, 300]) {
          strip.jump(index, { align: "start", behavior: "smooth" })
          for (let i = 0; i < 25; i += 1) {
            await strip.frame()
            for (const from = performance.now(); performance.now() - from < 30;);
          }
          await strip.settle(12)
          off[`jump to ${index}`] = strip.startOf(index)
        }
        return off
      })
    })
  }

  test(`a reader who scrolls during a smooth jump isn't taken to its item (${dir})`, async ({
    page,
  }) => {
    await checkStrips(page, { dir, lists: ["measured"] }, async (strip) => {
      await strip.settle()
      strip.jump(100, { align: "start" })
      await strip.settle()
      const start = strip.position()
      strip.jump(700, { align: "start", behavior: "smooth" })
      while (strip.position() - start < 2000) await strip.frame()
      strip.scrollBy(-50)
      await strip.settle(20)
      return { "item 700": strip.box.querySelector("[data-id='700']") ? Number.NaN : 0 }
    })
  })

  // Safari has the event only since 26.2.
  test(`a smooth jump over measured items arrives without a \`scrollend\` (${dir})`, async ({
    page,
  }) => {
    await checkStrips(page, { dir, lists: ["measured"] }, async (strip) => {
      const off: Offsets = {}
      strip.box.addEventListener("scrollend", (event) => event.stopImmediatePropagation(), true)
      strip.jump(300, { align: "center" })
      await strip.settle(20)
      for (const index of [310, 340]) {
        strip.jump(index, { align: "start", behavior: "smooth" })
        // The list takes a scroll for ended once it stood still for a while.
        await strip.settle(30)
        off[`jump to ${index}`] = strip.startOf(index)
      }
      return off
    })
  })

  for (const list of ["fixed-end", "measured-end"] as const) {
    test(`a horizontal list with \`anchor: "end"\` stays at its end, whatever its items (${list}, ${dir})`, async ({
      page,
    }) => {
      await checkStrips(page, { dir, lists: [list] }, async (strip) => {
        const { items } = window.strips
        const off: Offsets = {}
        const check = async (step: string, last: number) => {
          await strip.settle()
          off[step] = strip.toEnd(last)
        }
        await check("at first", 999)
        strip.set(items(0, 1020))
        await check("20 items added", 1019)
        strip.set(items(-20, 1021))
        await check("items added at both ends", 1020)
        for (const width of ["300px", "700px"]) {
          strip.box.style.inlineSize = width
          await check(`${width} wide`, 1020)
        }
        strip.jump(500, { align: "start" })
        await strip.settle()
        off["away from the end"] = strip.startOf(480)
        strip.set(items(-20, 1050))
        await strip.settle()
        off["items added at the end"] = strip.startOf(480)
        // Over items that were never measured.
        strip.jump(1069, { align: "end" })
        await check("back at the end", 1049)
        strip.set(items(-20, 1060))
        await check("back at the end, with more items", 1059)
        strip.set([])
        await strip.settle()
        strip.set(items(0, 100))
        await check("emptied and filled", 99)
        return off
      })
    })

    // From 83,334 items of 120px on, the list is longer than browsers can show.
    test(`a growing horizontal list stays at its end up to 160,000 items (${list}, ${dir})`, async ({
      page,
    }) => {
      await checkStrips(page, { dir, lists: [list] }, async (strip) => {
        const { items } = window.strips
        const off: Offsets = {}
        for (const count of [10_000, 83_330, 83_340, 130_000, 160_000, 5000, 160_000]) {
          strip.set(items(0, count))
          await strip.settle()
          off[`${count} items`] = strip.toEnd(count - 1)
        }
        return off
      })
      await checkStrips(page, { count: 160_000, dir, lists: [list] }, async (strip) => {
        await strip.settle()
        const off: Offsets = { "160,000 items at first": strip.toEnd(159_999) }
        strip.jump(80_000, { align: "start" })
        await strip.settle()
        off["jump"] = strip.startOf(80_000)
        return off
      })
    })
  }

  test(`a horizontal list stays in place while it is hidden (${dir})`, async ({ page }) => {
    await checkStrips(page, { dir, lists: LISTS }, async (strip) => {
      const { items } = window.strips
      const off: Offsets = {}
      const show = async (visible: boolean) => {
        strip.holder.style.display = visible ? "" : "none"
        await strip.settle()
      }
      await strip.settle()
      if (strip.box.dataset.list!.endsWith("end")) {
        await show(false)
        strip.set(items(0, 1010))
        await show(true)
        off["at its end"] = strip.toEnd(1009)
      }
      strip.jump(500, { align: "start" })
      await strip.settle()
      strip.scrollBy(13)
      await strip.settle()
      const id = strip.first()
      const before = strip.startOf(id)
      await show(false)
      await show(true)
      off["hidden and shown"] = strip.startOf(id) - before
      await show(false)
      strip.set(items(0, 1020))
      await show(true)
      off["items added at the end"] = strip.startOf(id) - before
      await show(false)
      strip.jump(300, { align: "start" })
      await show(true)
      off["jump"] = strip.startOf(300)
      return off
    })
  })

  test(`a horizontal list next to other elements in a \`<Show>\` closes and opens (${dir})`, async ({
    page,
  }) => {
    await checkStrips(page, { dir, lists: ["shown"] }, async (strip) => {
      const { items } = window.strips
      const off: Offsets = {}
      const open = async (value: boolean) => {
        strip.probe.open = value
        await strip.settle()
      }
      await strip.settle()
      // The items it shows when it opens again, so their sizes are known.
      strip.scrollBy(300)
      await strip.settle()
      strip.jump(500, { align: "start" })
      await strip.settle()
      off["jump"] = strip.startOf(500)
      const length = strip.box.scrollWidth
      await open(false)
      await open(true)
      off["length after opening"] = strip.box.scrollWidth - length
      strip.jump(500, { align: "start" })
      await strip.settle()
      off["jump after opening"] = strip.startOf(500)
      await open(false)
      strip.set(items(-20, 1000))
      strip.jump(300, { align: "start" })
      await open(true)
      off["jump while closed"] = strip.startOf(280)
      // An element before the list grows while the reader is further on.
      strip.box.querySelector<HTMLElement>("b")!.style.inlineSize = "190px"
      strip.jump(600, { align: "start" })
      await strip.settle()
      off["jump after an element before it grew"] = strip.startOf(580)
      return off
    })
  })
}
