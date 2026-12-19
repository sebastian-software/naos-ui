import { expect, test } from "@playwright/test"

// Production build under /demos/, served like GitHub Pages: unknown paths get
// a 404 page with the SPA fallback script (see playwright.config.ts).
const origin = "http://127.0.0.1:4185"
test.use({ baseURL: origin })

test.describe("Demos under /demos/ on a Pages-like server", () => {
  // The demo page is heavy and every deep link loads it twice (404 page, then app).
  test.slow()

  for (const { path, view, child } of [
    { path: "/demos/products/42?tab=details", view: "product" },
    { path: "/demos/settings/appearance", view: "settings", child: "appearance" },
    { path: "/demos/missing", view: "not-found" },
  ]) {
    test(`deep link ${path} survives a reload`, async ({ page }) => {
      const pageErrors: string[] = []
      page.on("pageerror", (error) => pageErrors.push(error.message))

      await page.goto(path)
      const outlet = page.locator("#router-outlet")
      const expectView = async () => {
        await expect(outlet.locator(`[data-view='${view}']`)).toBeVisible()
        if (child) {
          await expect(outlet.locator(`[data-settings-child='${child}']`)).toBeVisible()
        }
        await expect(page).toHaveURL(`${origin}${path}`)
      }
      await expectView()
      await page.reload()
      await expectView()

      // Page links still resolve against /demos/ on a nested route.
      const demoNav = await page
        .locator(".demo-nav a")
        .evaluateAll((links) => links.map((link) => (link as HTMLAnchorElement).href))
      expect(demoNav).toEqual([
        `${origin}/demos/`,
        `${origin}/demos/dsd.html`,
        `${origin}/demos/dsd.html?delayUpgrade=1`,
      ])
      expect(pageErrors).toEqual([])
    })
  }

  test("a shared product link renders its search params as text", async ({ page }) => {
    const pageErrors: string[] = []
    page.on("pageerror", (error) => pageErrors.push(error.message))
    page.on("dialog", (dialog) => pageErrors.push(`dialog: ${dialog.message()}`))
    const tab = '<img src=x onerror="alert(1)">'

    await page.goto(`/demos/products/42?tab=${encodeURIComponent(tab)}`)
    const product = page.locator("#router-outlet [data-view='product']")
    await expect(product).toContainText(`Search tab: ${tab}`)
    await expect(product.locator("img")).toHaveCount(0)
    expect(pageErrors).toEqual([])
  })
})
