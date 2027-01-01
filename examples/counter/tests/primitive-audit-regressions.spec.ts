import { expect, test, type Page } from "@playwright/test"

async function mount(page: Page, id: string, html: string, style = "") {
  await page.goto("/")
  await page.evaluate(
    ({ id, html, style }) => {
      const area = document.createElement("div")
      area.id = id
      area.style.cssText = `position: fixed; top: 0; left: 0; z-index: 99999; ${style}`
      area.innerHTML = html
      document.body.append(area)
    },
    { id, html, style },
  )
  return page.locator(`#${id}`)
}

test.describe("naos-tooltip hoverable content (#306)", () => {
  test("stays open while the pointer is over the tooltip", async ({ page }) => {
    const area = await mount(
      page,
      "tooltip-hover",
      '<naos-tooltip label="Help">A longer explanation people need to read</naos-tooltip>',
      "top: 120px; left: 120px",
    )
    await page.emulateMedia({ reducedMotion: "reduce" })
    const trigger = area.locator("[part~='trigger']")
    const content = area.locator("[part~='content']")
    await trigger.hover()
    await expect(content).toBeVisible()
    const box = (await content.boundingBox())!
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 4 })
    await page.waitForTimeout(400)
    await expect(content).toBeVisible()
    await page.mouse.move(box.x + box.width + 300, box.y + 300)
    await expect(content).toBeHidden()
  })
})

test("a hover card stays open while the pointer moves onto it (#657)", async ({ page }) => {
  const area = await mount(
    page,
    "card-hover",
    '<naos-hover-card label="Profile"><a href="#ada">Open profile</a></naos-hover-card>',
    "top: 200px; left: 200px",
  )
  await page.emulateMedia({ reducedMotion: "reduce" })
  await area.evaluate((element) => {
    const changes: boolean[] = []
    Object.assign(element, { changes })
    element.addEventListener("naos-open-change", (event) => {
      changes.push((event as CustomEvent<{ open: boolean }>).detail.open)
    })
  })
  const changes = () =>
    area.evaluate((element) => (element as HTMLElement & { changes: boolean[] }).changes)
  const content = area.locator("[part~='content']")
  await area.locator("[part~='trigger']").hover()
  await expect(content).toBeVisible()
  const link = (await area.getByRole("link", { name: "Open profile" }).boundingBox())!
  await page.mouse.move(link.x + link.width / 2, link.y + link.height / 2, { steps: 4 })
  await page.waitForTimeout(400)
  await expect(content).toBeVisible()
  expect(await changes()).toEqual([true])
  await page.mouse.move(link.x + 600, link.y + 400)
  await expect(content).toBeHidden()
  expect(await changes()).toEqual([true, false])
})

test.describe("keyboard after a pointer open without focus (#308)", () => {
  // Safari doesn't focus a clicked button. A synthetic click doesn't move
  // focus in any browser, so it stands in for that click everywhere.
  const blurAndClick = (page: Page, selector: string) =>
    page.locator(selector).evaluate((trigger: HTMLElement) => {
      ;(document.activeElement as HTMLElement | null)?.blur()
      trigger.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true }))
    })

  test("naos-dropdown closes on Escape after opening", async ({ page }) => {
    const area = await mount(
      page,
      "dropdown-pointer",
      "<naos-dropdown><p>Panel</p></naos-dropdown>",
    )
    const root = area.locator("naos-dropdown [part~='root']")
    await blurAndClick(page, "#dropdown-pointer naos-dropdown [part~='trigger']")
    await expect(root).toHaveAttribute("data-state", "open")
    await page.keyboard.press("Escape")
    await expect(root).toHaveAttribute("data-state", "closed")
  })
})
