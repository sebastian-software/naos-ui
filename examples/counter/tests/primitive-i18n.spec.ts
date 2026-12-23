import { expect, test, type Page } from "@playwright/test"

// Toasts take their built-in text from `i18n` (#307). Each element is created
// in script so its `i18n` property is set before it connects, the way a
// framework passes a property.

type Spec = { tag: string; attributes?: Record<string, string>; i18n?: Record<string, string> }

async function mount(page: Page, specs: Spec[]) {
  await page.goto("/")
  await page.emulateMedia({ reducedMotion: "reduce" })
  await page.evaluate((specs) => {
    const area = document.createElement("div")
    area.id = "i18n-area"
    area.style.cssText = "position: fixed; top: 0; left: 0; z-index: 99999; background: white"
    for (const { tag, attributes = {}, i18n } of specs) {
      const element = document.createElement(tag) as HTMLElement & { i18n?: unknown }
      for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value)
      if (i18n) element.i18n = i18n
      area.append(element)
    }
    document.body.append(area)
  }, specs)
  return page.locator("#i18n-area")
}

test.describe("primitive i18n text (#307)", () => {
  test("toasts take their dismiss text", async ({ page }) => {
    const area = await mount(page, [
      { tag: "naos-toast-root", i18n: { close: "Benachrichtigung schließen" } },
      {
        tag: "naos-toast",
        attributes: { title: "Gespeichert" },
        i18n: { dismiss: "Ausblenden" },
      },
    ])
    await area.locator("naos-toast [part~='trigger']").click()
    const toast = area.locator("naos-toast-root [part~='toast']").filter({ hasText: "Gespeichert" })
    await expect(toast.locator("[part~='close']")).toHaveAttribute(
      "aria-label",
      "Benachrichtigung schließen",
    )
    await expect(toast.locator("[part~='close']")).toHaveText("Ausblenden")
  })

  test("toast root relabels toasts already shown", async ({ page }) => {
    const area = await mount(page, [
      { tag: "naos-toast-root" },
      { tag: "naos-toast", attributes: { title: "Gespeichert" } },
    ])
    await area.locator("naos-toast [part~='trigger']").click()
    const close = area
      .locator("naos-toast-root [part~='toast']")
      .filter({ hasText: "Gespeichert" })
      .locator("[part~='close']")
    await expect(close).toHaveAttribute("aria-label", "Dismiss notification")
    await area.locator("naos-toast-root").evaluate((element) => {
      ;(element as HTMLElement & { i18n: unknown }).i18n = { close: "Schließen" }
    })
    await expect(close).toHaveAttribute("aria-label", "Schließen")
  })
})
