import { expect, test, type Page } from "@playwright/test"

type Box = { x: number; y: number; width: number; height: number }

async function mountToastRoot(page: Page, placement: string, dir = "ltr") {
  await page.goto("/")
  await page.evaluate(
    ({ placement, dir }) => {
      document.querySelectorAll("naos-toast-root").forEach((root) => root.remove())
      const area = document.createElement("div")
      area.id = "toast-placement"
      area.dir = dir
      area.innerHTML = `<naos-toast-root placement="${placement}"></naos-toast-root>
        <naos-toast label="Show" title="Placed" description="Where it belongs" duration="60000"></naos-toast>`
      document.body.append(area)
    },
    { placement, dir },
  )
  return page.locator("#toast-placement naos-toast-root [part~='root']")
}

test.describe("naos-toast-root placement (#457)", () => {
  test("renders no visible box while empty", async ({ page }) => {
    const region = await mountToastRoot(page, "bottom-end")
    await expect(region).toHaveAttribute("data-count", "0")
    const box = await region.evaluate((element) => {
      const style = getComputedStyle(element)
      const rect = element.getBoundingClientRect()
      return {
        border: style.borderTopWidth,
        background: style.backgroundColor,
        padding: style.paddingTop,
        height: rect.height,
      }
    })
    expect(box).toEqual({
      border: "0px",
      background: "rgba(0, 0, 0, 0)",
      padding: "0px",
      height: 0,
    })
  })

  const edge = 16
  const cases: Array<{
    placement: string
    dir?: string
    check(box: Box, viewport: { width: number; height: number }): void
  }> = [
    {
      placement: "bottom-end",
      check: (box, viewport) => {
        expect(box.x + box.width).toBeCloseTo(viewport.width - edge, 0)
        expect(box.y + box.height).toBeCloseTo(viewport.height - edge, 0)
      },
    },
    {
      placement: "top-start",
      check: (box) => {
        expect(box.x).toBeCloseTo(edge, 0)
        expect(box.y).toBeCloseTo(edge, 0)
      },
    },
    {
      placement: "bottom-start",
      check: (box, viewport) => {
        expect(box.x).toBeCloseTo(edge, 0)
        expect(box.y + box.height).toBeCloseTo(viewport.height - edge, 0)
      },
    },
    {
      placement: "top",
      check: (box, viewport) => {
        expect(box.x + box.width / 2).toBeCloseTo(viewport.width / 2, 0)
        expect(box.y).toBeCloseTo(edge, 0)
      },
    },
    {
      placement: "bottom-end",
      dir: "rtl",
      check: (box, viewport) => {
        expect(box.x).toBeCloseTo(edge, 0)
        expect(box.y + box.height).toBeCloseTo(viewport.height - edge, 0)
      },
    },
  ]

  for (const { placement, dir = "ltr", check } of cases) {
    test(`places toasts at ${placement} (${dir})`, async ({ page }) => {
      const region = await mountToastRoot(page, placement, dir)
      await page.locator("#toast-placement naos-toast button").click()
      await expect(region).toHaveAttribute("data-count", "1")
      const toast = region.locator("[part~='toast']")
      await expect(toast).toBeVisible()
      const viewport = page.viewportSize()!
      await expect
        .poll(async () => {
          const box = (await toast.boundingBox())!
          try {
            check(box, viewport)
            return "placed"
          } catch {
            return JSON.stringify(box)
          }
        })
        .toBe("placed")
      // The toast fills the region rather than sitting indented inside it.
      const toastBox = (await toast.boundingBox())!
      const regionBox = (await region.boundingBox())!
      expect(toastBox.width).toBeCloseTo(regionBox.width, 0)
    })
  }
})

test.describe("naos-switch thumb stays inside its track (#449)", () => {
  for (const dir of ["ltr", "rtl"]) {
    test(`checked and unchecked in ${dir}`, async ({ page }) => {
      await page.goto("/")
      await page.evaluate((dir) => {
        const area = document.createElement("div")
        area.id = "switch-direction"
        area.dir = dir
        area.innerHTML = `<naos-switch label="Direction"></naos-switch>`
        document.body.prepend(area)
      }, dir)
      const control = page.locator("#switch-direction naos-switch")
      const track = control.locator("[part~='track']")
      const thumb = control.locator("[part~='thumb']")
      const thumbPosition = async () => {
        const trackBox = (await track.boundingBox())!
        const thumbBox = (await thumb.boundingBox())!
        const inside =
          thumbBox.x >= trackBox.x - 0.5 &&
          thumbBox.x + thumbBox.width <= trackBox.x + trackBox.width + 0.5
        if (!inside) return "outside"
        const thumbCenter = thumbBox.x + thumbBox.width / 2
        return thumbCenter < trackBox.x + trackBox.width / 2 ? "left" : "right"
      }
      const [off, on] = dir === "rtl" ? ["right", "left"] : ["left", "right"]

      await expect.poll(thumbPosition).toBe(off)
      await track.click()
      await expect(track).toHaveAttribute("data-state", "checked")
      await expect.poll(thumbPosition).toBe(on)
      await track.click()
      await expect(track).toHaveAttribute("data-state", "unchecked")
      await expect.poll(thumbPosition).toBe(off)
    })
  }
})

test("naos-dropdown inside a shadow root keeps inside clicks and closes from its trigger (#297)", async ({
  page,
}) => {
  await page.goto("/")
  await page.evaluate(() => {
    const outer = document.createElement("div")
    outer.id = "dropdown-shadow-host"
    document.body.prepend(outer)
    outer.attachShadow({ mode: "open" }).innerHTML =
      `<naos-dropdown label="Menu"><button id="inside">Inside</button></naos-dropdown>
       <button id="outside">Outside</button>`
  })
  const host = page.locator("#dropdown-shadow-host")
  const root = host.locator("naos-dropdown [part~='root']")
  const trigger = host.locator("naos-dropdown [part~='trigger']")

  await trigger.click()
  await expect(root).toHaveAttribute("data-state", "open")
  await host.locator("#inside").click()
  await expect(root).toHaveAttribute("data-state", "open")
  await trigger.click()
  await expect(root).toHaveAttribute("data-state", "closed")
  await trigger.click()
  await expect(root).toHaveAttribute("data-state", "open")
  await host.locator("#outside").click()
  await expect(root).toHaveAttribute("data-state", "closed")
})

test("naos-dropdown inside a closed shadow root closes from its trigger (#297)", async ({
  page,
}) => {
  type Probe = Window & { closedDropdown: HTMLElement; closedInside: HTMLElement }
  await page.goto("/")
  await page.evaluate(() => {
    const outer = document.createElement("div")
    document.body.prepend(outer)
    // Locators can't reach into a closed root, so keep element references.
    const shadow = outer.attachShadow({ mode: "closed" })
    shadow.innerHTML = `<naos-dropdown label="Menu"><button id="inside">Inside</button></naos-dropdown>`
    const probe = window as unknown as Probe
    probe.closedDropdown = shadow.querySelector("naos-dropdown")!
    probe.closedInside = shadow.querySelector("#inside")!
  })
  const state = () =>
    page.evaluate(() =>
      (window as unknown as Probe).closedDropdown
        .shadowRoot!.querySelector("[part~='root']")!
        .getAttribute("data-state"),
    )
  const clickOn = async (target: "trigger" | "inside") => {
    const point = await page.evaluate((target) => {
      const probe = window as unknown as Probe
      const element =
        target === "inside"
          ? probe.closedInside
          : probe.closedDropdown.shadowRoot!.querySelector("[part~='trigger']")!
      const box = element.getBoundingClientRect()
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
    }, target)
    await page.mouse.click(point.x, point.y)
  }

  await clickOn("trigger")
  await expect.poll(state).toBe("open")
  await clickOn("inside")
  await expect.poll(state).toBe("open")
  await clickOn("trigger")
  await expect.poll(state).toBe("closed")
})
