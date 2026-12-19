import { expect, test } from "@playwright/test"

// Phone-sized layout (#448). A viewport alone, so the spec also runs in the
// Firefox project, which has no isMobile emulation.
test.use({ viewport: { width: 360, height: 740 } })

const pages = [
  { name: "Relay", path: "/", ready: "showcase-relay-board" },
  { name: "Relay issue", path: "/relay/issues/RLY-1001", ready: "showcase-relay-detail" },
  { name: "Launchpad", path: "/launchpad", ready: "showcase-launchpad-app" },
  { name: "Pulse", path: "/pulse", ready: "showcase-pulse-app" },
  { name: "Hydration", path: "/hydration.html", ready: "[data-hydration-page]" },
]

for (const { name, path, ready } of pages) {
  test(`${name} fits a 360px screen without sideways scrolling`, async ({ page }) => {
    await page.goto(path)
    await expect(page.locator(ready)).toBeVisible()

    const width = await page.evaluate(() => document.documentElement.scrollWidth)
    expect(width).toBeLessThanOrEqual(360)

    // Every header action stays on screen.
    for (const action of await page.locator(".showcase-actions > :visible").all()) {
      const box = await action.boundingBox()
      expect(box, await action.innerText()).not.toBeNull()
      expect(box!.x).toBeGreaterThanOrEqual(0)
      expect(box!.x + box!.width).toBeLessThanOrEqual(360)
    }
  })
}

test("the X-Ray toggle keeps its label on one line on a phone", async ({ page }) => {
  await page.goto("/")
  const label = page.locator("#xray-toggle-label")
  await expect(label).toHaveText("X-Ray: Off")
  // One line of text is well under two font sizes tall; three lines are not.
  const fontSize = await label.evaluate((el) => parseFloat(getComputedStyle(el).fontSize))
  const box = await label.boundingBox()
  expect(box!.height).toBeLessThan(fontSize * 2)
})
