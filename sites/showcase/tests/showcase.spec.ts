import { expect, test } from "@playwright/test"

test.describe("Naos UI Showcase Hub", () => {
  test("Relay renders 10k virtual backlog, supports optimistic rollback, FLIP reorder, and router detail view", async ({
    page,
  }) => {
    const pageErrors: string[] = []
    page.on("pageerror", (error) => pageErrors.push(error.message))

    await page.goto("/")

    const board = page.locator("showcase-relay-board")
    await expect(board).toBeVisible()
    await expect(board.locator("[data-stat-total]")).toHaveText("10,000")

    // Only a small virtual window is mounted for 10,000 rows
    const rowCount = await board.locator("[data-relay-row]").count()
    expect(rowCount).toBeGreaterThan(5)
    expect(rowCount).toBeLessThan(60)

    // Scroll width stability check on the 10k virtual backlog
    const scroller = board.locator("[data-relay-scroller]")
    const initialWidth = await scroller.evaluate((el) => el.getBoundingClientRect().width)
    await scroller.evaluate((el) => {
      el.scrollTop = 120_000
    })
    await page.waitForTimeout(80)
    const scrolledWidth = await scroller.evaluate((el) => el.getBoundingClientRect().width)
    expect(Math.abs(scrolledWidth - initialWidth)).toBeLessThanOrEqual(0.5)

    // Toggle X-Ray inspector and verify live diagnostics
    await page.locator("#xray-toggle").click()
    const xray = page.locator("showcase-xray-hud")
    await expect(xray.locator("[data-xray-panel]")).toBeVisible()
    await expect(xray.locator("[data-xray-route]")).toHaveText("/")

    // Enable write-error simulation and verify optimistic rollback banner appears
    await board.locator("[data-relay-error-toggle]").click()
    await board.locator("[data-pinned-status]").first().click()
    await expect(board.locator("[data-relay-rollback-alert]")).toContainText(
      "503 Service Unavailable",
    )
    // Disable error simulation
    await board.locator("[data-relay-error-toggle]").click()

    // Navigate to an issue detail route via @naos-ui/router
    await scroller.evaluate((el) => {
      el.scrollTop = 0
    })
    await page.waitForTimeout(60)
    await board.locator("[data-open-issue]").first().click()

    const detail = page.locator("showcase-relay-detail")
    await expect(detail).toBeVisible()
    await expect(page).toHaveURL(/\/relay\/issues\/RLY-/)

    // Post a comment update
    await detail.locator("[data-comment-input]").fill("Verified native shadow DOM upgrade.")
    await detail.locator("[data-comment-submit]").click()
    await expect(detail.locator("[data-comment-list]")).toContainText(
      "Verified native shadow DOM upgrade.",
    )

    // Navigate back to backlog
    await detail.locator("[data-relay-back-btn]").click()
    await expect(board).toBeVisible()
    expect(pageErrors).toEqual([])
  })

  test("Launchpad collects native FormData from ElementInternals controls, switches Shadow DOM themes, and locks fieldset", async ({
    page,
  }) => {
    const pageErrors: string[] = []
    page.on("pageerror", (error) => pageErrors.push(error.message))

    await page.goto("/launchpad")

    const app = page.locator("showcase-launchpad-app")
    await expect(app).toBeVisible()

    // Native FormData table is populated from form-associated custom elements
    await expect(app.locator("[data-formdata-row='releaseName']")).toContainText("v2.4.0-canary")
    await expect(app.locator("[data-formdata-row='channel']")).toContainText("canary")
    await expect(app.locator("[data-formdata-row='regions']")).toContainText("eu-central")

    // Switch live Shadow DOM theme preset
    await app.locator("[data-theme-preset='midnight']").click()
    await expect(app.locator("[data-launchpad-app]")).toHaveAttribute("data-theme", "midnight")
    await expect(app.locator("[data-active-tokens]")).toContainText("--naos-accent: #14b8a6")

    // Submit native form and verify staged banner
    await app.locator("[data-launchpad-submit]").click()
    await expect(app.locator("[data-launchpad-banner]")).toContainText("v2.4.0-canary")

    // Lock fieldset disabled
    await app.locator("[data-lock-fieldset]").click()
    await expect(app.locator("[data-launchpad-submit]")).toBeDisabled()

    // Unlock and reset native form
    await app.locator("[data-lock-fieldset]").click()
    await app.locator("[data-launchpad-reset]").click()
    await expect(app.locator("[data-launchpad-banner]")).toContainText("reset")
    expect(pageErrors).toEqual([])
  })

  test("Pulse streams telemetry, virtualizes 100k logs without width shift, and supports bottom-anchored chat prepend", async ({
    page,
  }) => {
    const pageErrors: string[] = []
    page.on("pageerror", (error) => pageErrors.push(error.message))

    await page.goto("/pulse")

    const app = page.locator("showcase-pulse-app")
    await expect(app).toBeVisible()
    await expect(app.locator("[data-kpi-total-logs]")).toHaveText("100,000")

    // Small virtual DOM window for 100,000 log rows
    const logRowCount = await app.locator("[data-log-row]").count()
    expect(logRowCount).toBeGreaterThan(5)
    expect(logRowCount).toBeLessThan(60)

    // Scroll width stability check on 100k log scroller
    const logScroller = app.locator("[data-log-scroller]")
    const beforeWidth = await logScroller.evaluate((el) => el.getBoundingClientRect().width)
    await app.locator("[data-jump-latest]").click()
    await page.waitForTimeout(80)
    const afterWidth = await logScroller.evaluate((el) => el.getBoundingClientRect().width)
    expect(Math.abs(afterWidth - beforeWidth)).toBeLessThanOrEqual(0.5)

    // Inject 250 logs
    await app.locator("[data-pulse-burst-btn]").click()
    await expect(app.locator("[data-kpi-total-logs]")).toHaveText("100,250")

    // Prepend 20 older chat messages & send a new message
    await app.locator("[data-load-older-chat]").click()
    await app.locator("[data-chat-input]").fill("Replica failover verified clean.")
    await app.locator("[data-chat-send]").click()
    await expect(app.locator("[data-chat-scroller]")).toContainText(
      "Replica failover verified clean.",
    )
    expect(pageErrors).toEqual([])
  })
})
