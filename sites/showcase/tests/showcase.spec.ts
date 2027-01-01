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

  test("Relay issue page puts the status select back when the server rejects a change", async ({
    page,
  }) => {
    await page.goto("/relay/issues/RLY-1001")
    const detail = page.locator("showcase-relay-detail")
    const select = detail.locator("[data-detail-status]")
    await expect(select).toBeVisible()
    const saved = await select.inputValue()
    const rejected = saved === "done" ? "open" : "done"

    await page.locator("#xray-toggle").click()
    await page.locator("showcase-xray-hud [data-xray-error-toggle]").click()
    await select.selectOption(rejected)

    await expect(detail.getByRole("alert")).toContainText("503 Service Unavailable")
    await expect(select).toHaveValue(saved)
  })

  test("Launchpad collects native FormData from native and form-associated controls, switches Shadow DOM themes, and locks fieldset", async ({
    page,
  }) => {
    const pageErrors: string[] = []
    page.on("pageerror", (error) => pageErrors.push(error.message))

    await page.goto("/launchpad")

    const app = page.locator("showcase-launchpad-app")
    await expect(app).toBeVisible()

    // The FormData table reads native controls and the form-associated rating alike
    await expect(app.locator("[data-formdata-row='releaseName']")).toContainText("v2.4.0-canary")
    await expect(app.locator("[data-formdata-row='channel']")).toContainText("canary")
    await expect(app.locator("[data-formdata-row='regions']")).toContainText("eu-central")
    await expect(app.locator("[data-formdata-row='confidence']")).toContainText("4")
    await expect(app.locator("[data-formdata-count]")).toHaveText("12 entries")

    // Edits show up live, from a native input and from the custom element
    const releaseName = app.getByRole("textbox", { name: "Release name" })
    await releaseName.fill("v2.4.0-canary.1")
    await app.getByRole("radio", { name: "2 of 5" }).check()
    await expect(app.locator("[data-formdata-row='releaseName']")).toContainText("v2.4.0-canary.1")
    await expect(app.locator("[data-formdata-row='confidence']")).toContainText("2")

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
    await expect(releaseName).toBeDisabled()
    await expect(app.getByRole("radio", { name: "2 of 5" })).toBeDisabled()
    await expect(app.locator("[data-formdata-count]")).toHaveText("0 entries")

    // Unlock and reset native form
    await app.locator("[data-lock-fieldset]").click()
    await app.locator("[data-launchpad-reset]").click()
    await expect(app.locator("[data-launchpad-banner]")).toContainText("reset")
    await expect(releaseName).toHaveValue("v2.4.0-canary")
    await expect(app.locator("[data-formdata-row='confidence']")).toContainText("4")
    await expect(app.locator("[data-formdata-count]")).toHaveText("12 entries")
    expect(pageErrors).toEqual([])
  })

  test("Pulse streams telemetry, virtualizes 100k logs without width shift, and supports bottom-anchored chat prepend", async ({
    page,
  }) => {
    const pageErrors: string[] = []
    page.on("pageerror", (error) => {
      // The chat renders more rows when it has measured some that are smaller than
      // its estimate. A browser reports the new ones a frame later, with this
      // message. Whether that happens here depends on the font.
      if (error.message !== "ResizeObserver loop completed with undelivered notifications.") {
        pageErrors.push(error.message)
      }
    })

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

  test("Hydration renders prerendered DSD before JS, hydrates in-place from snapshot, and lazy-loads secondary route chunks", async ({
    page,
  }) => {
    const pageErrors: string[] = []
    page.on("pageerror", (error) => pageErrors.push(error.message))

    await page.goto("/hydration.html")

    // Phase 0: Before router boot, element is NOT defined yet, but Shadow DOM is already rendered via DSD
    await expect(page.locator("[data-metric-el-status]")).toHaveText(":not(:defined)")
    await expect(page.locator("[data-metric-shadow]")).toHaveText("Active (DSD)")
    await expect(page.locator("[data-metric-chunks]")).toHaveText("0 / 3")
    await expect(page.locator("[data-metric-fetches]")).toHaveText("0")

    const preBootCheck = await page.evaluate(() => {
      const el = document.querySelector("[data-hydration-outlet] showcase-hydration-overview")
      return {
        defined: customElements.get("showcase-hydration-overview") !== undefined,
        hasShadow: Boolean(el?.shadowRoot),
        titleText:
          el?.shadowRoot?.querySelector("[data-overview-title]")?.textContent?.trim() ?? "",
      }
    })
    expect(preBootCheck.defined).toBe(false)
    expect(preBootCheck.hasShadow).toBe(true)
    expect(preBootCheck.titleText).toBe("Naos v1.2 Platform Rollout")

    // Inspect raw DSD HTML drawer
    await page.locator("[data-raw-dsd-toggle]").click()
    await expect(page.locator("[data-raw-dsd-drawer]")).toContainText(
      '<template shadowrootmode="open">',
    )

    // Phase 1: Boot router & hydrate Chunk 1 in-place from #naos-snapshot (0 client loader fetches)
    await page.locator("[data-boot-router-btn]").click()
    await expect(page.locator("[data-metric-el-status]")).toHaveText(":defined")
    await expect(page.locator("[data-metric-chunks]")).toHaveText("1 / 3")
    await expect(page.locator("[data-metric-fetches]")).toHaveText("0")

    const proof = page.locator("[data-hydration-proof]")
    await expect(proof).toBeVisible()
    await expect(proof).toHaveAttribute("data-host-preserved", "true")
    await expect(proof).toHaveAttribute("data-shadow-preserved", "true")
    await expect(proof).toHaveAttribute("data-snapshot-used", "true")

    // Hydrated Overview component is immediately interactive
    const overview = page.locator("showcase-hydration-overview")
    await expect(overview.locator("[data-overview-approvals]")).toHaveText("3")
    await overview.locator("[data-approve-btn]").click()
    await expect(overview.locator("[data-overview-approvals]")).toHaveText("4")
    await expect(overview.locator("[data-overview-status]")).toHaveText("Approved for production")

    // Phase 2: Navigate to Chunk 2 (Edge Metrics) — lazy-loaded on demand
    await page.locator("[data-hydration-route='metrics']").click()
    const metrics = page.locator("showcase-hydration-metrics")
    await expect(metrics).toBeVisible()
    await expect(page.locator("[data-metric-chunks]")).toHaveText("2 / 3")
    await expect(metrics.locator("[data-metric-row='eu-central']")).toBeVisible()

    // Phase 3: Navigate to Chunk 3 (Rollout Checklist) — lazy-loaded on demand
    await page.locator("[data-hydration-route='changelog']").click()
    const changelog = page.locator("showcase-hydration-changelog")
    await expect(changelog).toBeVisible()
    await expect(page.locator("[data-metric-chunks]")).toHaveText("3 / 3")
    await expect(changelog.locator("[data-checklist-progress]")).toHaveText("3 / 4 complete")
    await changelog.locator("[data-checklist-toggle='lazy-chunks']").click()
    await expect(changelog.locator("[data-checklist-progress]")).toHaveText("4 / 4 complete")

    // Navigate back to Overview — shared NaosResourceCache retains approval count (4)
    await page.locator("[data-hydration-route='overview']").click()
    await expect(overview.locator("[data-overview-approvals]")).toHaveText("4")
    expect(pageErrors).toEqual([])
  })

  test("Hydration also boots when opened without the .html suffix", async ({ page }) => {
    const pageErrors: string[] = []
    page.on("pageerror", (error) => pageErrors.push(error.message))

    await page.goto("/hydration")
    await expect(page).toHaveURL(/\/hydration\.html$/u)
    await page.locator("[data-boot-router-btn]").click()
    await expect(page.locator("[data-hydration-proof]")).toHaveAttribute(
      "data-snapshot-used",
      "true",
    )
    await expect(page.locator("[data-hydration-proof]")).toHaveAttribute(
      "data-snapshot-mismatch",
      "none",
    )
    await expect(page.locator("[data-boot-router-btn]")).toHaveText("Hydrated in-place")
    expect(pageErrors).toEqual([])
  })

  test("Hydration rejects a URL mismatch and falls back to the client loader (#429)", async ({
    page,
  }) => {
    const pageErrors: string[] = []
    page.on("pageerror", (error) => pageErrors.push(error.message))

    // The prerendered snapshot targets /hydration.html with no query string.
    await page.goto("/hydration.html?source=mismatch")
    await page.locator("[data-boot-router-btn]").click()

    const proof = page.locator("[data-hydration-proof]")
    await expect(proof).toBeVisible()
    await expect(proof).toHaveAttribute("data-host-preserved", "false")
    await expect(proof).toHaveAttribute("data-shadow-preserved", "false")
    await expect(proof).toHaveAttribute("data-snapshot-used", "false")
    await expect(proof).toHaveAttribute("data-snapshot-mismatch", "url")
    await expect(page.locator("[data-metric-fetches]")).toHaveText("1")
    await expect(page.locator("[data-hydration-timeline]")).toContainText(
      "Snapshot mismatch (url) — fell back to client loader",
    )

    // The freshly mounted overview component is interactive after fallback.
    const overview = page.locator("showcase-hydration-overview")
    await overview.locator("[data-approve-btn]").click()
    await expect(overview.locator("[data-overview-approvals]")).toHaveText("4")
    expect(pageErrors).toEqual([])
  })

  test("Hydration rejects an expired snapshot and falls back to the client loader (#429)", async ({
    page,
  }) => {
    const pageErrors: string[] = []
    page.on("pageerror", (error) => pageErrors.push(error.message))

    // Advance Date.now() past the build-time 30-day expiresAt without touching the HTML.
    await page.clock.setFixedTime(Date.now() + 31 * 24 * 60 * 60 * 1000)
    await page.goto("/hydration.html")
    await page.locator("[data-boot-router-btn]").click()

    const proof = page.locator("[data-hydration-proof]")
    await expect(proof).toBeVisible()
    await expect(proof).toHaveAttribute("data-snapshot-used", "false")
    await expect(proof).toHaveAttribute("data-snapshot-mismatch", "stale")
    await expect(page.locator("[data-metric-fetches]")).toHaveText("1")
    await expect(page.locator("[data-hydration-timeline]")).toContainText(
      "Snapshot mismatch (stale) — fell back to client loader",
    )
    expect(pageErrors).toEqual([])
  })

  test("stays readable with the OS in dark mode", async ({ browser }) => {
    const context = await browser.newContext({ colorScheme: "dark" })
    const page = await context.newPage()
    for (const path of ["/", "/hydration.html"]) {
      await page.goto(path)
      // The showcase is pinned to light, so the Kerameikos tokens must not
      // switch to their dark values next to the hardcoded light surfaces.
      const colors = await page.evaluate(() => {
        const header = document.querySelector(".showcase-header") ?? document.body
        return {
          ink: getComputedStyle(document.documentElement).getPropertyValue("--kr-ink").trim(),
          scheme: getComputedStyle(document.documentElement).colorScheme,
          text: getComputedStyle(header).color,
        }
      }, undefined)
      expect(colors, path).toEqual({ ink: "#0e2a4d", scheme: "light", text: "rgb(14, 42, 77)" })
    }
    await context.close()
  })
})
