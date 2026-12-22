import { expect, test, type Page } from "@playwright/test"

// Production build under /showcase/, served like GitHub Pages: unknown paths
// get a 404 page with the SPA fallback script (see playwright.config.ts).
const origin = "http://127.0.0.1:4189"
test.use({ baseURL: origin })

function collectPageErrors(page: Page): string[] {
  const errors: string[] = []
  page.on("pageerror", (error) => errors.push(error.message))
  return errors
}

async function resolvedHref(page: Page, selector: string): Promise<string> {
  return page.locator(selector).evaluate((link) => (link as HTMLAnchorElement).href)
}

test.describe("Showcase under /showcase/ on a Pages-like server", () => {
  test("opens a Relay issue and goes back without doubling the base path", async ({ page }) => {
    const pageErrors = collectPageErrors(page)
    await page.goto("/showcase/")

    const board = page.locator("showcase-relay-board")
    await expect(board).toBeVisible()
    await board.locator("[data-open-issue]").first().click()

    const detail = page.locator("showcase-relay-detail")
    await expect(detail).toBeVisible()
    await expect(page).toHaveURL(/^http:\/\/127\.0\.0\.1:4189\/showcase\/relay\/issues\/RLY-\d+$/u)
    await expect(page).toHaveTitle(/^RLY-\d+ · Relay/u)

    // #351: header links still point at the sibling sites after navigation.
    expect(await resolvedHref(page, "[data-ext-link='playground']")).toBe(`${origin}/playground/`)
    expect(await resolvedHref(page, "[data-ext-link='docs']")).toBe(`${origin}/`)
    expect(await resolvedHref(page, "[data-app-nav='launchpad']")).toBe(
      `${origin}/showcase/launchpad`,
    )

    await detail.locator("[data-relay-back-btn]").click()
    await expect(board).toBeVisible()
    await expect(page).toHaveURL(`${origin}/showcase/`)
    expect(pageErrors).toEqual([])
  })

  for (const app of ["launchpad", "pulse"] as const) {
    test(`?app=${app} opens ${app}`, async ({ page }) => {
      const pageErrors = collectPageErrors(page)
      await page.goto(`/showcase/?app=${app}`)

      await expect(page.locator(`showcase-${app}-app`)).toBeVisible()
      await expect(page).toHaveURL(`${origin}/showcase/${app}`)
      await expect(page.locator(`[data-app-nav='${app}']`)).toHaveAttribute("aria-current", "page")
      expect(pageErrors).toEqual([])
    })
  }

  test("deep links survive a reload through the 404 fallback", async ({ page }) => {
    const pageErrors = collectPageErrors(page)
    const deepLink = "/showcase/relay/issues/RLY-0042?ref=shared#comments"

    await page.goto(deepLink)
    const detail = page.locator("showcase-relay-detail")
    await expect(detail.locator("[data-issue-id='RLY-0042']")).toBeVisible()
    await expect(page).toHaveURL(`${origin}${deepLink}`)

    await page.reload()
    await expect(detail.locator("[data-issue-id='RLY-0042']")).toBeVisible()
    await expect(page).toHaveURL(`${origin}${deepLink}`)

    await page.goto("/showcase/pulse")
    await expect(page.locator("showcase-pulse-app")).toBeVisible()
    await expect(page).toHaveURL(`${origin}/showcase/pulse`)
    expect(pageErrors).toEqual([])
  })

  test("a deep link to an unknown issue shows a not-found view with a way back", async ({
    page,
  }) => {
    const pageErrors = collectPageErrors(page)
    await page.goto("/showcase/relay/issues/RLY-99999")

    const detail = page.locator("showcase-relay-detail")
    await expect(detail.locator("[data-detail-missing]")).toContainText("RLY-99999 was not found")
    await detail.locator("[data-relay-back-btn]").click()
    await expect(page.locator("showcase-relay-board")).toBeVisible()
    await expect(page).toHaveURL(`${origin}/showcase/`)
    expect(pageErrors).toEqual([])
  })

  test("a restored deep link keeps its route even with an ?app= param", async ({ page }) => {
    const deepLink = "/showcase/relay/issues/RLY-0042?app=pulse#comments"
    await page.goto(deepLink)
    await expect(page.locator("showcase-relay-detail [data-issue-id='RLY-0042']")).toBeVisible()
    await expect(page).toHaveURL(`${origin}${deepLink}`)
  })

  test("an unknown hydration sub-path falls back to the hydration page", async ({ page }) => {
    const pageErrors = collectPageErrors(page)
    await page.goto("/showcase/hydration/missing")

    await expect(page).toHaveURL(`${origin}/showcase/hydration.html`)
    const bootBtn = page.locator("[data-boot-router-btn]")
    await expect(bootBtn).toBeEnabled()
    await bootBtn.click()
    await expect(page.locator("[data-hydration-proof]")).toBeVisible()
    expect(pageErrors).toEqual([])
  })

  // Pages serves hydration.html at /showcase/hydration too; the router only
  // matches the .html path, so the page has to switch to it before booting.
  test("the hydration page also works without the .html suffix", async ({ page }) => {
    const pageErrors = collectPageErrors(page)
    await page.goto("/showcase/hydration#timeline")

    await expect(page).toHaveURL(`${origin}/showcase/hydration.html#timeline`)
    await page.locator("[data-boot-router-btn]").click()
    await expect(page.locator("[data-hydration-proof]")).toHaveAttribute(
      "data-host-preserved",
      "true",
    )
    await expect(page.locator("[data-hydration-proof]")).toHaveAttribute(
      "data-snapshot-used",
      "true",
    )
    await expect(page.locator("[data-boot-router-btn]")).toHaveText("Hydrated in-place")
    await expect(page.locator("[data-hydration-route='overview']")).toHaveAttribute(
      "aria-current",
      "page",
    )

    // With a differing query string, canonicalization preserves the query and
    // #takeSnapshot() rejects the static snapshot with a real URL mismatch (#429).
    await page.goto("/showcase/hydration?ref=docs#timeline")
    await expect(page).toHaveURL(`${origin}/showcase/hydration.html?ref=docs#timeline`)
    await page.locator("[data-boot-router-btn]").click()
    await expect(page.locator("[data-hydration-proof]")).toHaveAttribute(
      "data-snapshot-used",
      "false",
    )
    await expect(page.locator("[data-hydration-proof]")).toHaveAttribute(
      "data-snapshot-mismatch",
      "url",
    )
    await expect(page.locator("[data-metric-fetches]")).toHaveText("1")
    expect(pageErrors).toEqual([])
  })

  test("the fallback ignores paths outside the app and off-site targets", async ({ page }) => {
    const response = await page.goto("/not-an-app/page")
    expect(response?.status()).toBe(404)
    await expect(page).toHaveURL(`${origin}/not-an-app/page`)

    await page.goto("/showcase/?__naos_path=%2F%2Fexample.com%2Fshowcase%2Fpulse")
    await expect(page.locator("showcase-relay-board")).toBeVisible()
    await expect(page).toHaveURL(`${origin}/showcase/`)
  })

  test("hydration header links keep working after a route change", async ({ page }) => {
    const pageErrors = collectPageErrors(page)
    await page.goto("/showcase/hydration.html")

    await page.locator("[data-boot-router-btn]").click()
    await expect(page.locator("[data-hydration-proof]")).toBeVisible()
    await page.locator("[data-hydration-route='metrics']").click()
    await expect(page.locator("showcase-hydration-metrics")).toBeVisible()
    await expect(page).toHaveURL(`${origin}/showcase/hydration/metrics`)

    const header = page.locator(".showcase-header")
    const hrefs = await header
      .locator("a")
      .evaluateAll((links) => links.map((link) => (link as HTMLAnchorElement).href))
    expect(hrefs).toEqual([
      `${origin}/showcase/`,
      `${origin}/showcase/`,
      `${origin}/showcase/?app=launchpad`,
      `${origin}/showcase/?app=pulse`,
      `${origin}/showcase/hydration.html`,
      `${origin}/playground/`,
      `${origin}/`,
    ])

    await header.getByRole("link", { name: /Launchpad/u }).click()
    await expect(page.locator("showcase-launchpad-app")).toBeVisible()
    await expect(page).toHaveURL(`${origin}/showcase/launchpad`)
    expect(pageErrors).toEqual([])
  })

  test("hydration sub-routes load directly", async ({ page }) => {
    const pageErrors = collectPageErrors(page)
    await page.goto("/showcase/hydration/checklist")

    await expect(page.locator("showcase-hydration-changelog")).toBeVisible()
    await expect(page).toHaveURL(`${origin}/showcase/hydration/checklist`)
    await expect(page.locator("[data-boot-router-btn]")).toHaveText("Router booted")
    const timeline = page.locator("[data-hydration-timeline]")
    await expect(timeline).toContainText("Loaded lazy chunk: hydration-changelog.wc")
    await expect(timeline).not.toContainText("Hover-prefetched")

    // The DSD host was replaced, so Overview must not claim an in-place upgrade.
    await page.locator("[data-hydration-route='overview']").click()
    await expect(page.locator("showcase-hydration-overview")).toBeVisible()
    await expect(page.locator("[data-hydration-proof]")).toHaveAttribute(
      "data-host-preserved",
      "false",
    )
    await expect(page.locator("[data-boot-router-btn]")).toHaveText("Router booted")
    expect(pageErrors).toEqual([])
  })

  test("static header links include the base path without JavaScript", async ({ browser }) => {
    const context = await browser.newContext({ baseURL: origin, javaScriptEnabled: false })
    const page = await context.newPage()
    await page.goto("/showcase/")

    const hrefs = await page
      .locator(".showcase-header a")
      .evaluateAll((links) => links.map((link) => link.getAttribute("href")))
    expect(hrefs).toEqual([
      "/showcase/",
      "/showcase/",
      "/showcase/?app=launchpad",
      "/showcase/?app=pulse",
      "/showcase/hydration.html",
      "/playground/",
      "/",
      "https://kerameikos.design/",
    ])
    await context.close()
  })
})
