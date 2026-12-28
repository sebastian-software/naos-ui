import { expect, test } from "@playwright/test"

const devOrigin = "http://127.0.0.1:4175"
const prodOrigin = "http://127.0.0.1:4185"

const viewports = [
  { height: 667, name: "narrow phone (375x667)", width: 375 },
  { height: 800, name: "desktop (1280x800)", width: 1280 },
] as const

type UpgradeWindow = Window & {
  __naosUpgrade(): Promise<unknown>
  __preDeBtn?: HTMLButtonElement | null
  __preEnBtn?: HTMLButtonElement | null
}

type RectSnapshot = {
  height: number
  width: number
  x: number
  y: number
}

for (const viewport of viewports) {
  test.describe(`localized DSD comparison production build on ${viewport.name}`, () => {
    test("stays readable and themed with scripts disabled", async ({ browser }) => {
      const context = await browser.newContext({
        javaScriptEnabled: false,
        viewport: { height: viewport.height, width: viewport.width },
      })
      const page = await context.newPage()

      try {
        await page.goto(`${prodOrigin}/demos/comparison.html`)

        const enHost = page.locator("#comparison-en")
        const deHost = page.locator("#comparison-de")

        await expect(enHost.locator("[part~='heading']")).toHaveText("Team plan comparison")
        await expect(enHost.locator("[part~='option-primary']")).toHaveText("Monthly")
        await expect(enHost.locator("[part~='option-secondary']")).toHaveText("Annual")
        await expect(enHost.locator("[part~='price']")).toHaveText("$18 / month")
        await expect(enHost.locator("[part~='summary']")).toContainText("Pay month by month")
        await expect(enHost.locator("[part~='live-status']")).toHaveText("")

        await expect(deHost.locator("[part~='heading']")).toHaveText("Tarifvergleich für Teams")
        await expect(deHost.locator("[part~='option-primary']")).toHaveText(
          "Monatliche Abrechnung mit flexibler Kündigung",
        )
        await expect(deHost.locator("[part~='option-secondary']")).toHaveText(
          "Jährliche Abrechnung mit Team-Lizenz und Vorrang-Support",
        )
        await expect(deHost.locator("[part~='price']")).toHaveText("14 € / Monat")
        await expect(deHost.locator("[part~='summary']")).toContainText("zwei Gratis-Monaten")
        await expect(deHost.locator("[part~='live-status']")).toHaveText("")

        // Outer CSS custom properties reach both shadow trees without scripts.
        await expect(enHost.locator("[part~='option-primary']")).toHaveCSS(
          "background-color",
          "rgb(15, 118, 110)",
        )
        await expect(deHost.locator("[part~='option-secondary']")).toHaveCSS(
          "background-color",
          "rgb(109, 40, 217)",
        )

        // Long German labels fit without horizontal overflow on narrow screens.
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - window.innerWidth,
        )
        expect(overflow).toBeLessThanOrEqual(1)
      } finally {
        await context.close()
      }
    })

    test("preserves node identity, focus, accessible name, and layout across delayed upgrade", async ({
      page,
    }) => {
      const pageErrors: string[] = []
      page.on("pageerror", (error) => pageErrors.push(error.message))

      await page.setViewportSize({ height: viewport.height, width: viewport.width })
      await page.goto(`${prodOrigin}/demos/comparison.html?delayUpgrade=1`)

      await expect
        .poll(() => page.evaluate(() => customElements.get("demo-plan-comparison") === undefined))
        .toBe(true)

      const enHost = page.locator("#comparison-en")
      const deHost = page.locator("#comparison-de")
      const enLog = page.locator("#comparison-en-log")
      const deLog = page.locator("#comparison-de-log")

      const preUpgrade = await page.evaluate(() => {
        const win = window as unknown as UpgradeWindow
        const en = document.getElementById("comparison-en")
        const de = document.getElementById("comparison-de")
        const enBtn = en?.shadowRoot?.querySelector<HTMLButtonElement>("[part~='option-secondary']")
        const deBtn = de?.shadowRoot?.querySelector<HTMLButtonElement>("[part~='option-primary']")
        if (!en || !de || !enBtn || !deBtn) {
          throw new Error("Expected prerendered buttons in both shadow roots")
        }
        enBtn.focus({ preventScroll: true })
        win.__preEnBtn = enBtn
        win.__preDeBtn = deBtn
        const enRect = enBtn.getBoundingClientRect()
        const deRect = deBtn.getBoundingClientRect()
        return {
          deName: deBtn.textContent?.trim() ?? "",
          deRect: {
            height: deRect.height,
            width: deRect.width,
            x: deRect.x + window.scrollX,
            y: deRect.y + window.scrollY,
          } satisfies RectSnapshot,
          enFocusedBefore: document.activeElement === en && en.shadowRoot?.activeElement === enBtn,
          enName: enBtn.textContent?.trim() ?? "",
          enPressed: enBtn.getAttribute("aria-pressed"),
          enRect: {
            height: enRect.height,
            width: enRect.width,
            x: enRect.x + window.scrollX,
            y: enRect.y + window.scrollY,
          } satisfies RectSnapshot,
        }
      })

      expect(preUpgrade.enFocusedBefore).toBe(true)
      expect(preUpgrade.enName).toBe("Annual")
      expect(preUpgrade.enPressed).toBe("false")
      expect(preUpgrade.deName).toBe("Monatliche Abrechnung mit flexibler Kündigung")

      await page.evaluate(() => (window as unknown as UpgradeWindow).__naosUpgrade())
      await expect
        .poll(() => page.evaluate(() => customElements.get("demo-plan-comparison") !== undefined))
        .toBe(true)

      const postUpgrade = await page.evaluate(() => {
        const win = window as unknown as UpgradeWindow
        const en = document.getElementById("comparison-en")
        const de = document.getElementById("comparison-de")
        const enBtn = en?.shadowRoot?.querySelector<HTMLButtonElement>("[part~='option-secondary']")
        const deBtn = de?.shadowRoot?.querySelector<HTMLButtonElement>("[part~='option-primary']")
        if (!en || !de || !enBtn || !deBtn) {
          throw new Error("Expected hydrated buttons in both shadow roots")
        }
        const enRect = enBtn.getBoundingClientRect()
        const deRect = deBtn.getBoundingClientRect()
        return {
          deButtonCount: de.shadowRoot?.querySelectorAll("button").length ?? 0,
          deName: deBtn.textContent?.trim() ?? "",
          deRect: {
            height: deRect.height,
            width: deRect.width,
            x: deRect.x + window.scrollX,
            y: deRect.y + window.scrollY,
          } satisfies RectSnapshot,
          deSameNode: deBtn === win.__preDeBtn,
          enButtonCount: en.shadowRoot?.querySelectorAll("button").length ?? 0,
          enFocusedAfter: document.activeElement === en && en.shadowRoot?.activeElement === enBtn,
          enName: enBtn.textContent?.trim() ?? "",
          enPressed: enBtn.getAttribute("aria-pressed"),
          enRect: {
            height: enRect.height,
            width: enRect.width,
            x: enRect.x + window.scrollX,
            y: enRect.y + window.scrollY,
          } satisfies RectSnapshot,
          enSameNode: enBtn === win.__preEnBtn,
        }
      })

      expect(pageErrors).toEqual([])
      expect(postUpgrade.enSameNode).toBe(true)
      expect(postUpgrade.deSameNode).toBe(true)
      expect(postUpgrade.enFocusedAfter).toBe(true)
      expect(postUpgrade.enName).toBe(preUpgrade.enName)
      expect(postUpgrade.deName).toBe(preUpgrade.deName)
      expect(postUpgrade.enPressed).toBe("false")
      expect(postUpgrade.enButtonCount).toBe(3)
      expect(postUpgrade.deButtonCount).toBe(3)

      for (const axis of ["x", "y", "width", "height"] as const) {
        expect(Math.abs(postUpgrade.enRect[axis] - preUpgrade.enRect[axis])).toBeLessThanOrEqual(
          0.5,
        )
        expect(Math.abs(postUpgrade.deRect[axis] - preUpgrade.deRect[axis])).toBeLessThanOrEqual(
          0.5,
        )
      }

      // Computed status populates after upgrade without shifting the buttons above it.
      await expect(enHost.locator("[part~='live-status']")).toHaveText("en · primary · updates: 0")
      await expect(deHost.locator("[part~='live-status']")).toHaveText(
        "de · secondary · updates: 0",
      )

      // Keyboard activation on the preserved focused button triggers one state change only.
      await page.keyboard.press("Enter")
      await expect(enHost.locator("[part~='option-secondary']")).toHaveAttribute(
        "aria-pressed",
        "true",
      )
      await expect(enHost.locator("[part~='price']")).toHaveText("$14 / month")
      await expect(enLog).toHaveAttribute("data-activations", "1")
      await expect(enLog).toHaveAttribute("data-selected", "secondary")
      await expect(enHost.locator("button")).toHaveCount(3)

      // Activating the already-selected button does not emit a duplicate action.
      await page.keyboard.press("Space")
      await expect(enLog).toHaveAttribute("data-activations", "1")

      // Instance 2 remains completely isolated.
      await expect(deLog).toHaveAttribute("data-activations", "0")
      await expect(deHost.locator("[part~='card']")).toHaveAttribute("data-locale", "de")
      await expect(deHost.locator("[part~='card']")).toHaveAttribute("data-selected", "secondary")

      // Measure short English button geometry before switching instance 1 to long German labels.
      const shortEnBox = await enHost.locator("[part~='option-secondary']").boundingBox()
      expect(shortEnBox).not.toBeNull()

      const enLocaleToggle = enHost.locator("[part~='locale-toggle']")
      await enLocaleToggle.focus()
      await page.keyboard.press("Space")

      await expect(enHost.locator("[part~='card']")).toHaveAttribute("data-locale", "de")
      await expect(enHost.locator("[part~='option-secondary']")).toHaveText(
        "Jährliche Abrechnung mit Team-Lizenz und Vorrang-Support",
      )
      await expect(enHost.locator("[part~='price']")).toHaveText("14 € / Monat")
      await expect(enLog).toHaveAttribute("data-activations", "2")
      await expect(enLog).toHaveAttribute("data-locale", "de")
      await expect(enHost.locator("button")).toHaveCount(3)
      await expect(deLog).toHaveAttribute("data-activations", "0")

      const longDeBox = await enHost.locator("[part~='option-secondary']").boundingBox()
      expect(longDeBox).not.toBeNull()
      // On narrow viewports (or wrapped columns), the long German label grows button height.
      expect(longDeBox!.height).toBeGreaterThanOrEqual(shortEnBox!.height)
      const overflowAfterLongLabel = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      )
      expect(overflowAfterLongLabel).toBeLessThanOrEqual(1)

      // Toggle selected state and locale independently on instance 2.
      await deHost.locator("[part~='option-primary']").click()
      await expect(deHost.locator("[part~='price']")).toHaveText("18 € / Monat")
      await expect(deLog).toHaveAttribute("data-activations", "1")
      await expect(deLog).toHaveAttribute("data-selected", "primary")
      await expect(enLog).toHaveAttribute("data-activations", "2")

      await deHost.locator("[part~='locale-toggle']").click()
      await expect(deHost.locator("[part~='card']")).toHaveAttribute("data-locale", "en")
      await expect(deHost.locator("[part~='option-primary']")).toHaveText("Monthly")
      await expect(deHost.locator("[part~='price']")).toHaveText("$18 / month")
      await expect(deLog).toHaveAttribute("data-activations", "2")
      await expect(deLog).toHaveAttribute("data-locale", "en")
      await expect(deHost.locator("button")).toHaveCount(3)
      await expect(enLog).toHaveAttribute("data-activations", "2")
      expect(pageErrors).toEqual([])
    })

    test("falls back cleanly to imperative remount on stale markup in production", async ({
      page,
    }) => {
      const pageErrors: string[] = []
      page.on("pageerror", (error) => pageErrors.push(error.message))

      await page.setViewportSize({ height: viewport.height, width: viewport.width })
      await page.goto(`${prodOrigin}/demos/comparison.html?delayUpgrade=1`)

      // Corrupt one hydration marker on instance 1 to simulate stale prerendered HTML,
      // while leaving instance 2 intact to verify fallback is isolated per instance.
      await page.evaluate(() => {
        const win = window as unknown as UpgradeWindow
        const en = document.getElementById("comparison-en")
        const de = document.getElementById("comparison-de")
        const enBtn = en?.shadowRoot?.querySelector<HTMLButtonElement>("[part~='option-secondary']")
        const deBtn = de?.shadowRoot?.querySelector<HTMLButtonElement>("[part~='option-primary']")
        win.__preEnBtn = enBtn ?? null
        win.__preDeBtn = deBtn ?? null
        en?.shadowRoot?.querySelector("[data-naos-node='node5']")?.removeAttribute("data-naos-node")
      })

      await page.evaluate(() => (window as unknown as UpgradeWindow).__naosUpgrade())
      await expect
        .poll(() => page.evaluate(() => customElements.get("demo-plan-comparison") !== undefined))
        .toBe(true)

      expect(pageErrors).toEqual([])

      const fallbackState = await page.evaluate(() => {
        const win = window as unknown as UpgradeWindow
        const en = document.getElementById("comparison-en")
        const de = document.getElementById("comparison-de")
        const enBtn = en?.shadowRoot?.querySelector<HTMLButtonElement>("[part~='option-secondary']")
        const deBtn = de?.shadowRoot?.querySelector<HTMLButtonElement>("[part~='option-primary']")
        return {
          deHasDsdRoot: Boolean(de?.shadowRoot?.querySelector("[data-naos-root]")),
          deSameNode: deBtn === win.__preDeBtn,
          enAdoptedSheets: en?.shadowRoot?.adoptedStyleSheets.length ?? 0,
          enButtonCount: en?.shadowRoot?.querySelectorAll("button").length ?? 0,
          enHasDsdRoot: Boolean(en?.shadowRoot?.querySelector("[data-naos-root]")),
          enSameNode: enBtn === win.__preEnBtn,
        }
      })

      expect(fallbackState.enSameNode).toBe(false)
      expect(fallbackState.enHasDsdRoot).toBe(false)
      expect(fallbackState.enAdoptedSheets).toBeGreaterThan(0)
      expect(fallbackState.enButtonCount).toBe(3)
      expect(fallbackState.deSameNode).toBe(true)
      expect(fallbackState.deHasDsdRoot).toBe(true)

      const enHost = page.locator("#comparison-en")
      const enLog = page.locator("#comparison-en-log")
      await enHost.locator("[part~='option-secondary']").click()
      await expect(enHost.locator("[part~='price']")).toHaveText("$14 / month")
      await expect(enLog).toHaveAttribute("data-activations", "1")
      expect(pageErrors).toEqual([])
    })
  })
}

test("reports a development diagnostic on deliberate version mismatch", async ({ page }) => {
  const pageErrors: string[] = []
  page.on("pageerror", (error) => pageErrors.push(error.message))

  await page.goto(`${devOrigin}/comparison.html?delayUpgrade=1`)
  await page.locator("#comparison-en").evaluate((element) => {
    element.shadowRoot?.querySelector("[data-naos-node='node5']")?.removeAttribute("data-naos-node")
  })

  await page.evaluate(() =>
    (window as unknown as UpgradeWindow).__naosUpgrade().catch(() => undefined),
  )

  await expect
    .poll(() =>
      pageErrors.some((message) =>
        message.includes("Naos hydration mismatch for <demo-plan-comparison>"),
      ),
    )
    .toBe(true)
})
