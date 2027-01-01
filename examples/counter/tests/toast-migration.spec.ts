import { expect, test, type Page } from "@playwright/test"
import { expectBaselineParts } from "./baseline-parts.js"

test("toast creation, status, close, timeout, pause and reconnect", async ({ page }) => {
  await page.goto("/")
  await page.evaluate(() => {
    document.querySelectorAll("naos-toast-root").forEach((root) => root.remove())
    const area = document.createElement("div")
    area.id = "toast-regression"
    area.innerHTML = `<naos-toast-root label="Test notifications"></naos-toast-root>
      <naos-toast label="Open" title="First" description="Details" type="success" duration="60000"></naos-toast>
      <naos-toast label="Timed" title="Timed" duration="600"></naos-toast>
      <naos-toast label="Locked" title="Locked" duration="60000"></naos-toast>`
    ;(area.querySelectorAll("naos-toast")[2] as HTMLElement & { closable: boolean }).closable =
      false
    document.body.append(area)
    const root = area.querySelector("naos-toast-root")!
    ;(window as unknown as { toastStatuses: string[] }).toastStatuses = []
    root.addEventListener("naos-status-change", (event) => {
      ;(window as unknown as { toastStatuses: string[] }).toastStatuses.push(
        (event as CustomEvent).detail.status,
      )
    })
  })
  const area = page.locator("#toast-regression")
  const root = area.locator("naos-toast-root")
  const region = root.locator('[part~="root"]')
  const toasts = root.locator('[part~="toast"]')
  await area.locator("naos-toast").nth(0).locator("button").click()
  await expect(region).toHaveAttribute("data-count", "1")
  await expectBaselineParts(root, "naos-toast-root")
  await expect(toasts).toHaveCount(1)
  await expect(toasts.first()).toHaveAttribute("data-type", "success")
  await expect(toasts.first().locator('[part~="title"]')).toHaveText("First")
  await expect(toasts.first().locator('[part~="description"]')).toHaveText("Details")
  await toasts.first().locator('[part~="close"]').click()
  await expect(region).toHaveAttribute("data-count", "0")
  const statuses = await page.evaluate(
    () => (window as unknown as { toastStatuses: string[] }).toastStatuses,
  )
  expect(statuses).toEqual(["visible", "dismissing", "unmounted"])
  await area.locator("naos-toast").nth(2).locator("button").click()
  await expect(region).toHaveAttribute("data-count", "1")
  await expect(toasts.first().locator('[part~="close"]')).toBeHidden()
  await area.locator("naos-toast").nth(1).locator("button").click()
  await expect(region).toHaveAttribute("data-count", "2")
  const timed = toasts.filter({ hasText: "Timed" })
  await timed.hover()
  await page.waitForTimeout(900)
  await expect(timed).toBeVisible()
  await timed.locator('[part~="close"]').focus()
  await page.mouse.move(0, 0)
  await page.waitForTimeout(900)
  await expect(timed).toBeVisible()
  await area.locator("naos-toast").nth(0).locator("button").focus()
  await expect(region).toHaveAttribute("data-count", "1", { timeout: 3000 })
  await expect(timed).toHaveCount(0, { timeout: 3000 })
  await expect(region).toHaveAttribute("data-count", "1")
  await root.evaluate((element) => {
    element.remove()
    document.querySelector("#toast-regression")?.append(element)
  })
  await expect(region).toHaveAttribute("data-count", "1")
  await expect(toasts).toHaveCount(1)
})

test("displacing a focused toast back to the queue releases focus pause", async ({ page }) => {
  await page.goto("/")
  await page.evaluate(() => {
    document.querySelectorAll("naos-toast-root").forEach((root) => root.remove())
    const area = document.createElement("div")
    area.id = "toast-queue-displacement"
    area.innerHTML = `<naos-toast-root label="Queue displacement"></naos-toast-root>
      <naos-toast label="Pinned" title="Pinned" duration="60000"></naos-toast>
      <naos-toast label="Timed" title="Ephemeral" duration="250"></naos-toast>`
    document.body.append(area)
  })
  const area = page.locator("#toast-queue-displacement")
  const root = area.locator("naos-toast-root")
  const region = root.locator('[part~="root"]')
  const toasts = root.locator('[part~="toast"]')

  await area.locator("naos-toast").nth(0).locator("button").click()
  await expect(region).toHaveAttribute("data-count", "1")
  await expect(toasts.first().locator('[part~="title"]')).toHaveText("Pinned")

  await page.evaluate(() => {
    const areaEl = document.querySelector("#toast-queue-displacement")!
    const rootEl = areaEl.querySelector("naos-toast-root")!
    const close = rootEl.shadowRoot?.querySelector('[part~="close"]') as HTMLElement | null
    close?.focus()
    const timedButton = areaEl
      .querySelectorAll("naos-toast")[1]
      ?.shadowRoot?.querySelector("button") as HTMLButtonElement | null
    for (let index = 0; index < 4; index += 1) {
      timedButton?.click()
    }
  })

  await expect(region).toHaveAttribute("data-count", "4")
  // All four timed toasts must expire instead of staying stuck paused,
  // returning the queued long-lived toast as the sole visible item.
  await expect(region).toHaveAttribute("data-count", "1", { timeout: 3000 })
  await expect(toasts).toHaveCount(1, { timeout: 3000 })
  await expect(toasts.first().locator('[part~="title"]')).toHaveText("Pinned")
})

test.describe("several toasts leaving at once (#663)", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/")
    await page.evaluate(() => {
      document.querySelectorAll("naos-toast-root").forEach((root) => root.remove())
      const area = document.createElement("div")
      area.id = "toast-burst"
      area.innerHTML = `<button>Before</button><naos-toast-root></naos-toast-root>
        <naos-toast title="Saved" duration="60000"></naos-toast>`
      document.body.append(area)
    })
    // A region that moved once updates its parts in another order.
    const root = page.locator("#toast-burst naos-toast-root")
    await expect(root.locator("[part~='root']")).toHaveAttribute("data-side", "bottom")
    await root.evaluate((element) => {
      const area = element.parentElement!
      element.remove()
      area.append(element)
    })
  })

  const setup = (page: Page) => {
    const area = page.locator("#toast-burst")
    return {
      before: area.getByRole("button", { name: "Before" }),
      // Hidden leftovers count too.
      elements: area.locator("naos-toast-root ui-toast"),
      region: area.locator("naos-toast-root [part~='root']"),
      add: (count: number) =>
        area.locator("naos-toast button").evaluate((trigger: HTMLButtonElement, count) => {
          for (let index = 0; index < count; index += 1) trigger.click()
        }, count),
    }
  }

  for (const index of [0, 1, 2, 3]) {
    test(`newer toasts replace all four with focus in toast ${index + 1}`, async ({ page }) => {
      const { add, before, elements, region } = setup(page)
      await add(4)
      await expect(region).toHaveAttribute("data-count", "4")
      await before.focus()
      await elements.nth(index).locator("[part~='close']").focus()
      await add(5)
      await expect(elements).toHaveCount(4)
      await expect(before).toBeFocused()
    })

    test(`closing all four with focus in toast ${index + 1}`, async ({ page }) => {
      const { add, before, elements, region } = setup(page)
      await add(5)
      await expect(region).toHaveAttribute("data-count", "4")
      await before.focus()
      await elements.nth(index).locator("[part~='close']").focus()
      await elements
        .locator("[part~='close']")
        .evaluateAll((buttons) => buttons.forEach((button) => (button as HTMLElement).click()))
      await expect(region).toHaveAttribute("data-count", "1")
      await expect(elements).toHaveCount(1)
      await expect(before).toBeFocused()
    })
  }

  for (const index of [0, 1, 2, 3]) {
    test(`focusing toast ${index + 1} right after newer ones replaced it`, async ({ page }) => {
      const { add, before, elements, region } = setup(page)
      await add(4)
      await expect(region).toHaveAttribute("data-count", "4")
      await before.focus()
      await page.evaluate((index) => {
        const area = document.querySelector("#toast-burst")!
        const root = area.querySelector("naos-toast-root")!.shadowRoot!
        const close = root.querySelectorAll<HTMLElement>("[part~='close']")[index]!
        const trigger = area.querySelector("naos-toast")!.shadowRoot!.querySelector("button")!
        for (let count = 0; count < 5; count += 1) trigger.click()
        close.focus()
      }, index)
      await expect(elements).toHaveCount(4)
      await expect(before).toBeFocused()
    })
  }
})

test("a toast pushed out as it arrives is announced once it is shown", async ({ page }) => {
  await page.goto("/")
  await page.evaluate(() => {
    document.querySelectorAll("naos-toast-root").forEach((root) => root.remove())
    const area = document.createElement("div")
    area.id = "toast-announced"
    area.innerHTML =
      `<naos-toast-root></naos-toast-root>` +
      Array.from(
        { length: 5 },
        (_, index) => `<naos-toast title="Burst ${index}" duration="60000"></naos-toast>`,
      ).join("")
    document.body.append(area)
  })
  const region = page.locator("#toast-announced naos-toast-root [part~='root']")
  await expect(region).toHaveAttribute("data-side", "bottom")
  await page.locator("#toast-announced naos-toast").evaluateAll((toasts) => {
    for (const toast of toasts) toast.shadowRoot!.querySelector("button")!.click()
  })
  const live = page.locator("[aria-live='polite']")
  await expect(live.filter({ hasText: "Burst 4" })).not.toHaveCount(0)
  await expect(live.filter({ hasText: "Burst 0" })).toHaveCount(0)
  await region.locator("[part~='close']").first().click()
  await expect(live.filter({ hasText: "Burst 0" })).not.toHaveCount(0)
})
