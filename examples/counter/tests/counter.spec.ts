import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { transformComponent } from "@naos-ui/compiler"
import { expect, type Page, test } from "@playwright/test"

type PrimitiveEventRecord = {
  detail: unknown
  type: string
}

type PresenceRecord = {
  endingStyle: boolean
  phase: string | null
}

declare global {
  interface Window {
    __naosPresenceObservers?: Record<string, MutationObserver>
    __naosPresenceRecords?: Record<string, PresenceRecord[]>
    __naosPrimitiveEvents?: PrimitiveEventRecord[]
    __naosProbeSecondaryMutationCount?: () => number
    __naosProbeSecondaryMutationObserver?: MutationObserver
    __naosReportedErrors?: string[]
    __naosReportedStacks?: string[]
    __naosSelectorMutationCounts?: Record<string, number>
    __naosSelectorMutationObserver?: MutationObserver
  }
}

async function expectPrimitiveEvent(page: Page, type: string, detail: unknown) {
  const expectedDetail = JSON.stringify(detail)
  await expect
    .poll(async () =>
      page.evaluate(
        ({ expectedDetail, type }) =>
          window.__naosPrimitiveEvents?.some(
            (event) => event.type === type && JSON.stringify(event.detail) === expectedDetail,
          ) ?? false,
        { expectedDetail, type },
      ),
    )
    .toBe(true)
}

async function expectPrimitiveEventType(page: Page, type: string) {
  await expect
    .poll(async () =>
      page.evaluate(
        (type) => window.__naosPrimitiveEvents?.some((event) => event.type === type) ?? false,
        type,
      ),
    )
    .toBe(true)
}

async function expectShadowFocused(locator: ReturnType<Page["locator"]>) {
  await expect
    .poll(() =>
      locator.evaluate((element) => {
        const root = element.getRootNode()
        if (root instanceof ShadowRoot) {
          return root.activeElement === element
        }
        return document.activeElement === element
      }),
    )
    .toBe(true)
}

async function activeForRowAnimationCount(locator: ReturnType<Page["locator"]>) {
  return locator.evaluate((element) => {
    const root = element.shadowRoot ?? element
    return Array.from(root.querySelectorAll("[data-probe-for-row]")).reduce(
      (count, row) =>
        count +
        row.getAnimations().filter((animation) => animation.playState !== "finished").length,
      0,
    )
  })
}

async function observePresenceAttributes(locator: ReturnType<Page["locator"]>, key: string) {
  await locator.evaluate((element, key) => {
    window.__naosPresenceObservers ??= {}
    window.__naosPresenceRecords ??= {}
    window.__naosPresenceObservers[key]?.disconnect()

    const records: PresenceRecord[] = []
    const capture = () => {
      records.push({
        endingStyle: element.hasAttribute("data-ending-style"),
        phase: element.getAttribute("data-naos-presence"),
      })
    }
    const observer = new MutationObserver(capture)
    capture()
    observer.observe(element, {
      attributeFilter: ["data-ending-style", "data-naos-presence"],
      attributes: true,
    })

    window.__naosPresenceObservers[key] = observer
    window.__naosPresenceRecords[key] = records
  }, key)
}

async function expectObservedClosingPresence(page: Page, key: string) {
  const records = await page.evaluate((key) => window.__naosPresenceRecords?.[key] ?? [], key)
  expect(records.some((record) => record.phase === "closing")).toBe(true)
  expect(records.some((record) => record.endingStyle)).toBe(true)
}

test("compiled counter renders, updates, and emits detail", async ({ page }) => {
  await page.goto("/")

  const counter = page.locator("#counter-case demo-counter")
  const button = counter.locator("button")
  await expect(counter).toHaveJSProperty("label", "Count")
  await expect(button).toHaveText("Count: 0")

  await button.click()

  await expect(button).toHaveText("Count: 1")
  await expect(page.locator("body")).toHaveAttribute("data-last-change", "1")
  await expect(page.locator("#counter-event")).toHaveText("Last counter event: 1")
})

test("compiled clx classes and style objects update native elements", async ({ page }) => {
  await page.goto("/")

  const probe = page.locator("#style-probe-case demo-style-probe")
  const chip = probe.locator("[data-style-probe-chip]")
  const meter = probe.locator("[data-style-probe-meter]")
  const readMeterStyle = () =>
    meter.evaluate((element) => ({
      level: element.style.getPropertyValue("--probe-level"),
      opacity: element.style.opacity,
    }))

  await expect(chip).toHaveClass("chip chip--idle")
  await expect.poll(readMeterStyle).toEqual({ level: "0", opacity: "" })

  await probe.locator("[data-style-probe-toggle]").click()
  await expect(chip).toHaveClass("chip chip--active")
  await expect.poll(readMeterStyle).toEqual({ level: "0", opacity: "0.5" })

  await probe.locator("[data-style-probe-raise]").click()
  await expect.poll(readMeterStyle).toEqual({ level: "1", opacity: "0.5" })

  await probe.locator("[data-style-probe-toggle]").click()
  await expect(chip).toHaveClass("chip chip--idle")
  await expect.poll(readMeterStyle).toEqual({ level: "1", opacity: "" })
})

test("inspect traces reactive values with dev-only console output", async ({ page }) => {
  const inspectLogs: string[] = []
  page.on("console", (message) => {
    if (message.text().includes("<demo-reactivity-probe> inspect(primary(), secondary())")) {
      inspectLogs.push(message.text())
    }
  })

  await page.goto("/")
  await expect.poll(() => inspectLogs.length).toBeGreaterThan(0)

  const mountLogCount = inspectLogs.length
  await page.locator("#reactivity-probe-case [data-probe-primary-button]").click()
  await expect.poll(() => inspectLogs.length).toBeGreaterThan(mountLogCount)

  // Setting the same value again must not re-fire the trace. A follow-up
  // real change provides an ordered signal: console messages arrive in
  // order, so once the "2 0" log is here, any spurious log from the
  // identical-value set would already have been recorded before it.
  const settledLogCount = inspectLogs.length
  await page.locator("#reactivity-probe-case [data-probe-equal-button]").click()
  await page.locator("#reactivity-probe-case [data-probe-primary-button]").click()
  await expect.poll(() => inspectLogs.some((log) => log.endsWith(" 2 0"))).toBe(true)
  expect(inspectLogs.length).toBe(settledLogCount + 1)
})

test("autoLayout animates reordered and added list children", async ({ page }) => {
  await page.goto("/")

  const list = page.locator("#auto-layout-list")
  const items = list.locator("li")
  await expect(items.first()).toHaveText("Alpha")
  await list.scrollIntoViewIfNeeded()

  const moveAnimationCount = await page.evaluate(async () => {
    document.querySelector<HTMLButtonElement>("#auto-layout-rotate")?.click()
    await new Promise((resolve) => setTimeout(resolve, 0))
    const list = document.querySelector("#auto-layout-list")
    return list?.getAnimations({ subtree: true }).length ?? 0
  })
  expect(moveAnimationCount).toBeGreaterThan(0)
  await expect(items.first()).toHaveText("Beta")
  await expect(items.last()).toHaveText("Alpha")

  const enterAnimationCount = await page.evaluate(async () => {
    document.querySelector<HTMLButtonElement>("#auto-layout-add")?.click()
    await new Promise((resolve) => setTimeout(resolve, 0))
    const listItems = document.querySelectorAll("#auto-layout-list li")
    return listItems[listItems.length - 1]?.getAnimations().length ?? 0
  })
  expect(enterAnimationCount).toBeGreaterThan(0)
  await expect(items.last()).toHaveText("Item 4")
})

test("autoLayout continues an interrupted move from where the row is", async ({ page }) => {
  await page.goto("/")
  const list = page.locator("#auto-layout-list")
  await expect(list.locator("li").first()).toHaveText("Alpha")
  await list.scrollIntoViewIfNeeded()

  const result = await page.evaluate(async () => {
    const list = document.querySelector("#auto-layout-list")!
    const rotate = document.querySelector<HTMLButtonElement>("#auto-layout-rotate")!
    const beta = list.querySelector("[data-auto-layout-item='beta']")!
    rotate.click()
    await new Promise((resolve) => requestAnimationFrame(resolve))
    return interruptMidFlight(beta, () => rotate.click())

    async function interruptMidFlight(row: Element, mutate: () => void) {
      const running = row.getAnimations()
      // Seek the move to 15% so the row sits between its old and new slot.
      for (const animation of running) {
        animation.currentTime = Number(animation.effect?.getTiming().duration) * 0.15
      }
      const before = row.getBoundingClientRect()
      mutate()
      // The next pass runs in a microtask after the mutation.
      await Promise.resolve()
      await Promise.resolve()
      const after = row.getBoundingClientRect()
      return {
        // Engines serialize the end keyframe differently (`translate(0px)` in
        // Firefox), so compare the matrix it parses to.
        ends: row.getAnimations().map((animation) => {
          const keyframes = (animation.effect as KeyframeEffect).getKeyframes()
          const end = String(keyframes.at(-1)?.transform)
          return new DOMMatrixReadOnly(end).isIdentity ? "identity" : end
        }),
        jump: Math.hypot(after.left - before.left, after.top - before.top),
        running: running.length,
      }
    }
  })

  expect(result.running).toBeGreaterThan(0)
  // #345: the second pass started from the previous layout rect, so the row
  // jumped toward its old slot in one frame.
  expect(result.jump).toBeLessThan(1)
  expect(result.ends).toEqual(["identity"])
})

test("autoLayout keeps DOM updates without animation under reduced motion", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" })
  await page.goto("/")

  const animationCount = await page.evaluate(async () => {
    document.querySelector<HTMLButtonElement>("#auto-layout-rotate")?.click()
    await new Promise((resolve) => setTimeout(resolve, 0))
    const list = document.querySelector("#auto-layout-list")
    return list?.getAnimations({ subtree: true }).length ?? 0
  })
  expect(animationCount).toBe(0)
  await expect(page.locator("#auto-layout-list li").first()).toHaveText("Beta")
})

test("duplicate package versions warn and keep the first registration", async ({ page }) => {
  const warnings: string[] = []
  page.on("console", (message) => {
    if (message.type() === "warning") warnings.push(message.text())
  })

  await page.goto("/")
  const firstRegistrationWon = await page.evaluate(async (conflictUrl) => {
    const registered = customElements.get("demo-counter")
    await import(conflictUrl)
    return customElements.get("demo-counter") === registered
  }, "/fixtures/version-conflict/counter.wc.tsx")

  expect(firstRegistrationWon).toBe(true)
  await expect
    .poll(() =>
      warnings.some(
        (warning) =>
          warning.includes("<demo-counter>") &&
          warning.includes("@naos-ui/example-counter@0.0.0") &&
          warning.includes("attempted: @naos-ui/example-counter@999.0.0") &&
          warning.includes("the first registration wins"),
      ),
    )
    .toBe(true)
})

test("compiled reactive output batches and gates DOM updates", async ({ page }) => {
  await page.goto("/")

  const probe = page.locator("#reactivity-probe-case demo-reactivity-probe")
  const primary = probe.locator("[data-probe-primary]")
  const secondary = probe.locator("[data-probe-secondary]")
  const primaryButton = probe.locator("[data-probe-primary-button]")
  const equalButton = probe.locator("[data-probe-equal-button]")
  const secondaryButton = probe.locator("[data-probe-secondary-button]")
  const batchButton = probe.locator("[data-probe-batch-button]")
  const flushButton = probe.locator("[data-probe-flush-button]")
  const body = page.locator("body")

  await expect(primary).toHaveText("0")
  await expect(secondary).toHaveText("0")
  await expect(body).toHaveAttribute("data-probe-effect-runs", "1")

  await equalButton.click()
  await expect(primary).toHaveText("0")
  await expect(body).toHaveAttribute("data-probe-effect-runs", "1")

  await probe.evaluate((element) => {
    const root = element.shadowRoot ?? element
    const target = root.querySelector("[data-probe-secondary]")
    if (!target) throw new Error("Missing secondary probe target.")
    let mutations = 0
    window.__naosProbeSecondaryMutationObserver?.disconnect()
    const observer = new MutationObserver(() => {
      mutations += 1
    })
    observer.observe(target, {
      characterData: true,
      childList: true,
      subtree: true,
    })
    window.__naosProbeSecondaryMutationCount = () => mutations
    window.__naosProbeSecondaryMutationObserver = observer
  })

  await secondaryButton.click()
  await expect(secondary).toHaveText("1")
  await expect(body).toHaveAttribute("data-probe-effect-runs", "1")
  const secondaryMutationsAfterSecondaryClick = await page.evaluate(
    () => window.__naosProbeSecondaryMutationCount?.() ?? -1,
  )

  await primaryButton.click()
  await expect(primary).toHaveText("1")
  await expect(body).toHaveAttribute("data-probe-effect-runs", "2")
  await expect
    .poll(() => page.evaluate(() => window.__naosProbeSecondaryMutationCount?.() ?? -1))
    .toBe(secondaryMutationsAfterSecondaryClick)

  await batchButton.click()
  await expect(primary).toHaveText("3")
  await expect(body).toHaveAttribute("data-probe-effect-runs", "3")

  await flushButton.click()
  await expect(primary).toHaveText("4")
  await expect(body).toHaveAttribute("data-probe-before-flush", "3")
  await expect(body).toHaveAttribute("data-probe-after-flush", "4")
  await expect(body).toHaveAttribute("data-probe-effect-runs", "4")
})

test("compiled effects restart after re-append and keyed-list moves", async ({ page }) => {
  await page.goto("/")

  const host = page.locator("#effect-lifecycle-case demo-effect-lifecycle-list")
  const items = host.locator("demo-effect-lifecycle-item")
  const body = page.locator("body")

  await expect(items).toHaveCount(2)
  await expect(body).toHaveAttribute("data-lifecycle-runs-a", "1")
  await expect(body).toHaveAttribute("data-lifecycle-runs-b", "1")
  const firstA = await items.filter({ hasText: "a" }).elementHandle()
  const firstB = await items.filter({ hasText: "b" }).elementHandle()
  if (!firstA || !firstB) throw new Error("Missing lifecycle fixture items.")

  await host.evaluate((element) => {
    const parent = element.parentNode
    if (!parent) throw new Error("Missing lifecycle fixture parent.")
    element.remove()
    parent.appendChild(element)
  })

  await expect(body).toHaveAttribute("data-lifecycle-cleanups-a", "1")
  await expect(body).toHaveAttribute("data-lifecycle-cleanups-b", "1")
  await expect(body).toHaveAttribute("data-lifecycle-runs-a", "2")
  await expect(body).toHaveAttribute("data-lifecycle-runs-b", "2")

  await page.evaluate(() => {
    window.dispatchEvent(new CustomEvent("naos-lifecycle-probe", { detail: "a" }))
    window.dispatchEvent(new CustomEvent("naos-lifecycle-probe", { detail: "b" }))
  })
  await expect(body).toHaveAttribute("data-lifecycle-hits-a", "1")
  await expect(body).toHaveAttribute("data-lifecycle-hits-b", "1")

  const runsBeforeReorder = await page.evaluate(() => ({
    a: Number(document.body.getAttribute("data-lifecycle-runs-a")),
    b: Number(document.body.getAttribute("data-lifecycle-runs-b")),
  }))
  await host.locator("[data-lifecycle-reorder]").click()
  await expect(items).toHaveText(["b", "a"])
  expect(await items.nth(1).evaluate((element, previous) => element === previous, firstA)).toBe(
    true,
  )
  expect(await items.nth(0).evaluate((element, previous) => element === previous, firstB)).toBe(
    true,
  )
  await expect
    .poll(() =>
      page.evaluate((previous) => {
        const a = Number(document.body.getAttribute("data-lifecycle-runs-a"))
        const b = Number(document.body.getAttribute("data-lifecycle-runs-b"))
        return a > previous.a || b > previous.b
      }, runsBeforeReorder),
    )
    .toBe(true)

  await page.evaluate(() => {
    window.dispatchEvent(new CustomEvent("naos-lifecycle-probe", { detail: "a" }))
    window.dispatchEvent(new CustomEvent("naos-lifecycle-probe", { detail: "b" }))
  })
  await expect(body).toHaveAttribute("data-lifecycle-hits-a", "2")
  await expect(body).toHaveAttribute("data-lifecycle-hits-b", "2")

  await firstA.dispose()
  await firstB.dispose()
})

test("compiled async lifecycle signals abort stale work", async ({ page }) => {
  await page.goto("/")

  const probe = page.locator("#reactivity-probe-case demo-reactivity-probe")
  const primary = probe.locator("[data-probe-primary]")
  const primaryButton = probe.locator("[data-probe-primary-button]")
  const eventSignalButton = probe.locator("[data-probe-event-signal-button]")
  const updateSignalButton = probe.locator("[data-probe-update-signal-button]")
  const body = page.locator("body")

  await eventSignalButton.click()
  await eventSignalButton.click()
  await expect(body).toHaveAttribute("data-probe-event-abort-count", "1")
  await expect
    .poll(() => page.evaluate(() => document.body.dataset.probeEventCompletedRun))
    .toBe("2")
  await expect(body).toHaveAttribute("data-probe-event-signal-aborted", "false")

  await updateSignalButton.click()
  await expect(primary).toHaveText("1")
  await expect(body).toHaveAttribute("data-probe-update-signal-aborted", "false")
  await expect(body).toHaveAttribute("data-probe-queued-task-primary", "1")

  await primaryButton.click()
  await expect(primary).toHaveText("2")
  await expect(body).toHaveAttribute("data-probe-update-abort-count", "1")
})

test("compiled update errors settle awaiters and recover", async ({ page }) => {
  await page.addInitScript(() => {
    window.__naosReportedErrors = []
    window.__naosReportedStacks = []
    Object.defineProperty(globalThis, "reportError", {
      configurable: true,
      value: (error: unknown) => {
        window.__naosReportedErrors?.push(error instanceof Error ? error.message : String(error))
        window.__naosReportedStacks?.push(error instanceof Error ? (error.stack ?? "") : "")
      },
    })
  })
  await page.goto("/")

  const probe = page.locator("#reactivity-probe-case demo-reactivity-probe")
  const primary = probe.locator("[data-probe-primary]")
  const body = page.locator("body")
  await probe.evaluate((element) => {
    element.addEventListener("naos-error", (event) => {
      const error = (event as CustomEvent<{ error: unknown }>).detail.error
      document.body.dataset.probeErrorEvent = error instanceof Error ? error.message : String(error)
    })
  })

  await probe.locator("[data-probe-error-button]").click()
  await expect(body).toHaveAttribute("data-probe-error-update-settled", "true")
  await expect(body).toHaveAttribute("data-probe-error-queued-task", "true")
  await expect(body).toHaveAttribute(
    "data-probe-error-event",
    "intentional lifecycle probe failure",
  )
  await expect
    .poll(() => page.evaluate(() => window.__naosReportedErrors ?? []))
    .toContain("intentional lifecycle probe failure")
  const mappedErrorLine = await page.evaluate(async () => {
    const stack = window.__naosReportedStacks?.[0] ?? ""
    const frame = /reactivity-probe\.wc\.tsx:(\d+):(\d+)/.exec(stack)
    if (!frame) throw new Error(`Missing generated probe frame: ${stack}`)
    const generatedLine = Number(frame[1]) - 1
    const generatedColumn = Number(frame[2]) - 1
    const transformed = await fetch("/src/reactivity-probe.wc.tsx").then((response) =>
      response.text(),
    )
    const inlineMap = /sourceMappingURL=data:application\/json;base64,([^\s]+)/.exec(transformed)
    if (!inlineMap) throw new Error("Missing inline source map from Vite.")
    const encodedMap = inlineMap[1]
    if (!encodedMap) throw new Error("Missing inline source map payload.")
    const map = JSON.parse(atob(encodedMap)) as { mappings: string }
    let originalLine = 0
    let originalColumn = 0
    let originalSource = 0
    let mappedLine = -1
    const decode = (segment: string) => {
      const values: number[] = []
      let value = 0
      let shift = 0
      for (const character of segment) {
        const digit = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/".indexOf(
          character,
        )
        value |= (digit & 31) << shift
        if ((digit & 32) !== 0) {
          shift += 5
          continue
        }
        const negative = (value & 1) === 1
        values.push(negative ? -(value >> 1) : value >> 1)
        value = 0
        shift = 0
      }
      return values
    }
    for (const [line, encodedLine] of map.mappings.split(";").entries()) {
      let mappedGeneratedColumn = 0
      for (const segment of encodedLine.split(",").filter(Boolean)) {
        const values = decode(segment)
        mappedGeneratedColumn += values[0] ?? 0
        if (values.length < 4) continue
        originalSource += values[1] ?? 0
        originalLine += values[2] ?? 0
        originalColumn += values[3] ?? 0
        if (line === generatedLine && mappedGeneratedColumn <= generatedColumn) {
          mappedLine = originalLine + 1
        }
      }
      if (line >= generatedLine) break
    }
    return { mappedLine, originalColumn, originalSource }
  })
  expect(mappedErrorLine.mappedLine).toBe(18)

  await probe.locator("[data-probe-recover-button]").click()
  await expect(primary).toHaveText("1")
})

test("compiled event helpers preserve native listener options", async ({ page }) => {
  await page.goto("/")

  const button = page.locator("#reactivity-probe-case [data-probe-event-options-button]")
  const body = page.locator("body")

  await button.click()
  await expect(body).toHaveAttribute("data-probe-event-options-order", "capture,bubble")
  await expect(body).toHaveAttribute("data-probe-passive-default-prevented", "false")

  await button.click()
  await expect(body).toHaveAttribute("data-probe-event-options-order", "capture,bubble,bubble")
})

test("compiled list reconcilers preserve keyed and indexed row nodes", async ({ page }) => {
  await page.goto("/")

  const probe = page.locator("#list-reconciler-probe-case demo-list-reconciler-probe")
  const forRows = probe.locator("[data-probe-for-row]")
  const indexRows = probe.locator("[data-probe-index-row]")

  await expect(forRows).toHaveText(["Alpha", "Beta"])
  await expect(forRows.nth(0)).toHaveAttribute("data-selected", "yes")
  await expect(forRows.nth(1)).toHaveAttribute("data-selected", "no")
  const alphaRow = await forRows.nth(0).elementHandle()
  if (!alphaRow) throw new Error("Missing initial Alpha row.")

  await probe.locator("[data-probe-for-reorder]").click()
  expect(await activeForRowAnimationCount(probe)).toBeGreaterThan(0)
  await expect(forRows).toHaveText(["Beta", "Alpha", "Gamma"])
  await expect(forRows.nth(1)).toHaveAttribute("data-index", "1")
  expect(await forRows.nth(1).evaluate((element, previous) => element === previous, alphaRow)).toBe(
    true,
  )
  await forRows.nth(1).click()
  await expect(page.locator("body")).toHaveAttribute("data-probe-for-clicked", "a")

  await probe.evaluate((element) => {
    const root = element.shadowRoot ?? element
    const list = root.querySelector("[data-probe-for-list]")
    if (!list) throw new Error("Missing keyed selector probe list.")
    const counts: Record<string, number> = {}
    for (const row of root.querySelectorAll("[data-probe-for-row]")) {
      const id = row.getAttribute("data-id")
      if (id) counts[id] = 0
    }
    window.__naosSelectorMutationObserver?.disconnect()
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        if (!(record.target instanceof Element)) continue
        const id = record.target.getAttribute("data-id")
        if (!id) continue
        counts[id] = (counts[id] ?? 0) + 1
      }
    })
    observer.observe(list, {
      attributeFilter: ["aria-selected", "data-selected"],
      attributes: true,
      subtree: true,
    })
    window.__naosSelectorMutationCounts = counts
    window.__naosSelectorMutationObserver = observer
  })

  await forRows.nth(2).click()
  await expect(forRows.nth(1)).toHaveAttribute("data-selected", "no")
  await expect(forRows.nth(2)).toHaveAttribute("data-selected", "yes")
  await expect(page.locator("body")).toHaveAttribute("data-probe-for-clicked", "c")
  const selectorMutationCounts = await page.evaluate(
    () => window.__naosSelectorMutationCounts ?? {},
  )
  expect(selectorMutationCounts.a).toBeGreaterThan(0)
  expect(selectorMutationCounts.b).toBe(0)
  expect(selectorMutationCounts.c).toBeGreaterThan(0)
  await alphaRow.dispose()

  await expect(indexRows.nth(0)).toHaveValue("Alpha")
  await expect(indexRows.nth(1)).toHaveValue("Beta")
  const firstInput = await indexRows.nth(0).elementHandle()
  if (!firstInput) throw new Error("Missing initial indexed input.")

  await indexRows.nth(0).focus()
  await indexRows.nth(0).fill("Alpine")
  await expectShadowFocused(indexRows.nth(0))
  await expect(indexRows.nth(0)).toHaveValue("Alpine")
  expect(
    await indexRows.nth(0).evaluate((element, previous) => element === previous, firstInput),
  ).toBe(true)

  await probe.locator("[data-probe-index-replace]").click()
  await expect(indexRows.nth(0)).toHaveValue("Gamma")
  expect(
    await indexRows.nth(0).evaluate((element, previous) => element === previous, firstInput),
  ).toBe(true)
  await firstInput.dispose()
})

test("compiled keyed For FLIP continues an interrupted reorder from where the row is", async ({
  page,
}) => {
  await page.goto("/")
  const probe = page.locator("#list-reconciler-probe-case demo-list-reconciler-probe")
  await expect(probe.locator("[data-probe-for-row]").first()).toHaveText("Alpha")
  await probe.scrollIntoViewIfNeeded()

  const result = await probe.evaluate(async (element) => {
    const root = element.shadowRoot ?? element
    const reorder = root.querySelector<HTMLButtonElement>("[data-probe-for-reorder]")!
    // Beta, Alpha, Gamma; the second click swaps Alpha back mid-flight.
    reorder.click()
    await new Promise((resolve) => requestAnimationFrame(resolve))
    const alpha = root.querySelector("[data-probe-for-row][data-id='a']")!
    return interruptMidFlight(alpha, () => reorder.click())

    async function interruptMidFlight(row: Element, mutate: () => void) {
      const running = row.getAnimations()
      for (const animation of running) {
        animation.currentTime = Number(animation.effect?.getTiming().duration) * 0.15
      }
      const before = row.getBoundingClientRect()
      mutate()
      // The update pass and its FLIP run in a microtask after the state write.
      await Promise.resolve()
      await Promise.resolve()
      const after = row.getBoundingClientRect()
      return {
        // Engines serialize the end keyframe differently (`translate(0px)` in
        // Firefox), so compare the matrix it parses to.
        ends: row.getAnimations().map((animation) => {
          const keyframes = (animation.effect as KeyframeEffect).getKeyframes()
          const end = String(keyframes.at(-1)?.transform)
          return new DOMMatrixReadOnly(end).isIdentity ? "identity" : end
        }),
        jump: Math.hypot(after.left - before.left, after.top - before.top),
        running: running.length,
      }
    }
  })

  expect(result.running).toBeGreaterThan(0)
  expect(result.jump).toBeLessThan(1)
  expect(result.ends).toEqual(["identity"])
})

test("compiled keyed For FLIP respects reduced motion", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" })
  await page.goto("/")

  const probe = page.locator("#list-reconciler-probe-case demo-list-reconciler-probe")
  const forRows = probe.locator("[data-probe-for-row]")

  await probe.locator("[data-probe-for-reorder]").click()
  await expect(forRows).toHaveText(["Beta", "Alpha", "Gamma"])
  expect(await activeForRowAnimationCount(probe)).toBe(0)
})

test("compiled toggle renders primitive contracts and control flow", async ({ page }) => {
  await page.goto("/")

  const toggle = page.locator("#toggle-case demo-toggle")
  const button = toggle.locator("button")

  await expect(toggle).toHaveAttribute("data-effect", "mounted")
  await expect(button).toHaveAttribute("part", "root control")
  await expect(button).toHaveAttribute("data-state", "off")
  await expect(button).toHaveAttribute("aria-pressed", "false")
  await expect(button.locator("[part~='label']")).toHaveText("Power")
  await expect(button.locator("[part~='indicator']")).toContainText(["Off", "Idle"])

  await button.click()

  await expect(button).toHaveAttribute("data-state", "on")
  await expect(button).toHaveAttribute("aria-pressed", "true")
  await expect(button.locator("[part~='indicator']")).toContainText(["On", "Pressed", "Active"])
  await expect(page.locator("body")).toHaveAttribute("data-last-toggle", "true")
  await expect(page.locator("#toggle-event")).toHaveText("Last toggle event: true")
})

test("compiled toolbar composes nested PascalCase components", async ({ page }) => {
  await page.goto("/")

  const toolbar = page.locator("#composition-case demo-toolbar")
  const counterButton = toolbar.locator("demo-counter button")
  const toggleButton = toolbar.locator("demo-toggle button")

  await expect(toolbar).toHaveJSProperty("label", "Composed controls")
  await expect(toolbar.locator("[part~='label']").first()).toHaveText("Composed controls")
  await expect(counterButton).toHaveText("Nested count: 0")
  await expect(toggleButton).toHaveAttribute("data-state", "off")

  await counterButton.click()
  await toggleButton.click()

  await expect(counterButton).toHaveText("Nested count: 1")
  await expect(toggleButton).toHaveAttribute("data-state", "on")
  await expect(page.locator("body")).toHaveAttribute("data-last-change", "1")
  await expect(page.locator("body")).toHaveAttribute("data-last-toggle", "true")
})

test("compiled elements accept host-provided css custom properties", async ({ page }) => {
  await page.goto("/")

  const counter = page.locator("#theme-case demo-counter")
  const toggle = page.locator("#theme-case demo-toggle")

  await expect(counter.locator("button")).toHaveCSS("background-color", "rgb(245, 243, 255)")
  await expect(counter.locator("button")).toHaveCSS("color", "rgb(46, 16, 101)")
  await expect(toggle.locator("button")).toHaveCSS("background-color", "rgb(240, 253, 250)")
  await toggle.locator("button").click()
  await expect(toggle.locator("button")).toHaveCSS("background-color", "rgb(204, 251, 241)")
})

test("compiled instances share one constructable stylesheet without per-instance style nodes", async ({
  page,
}) => {
  // The index page is client-side mounted. DSD-hydrated instances keep the
  // template <style> fallback instead of adopting the shared sheet, so the
  // existingSharesSheet assertion must not move to a prerendered page.
  await page.goto("/")

  const probe = await page.evaluate(() => {
    const first = document.createElement("demo-counter")
    const second = document.createElement("demo-counter")
    document.body.append(first, second)
    const firstSheets = first.shadowRoot?.adoptedStyleSheets ?? []
    const secondSheets = second.shadowRoot?.adoptedStyleSheets ?? []
    const existing = document.querySelector("#counter-case demo-counter")
    const result = {
      existingSharesSheet: existing?.shadowRoot?.adoptedStyleSheets[0] === firstSheets[0],
      sheetCounts: [firstSheets.length, secondSheets.length],
      sheetsShared: firstSheets[0] !== undefined && firstSheets[0] === secondSheets[0],
      styleNodeCounts: [
        first.shadowRoot?.querySelectorAll("style").length,
        second.shadowRoot?.querySelectorAll("style").length,
      ],
    }
    first.remove()
    second.remove()
    return result
  })

  expect(probe.sheetsShared).toBe(true)
  expect(probe.existingSharesSheet).toBe(true)
  expect(probe.sheetCounts).toEqual([1, 1])
  expect(probe.styleNodeCounts).toEqual([0, 0])
})

test("router package mounts Custom Element routes from normal anchors", async ({ page }) => {
  await page.goto("/")

  const section = page.locator("#router-case")
  const outlet = section.locator("#router-outlet")
  const homeLink = section.locator("[data-router-to='/']")
  const productLink = section.locator("[data-router-to='/products/:id']")
  const settingsLink = section.locator("[data-router-to='/settings']")
  const missingLink = section.locator("[data-router-to='/missing']")
  const eventOutput = section.locator("#router-event")

  await expect(outlet.locator("router-home-view")).toContainText("Router home")
  await expect(homeLink).toHaveAttribute("data-active", "")
  await expect(homeLink).toHaveAttribute("aria-current", "page")

  await productLink.click()

  await expect(page).toHaveURL(/\/products\/42\?tab=details$/u)
  const productView = outlet.locator("router-product-view")
  await expect(productView).toHaveAttribute("data-product-id", "42")
  await expect(productView).toHaveJSProperty("productId", "42")
  await expect(productView).toContainText("Product 42")
  await expect(productView).toContainText("Search tab: details")
  await expect(productView).toContainText("Loader data: 18 units ready")
  await expect(productView.locator("[data-router-action-result]")).toHaveText("Action result: none")
  await expect(productLink).toHaveAttribute("data-active", "")
  await expect(page.locator("body")).toHaveAttribute(
    "data-last-router-route",
    "/products/42?tab=details",
  )
  await expect(eventOutput).toHaveText("Last router route: /products/42?tab=details")

  await productView.locator("input[name='note']").fill("Ship faster")
  await productView.getByRole("button", { name: "Save note" }).click()

  await expect(productView.locator("[data-router-action-result]")).toHaveText(
    "Action result: saved Ship faster",
  )
  await expect(page.locator("body")).toHaveAttribute("data-last-router-action", "Ship faster")
  await expect(eventOutput).toHaveText("Last router action: Ship faster")

  await settingsLink.click()

  await expect(page).toHaveURL(/\/settings$/u)
  await expect(outlet.locator("router-settings-view")).toContainText("Router settings")
  await expect(settingsLink).toHaveAttribute("data-active", "")

  await missingLink.click()

  await expect(page).toHaveURL(/\/missing$/u)
  await expect(outlet.locator("router-not-found-view")).toContainText("Route not found")
  await expect(missingLink).toHaveAttribute("data-active", "")

  await homeLink.click()

  await expect(page).toHaveURL(/\/$/u)
  await expect(outlet.locator("router-home-view")).toContainText("Router home")
})

test("router hover prefetch warms loader data without committing UI", async ({ page }) => {
  await page.goto("/")

  const section = page.locator("#router-case")
  const outlet = section.locator("#router-outlet")
  const productLink = section.locator("[data-router-to='/products/:id']")
  const settingsLink = section.locator("[data-router-to='/settings']")

  await expect(outlet.locator("router-home-view")).toContainText("Router home")

  await productLink.hover()
  await expect(page.locator("body")).toHaveAttribute("data-router-loader-runs", "1")
  await expect(outlet.locator("router-home-view")).toContainText("Router home")
  await expect(page).toHaveURL(/\/$/u)

  await productLink.click()
  await expect(outlet.locator("router-product-view")).toContainText("Loader data: 18 units ready")
  await expect(page.locator("body")).toHaveAttribute("data-router-loader-runs", "1")

  // The settings anchor opts into View Transitions; browsers without the API
  // (or with reduced motion) must still navigate normally.
  await settingsLink.click()
  await expect(page).toHaveURL(/\/settings$/u)
  await expect(outlet.locator("router-settings-view")).toContainText("Router settings")
})

test("form actions enhance native forms with pending, error, and validation fallback", async ({
  page,
}) => {
  await page.goto("/")

  const form = page.locator("#actions-case demo-note-form form")
  const input = form.locator("input[name='note']")
  const saveButton = form.locator("button")
  const noteCount = form.locator("[data-note-count]")

  await expect(noteCount).toHaveText("0")

  // Empty required input: native constraint validation blocks the submit and
  // the reducer never runs.
  await saveButton.click()
  await expect(noteCount).toHaveText("0")
  await expect(page).toHaveURL(/\/$/u)

  await input.fill("first note")
  await saveButton.click()
  await expect(form).toHaveAttribute("data-pending", "true")
  await expect(noteCount).toHaveText("1")
  await expect(form).toHaveAttribute("data-pending", "false")
  await expect(form).toHaveAttribute("data-failed", "false")
  await expect(page).toHaveURL(/\/$/u)

  // A rejected reducer reports through error() and keeps the committed state.
  await input.fill("boom")
  await saveButton.click()
  await expect(form).toHaveAttribute("data-failed", "true")
  await expect(noteCount).toHaveText("1")

  await input.fill("second note")
  await saveButton.click()
  await expect(noteCount).toHaveText("2")
  await expect(form).toHaveAttribute("data-failed", "false")
})

test("router nested routes reuse the parent layout and apply route metadata", async ({ page }) => {
  await page.goto("/")

  const section = page.locator("#router-case")
  const outlet = section.locator("#router-outlet")
  const settingsLink = section.locator("[data-router-to='/settings']")
  const appearanceLink = section.locator("[data-router-child-to='/settings/appearance']")

  await settingsLink.click()
  await expect(page).toHaveURL(/\/settings$/u)
  const layout = outlet.locator("router-settings-view")
  await expect(layout).toContainText("Router settings")
  await expect(layout.locator("[data-settings-child='home']")).toBeVisible()

  // Tag the layout element so we can prove it survives the child navigation.
  await layout.evaluate((element) => {
    element.setAttribute("data-layout-probe", "kept")
  })

  await appearanceLink.click()
  await expect(page).toHaveURL(/\/settings\/appearance$/u)
  await expect(layout).toHaveAttribute("data-layout-probe", "kept")
  await expect(layout.locator("[data-settings-child='appearance']")).toBeVisible()
  await expect(layout.locator("[data-settings-child='home']")).toHaveCount(0)
  await expect(page).toHaveTitle("Appearance - Naos demos")
  await expect(
    page.locator("head meta[name='description'][data-naos-router-meta]"),
  ).toHaveAttribute("content", "Naos router demo settings")
  await expect(
    page.locator("head meta[name='naos-demo-section'][data-naos-router-meta]"),
  ).toHaveAttribute("content", "appearance")

  await settingsLink.click()
  await expect(page).toHaveURL(/\/settings$/u)
  await expect(layout).toHaveAttribute("data-layout-probe", "kept")
  await expect(layout.locator("[data-settings-child='home']")).toBeVisible()
  await expect(page.locator("head meta[name='naos-demo-section']")).toHaveCount(0)
})

test("compiled design-system primitives expose native contracts", async ({ page }) => {
  await page.goto("/")

  const disclosure = page.locator("#primitive-suite-case demo-disclosure")
  const disclosureRoot = disclosure.locator("section")
  const disclosureButton = disclosure.locator("button")

  await expect(disclosureRoot).toHaveAttribute("part", "root")
  await expect(disclosureRoot).toHaveAttribute("data-state", "closed")
  await expect(disclosureButton).toHaveAttribute("part", "trigger")
  await expect(disclosureButton).toHaveAttribute("aria-expanded", "false")
  await expect(disclosureButton).toContainText("Deployment settings")
  await expect(disclosure.locator("[slot='summary']")).toHaveText("Production")

  await disclosureButton.click()

  await expect(disclosureRoot).toHaveAttribute("data-state", "open")
  await expect(disclosureButton).toHaveAttribute("aria-expanded", "true")
  await expect(disclosure.locator("[part~='panel']")).toBeVisible()
  await expect(disclosure).toContainText("Publish native Custom Elements")
  await expect(page.locator("body")).toHaveAttribute("data-last-disclosure", "true")
  await expect(page.locator("#disclosure-event")).toHaveText("Last disclosure event: true")

  const field = page.locator("#primitive-suite-case demo-field")
  const fieldRoot = field.locator("label")
  const input = field.locator("input")
  const fieldAction = field.locator("button")

  await expect(fieldRoot).toHaveAttribute("part", "root")
  await expect(fieldRoot).toHaveAttribute("data-state", "valid")
  await expect(field.locator("[part~='label']")).toHaveText("Package scope")
  await expect(field.locator("[part~='hint']")).toBeVisible()
  await expect(field).toContainText("Used by generated package names")
  await expect(field.locator("[part~='status']")).toHaveText("Ready: @naos-ui")
  await expect(input).toHaveAttribute("aria-invalid", "false")
  await expect(input).toHaveValue("@naos-ui")
  await expect(input).toHaveCSS("border-color", "rgb(15, 118, 110)")
  await expect(fieldAction).toHaveAttribute("part", "action")

  await fieldAction.click()

  await expect(field.locator("[part~='status']")).toHaveText("Ready: @naos-ui/labs")
  await expect(input).toHaveValue("@naos-ui/labs")
  await expect(page.locator("body")).toHaveAttribute("data-last-field", "@naos-ui/labs")
  await expect(page.locator("#field-event")).toHaveText("Last field event: @naos-ui/labs")
})

test("packaged primitives render and dispatch package events", async ({ page }) => {
  // This cross-component smoke test drives the full gallery in a single browser session.
  test.slow()
  await page.goto("/")
  await page.evaluate(() => {
    window.__naosPrimitiveEvents = []
    for (const type of [
      "naos-cancel",
      "naos-change",
      "naos-create",
      "naos-edit-change",
      "naos-open-change",
      "naos-press",
      "naos-select",
      "naos-status-change",
      "naos-submit",
    ]) {
      document.addEventListener(type, (event) => {
        if (event instanceof CustomEvent) {
          window.__naosPrimitiveEvents?.push({ detail: event.detail, type })
        }
      })
    }
  })

  const section = page.locator("#primitive-package-case")
  const checkbox = section.locator("naos-checkbox")
  const checkboxButton = checkbox.locator("button")
  const toggle = section.locator("naos-toggle")
  const toggleButton = toggle.locator("button")
  const switchControl = section.locator("naos-switch")
  const switchTrack = switchControl.locator("[part~='track']")
  const primaryButton = section.locator("naos-button[variant='primary']")
  const radioGroup = section.locator("naos-radio-group")
  const radios = radioGroup.locator("naos-radio")
  const toggleGroup = section.locator("naos-toggle-group")
  const toggleItems = toggleGroup.locator("naos-toggle-item")
  const segmentedControl = section.locator("naos-segmented-control")
  const segments = segmentedControl.locator("naos-segmented-item")
  const select = section.locator("naos-select")
  const selectTrigger = select.locator("button")
  const selectItems = select.locator("naos-select-item")
  const selectContent = select.locator("[part~='content']")
  const listbox = section.locator("naos-listbox")
  const listboxContent = listbox.locator("[role='listbox']")
  const listboxItems = listbox.locator("naos-listbox-item")
  const combobox = section.locator("naos-combobox")
  const comboboxInput = combobox.locator("input")
  const comboboxTrigger = combobox.locator("button")
  const comboboxContent = combobox.locator("[part~='content']")
  const comboboxItems = combobox.locator("naos-combobox-item")
  const numberInput = section.locator("naos-number-input")
  const numberInputField = numberInput.locator("[part~='input']")
  const numberInputDecrement = numberInput.locator("[part~='decrement']")
  const numberInputIncrement = numberInput.locator("[part~='increment']")
  const pinInput = section.locator("naos-pin-input")
  const pinInputRoot = pinInput.locator("[part~='root']")
  const pinInputFields = pinInput.locator("[part~='input']")
  const tagsInput = section.locator("naos-tags-input")
  const tagsInputRoot = tagsInput.locator("[part~='root']")
  const tagsInputField = tagsInput.locator("[part~='input']")
  const tagItems = tagsInput.locator("[part~='item-preview']")
  const tagDeleteTriggers = tagsInput.locator("[part~='item-delete']")
  const fileUpload = section.locator("naos-file-upload")
  const fileUploadRoot = fileUpload.locator("[part~='root']")
  const fileUploadDropzone = fileUpload.locator("[part~='dropzone']")
  const fileUploadInput = fileUpload.locator("[part~='input']")
  const fileUploadItems = fileUpload.locator("[part~='item']")
  const fileUploadClear = fileUpload.locator("[part~='clear']")
  const datePicker = section.locator("naos-date-picker")
  const datePickerRoot = datePicker.locator("[part~='root']")
  const datePickerInput = datePicker.locator("[part~='input']")
  const datePickerTrigger = datePicker.locator("[part~='trigger']")
  const datePickerContent = datePicker.locator("[part~='content']")
  const datePickerTable = datePicker.locator("[part~='table']")
  const datePickerCells = datePicker.locator("[part~='cell-trigger']")
  const editable = section.locator("naos-editable")
  const editableRoot = editable.locator("[part~='root']")
  const editablePreview = editable.locator("[part~='preview']")
  const editableInput = editable.locator("[part~='input']")
  const editableEdit = editable.locator("[part~='edit']")
  const editableSubmit = editable.locator("[part~='submit']")
  const editableCancel = editable.locator("[part~='cancel']")
  const ratingGroup = section.locator("naos-rating-group")
  const ratingRoot = ratingGroup.locator("[part~='root']")
  const ratingControl = ratingGroup.locator("[part~='control']")
  const ratingItems = ratingGroup.locator("[part~='item']")
  const ratingInput = ratingGroup.locator("[part~='input']")
  const slider = section.locator("naos-slider")
  const sliderControl = slider.locator("[part~='control']")
  const sliderThumb = slider.locator("[part~='thumb']")
  const menu = section.locator("naos-menu")
  const menuTrigger = menu.locator("button")
  const menuContent = menu.locator("[part~='content']")
  const menuItems = menu.locator("naos-menu-item")
  const contextMenu = section.locator("naos-context-menu")
  const contextMenuTrigger = contextMenu.locator("[part~='trigger']")
  const contextMenuContent = contextMenu.locator("[part~='content']")
  const contextMenuItems = contextMenu.locator("naos-menu-item")
  const collapsible = section.locator("naos-collapsible")
  const collapsibleTrigger = collapsible.locator("button")
  const collapsibleContent = collapsible.locator("[part~='content']")
  const accordion = section.locator("naos-accordion")
  const accordionRoot = accordion.locator("section[part~='root']")
  const accordionItems = accordion.locator("naos-accordion-item")
  const popover = section.locator("naos-popover")
  const popoverTrigger = popover.locator("[part~='trigger']")
  const popoverContent = popover.locator("[part~='content']")
  const popoverClose = popover.locator("[part~='close']")
  const dialog = section.locator("naos-dialog")
  const dialogTrigger = dialog.locator("[part~='trigger']")
  const dialogBackdrop = dialog.locator("[part~='backdrop']")
  const dialogContent = dialog.locator("[part~='content']")
  const dialogClose = dialog.locator("[part~='close']")
  const tooltip = section.locator("naos-tooltip")
  const tooltipTrigger = tooltip.locator("[part~='trigger']")
  const tooltipContent = tooltip.locator("[part~='content']")
  const hoverCard = section.locator("naos-hover-card")
  const hoverCardTrigger = hoverCard.locator("[part~='trigger']")
  const hoverCardContent = hoverCard.locator("[part~='content']")
  const progress = section.locator("naos-progress")
  const progressRoot = progress.locator("[part~='root']")
  const progressTrack = progress.locator("[part~='track']")
  const progressRange = progress.locator("[part~='range']")
  const progressValue = progress.locator("[part~='value']")
  const avatar = section.locator("naos-avatar")
  const avatarRoot = avatar.locator("[part~='root']")
  const avatarImage = avatar.locator("[part~='image']")
  const avatarFallback = avatar.locator("[part~='fallback']")
  const toast = section.locator("naos-toast")
  const toastTrigger = toast.locator("[part~='trigger']")
  const toastRoot = section.locator("naos-toast-root")
  const toastRegion = toastRoot.locator("[part~='root']")
  const toastItems = toastRoot.locator("[part~='toast']")
  const tabs = section.locator("naos-tabs")
  const tabItems = tabs.locator("naos-tab")
  const tabPanels = tabs.locator("naos-tab-panel")
  const contractPanel = tabPanels.filter({ hasText: "Parts, slots" })
  const behaviorPanel = tabPanels.filter({ hasText: "Behavior stays" })
  const dropdown = section.locator("naos-dropdown")
  const form = section.locator("#primitive-form")

  await expect(primaryButton.locator("button")).toHaveAttribute("part", "root control")
  await expect(checkboxButton).toHaveAttribute("role", "checkbox")
  await expect(checkboxButton).toHaveAttribute("data-state", "unchecked")
  await expect(toggleButton).toHaveAttribute("data-state", "off")
  await expect(switchTrack).toHaveAttribute("role", "switch")
  await expect(switchTrack).toHaveAttribute("data-state", "checked")
  await expect(switchTrack).toHaveAttribute("aria-checked", "true")
  await expect(radioGroup.locator("[role='radiogroup']")).toHaveAttribute("data-state", "none")
  await expect(radios).toHaveCount(3)
  await expect(radios.nth(0)).toHaveAttribute("role", "radio")
  await expect(radios.nth(0)).toHaveAttribute("data-state", "unchecked")
  await expect(radios.nth(2)).toHaveAttribute("aria-disabled", "true")
  await expect(toggleGroup.locator("[role='group']")).toHaveAttribute("data-state", "web")
  await expect(toggleItems).toHaveCount(3)
  await expect(toggleItems.nth(0)).toHaveAttribute("role", "button")
  await expect(toggleItems.nth(0)).toHaveAttribute("aria-pressed", "true")
  await expect(toggleItems.nth(2)).toHaveAttribute("aria-disabled", "true")
  await expect(segmentedControl.locator("[role='radiogroup']")).toHaveAttribute(
    "data-state",
    "weekly",
  )
  await expect(segments).toHaveCount(4)
  await expect(segments.nth(1)).toHaveAttribute("role", "radio")
  await expect(segments.nth(1)).toHaveAttribute("data-state", "selected")
  await expect(segments.nth(3)).toHaveAttribute("aria-disabled", "true")
  await expect(selectTrigger).toHaveAttribute("role", "combobox")
  await expect(selectTrigger).toHaveAttribute("data-state", "closed")
  await expect(selectTrigger.locator("[part~='value']")).toHaveText("Europe")
  await expect(selectItems).toHaveCount(4)
  await expect(selectItems.nth(1)).toHaveAttribute("role", "option")
  await expect(selectItems.nth(1)).toHaveAttribute("data-state", "checked")
  await expect(selectItems.nth(3)).toHaveAttribute("aria-disabled", "true")
  await expect(selectContent).toBeHidden()
  await expect(listboxContent).toHaveAttribute("data-state", "review")
  await expect(listboxItems).toHaveCount(4)
  await expect(listboxItems.nth(1)).toHaveAttribute("role", "option")
  await expect(listboxItems.nth(1)).toHaveAttribute("data-state", "checked")
  await expect(listboxItems.nth(2)).toHaveAttribute("aria-disabled", "true")
  await expect(comboboxInput).toHaveAttribute("role", "combobox")
  await expect(comboboxInput).toHaveValue("Operations")
  await expect(comboboxTrigger).toHaveAttribute("data-state", "closed")
  await expect(comboboxItems).toHaveCount(4)
  await expect(comboboxItems.nth(0)).toHaveAttribute("role", "option")
  await expect(comboboxItems.nth(0)).toHaveAttribute("data-state", "checked")
  await expect(comboboxItems.nth(3)).toHaveAttribute("aria-disabled", "true")
  await expect(comboboxContent).toBeHidden()
  await expect(numberInputField).toHaveAttribute("role", "spinbutton")
  await expect(numberInputField).toHaveValue("2")
  await expect(numberInputField).toHaveAttribute("aria-valuemin", "1")
  await expect(numberInputField).toHaveAttribute("aria-valuemax", "5")
  await expect(pinInputRoot).toHaveAttribute("data-state", "incomplete")
  await expect(pinInputFields).toHaveCount(4)
  await expect(pinInputFields.nth(0)).toHaveValue("1")
  await expect(pinInputFields.nth(1)).toHaveValue("2")
  await expect(pinInputFields.nth(2)).toHaveValue("3")
  await expect(pinInputFields.nth(3)).toHaveValue("")
  await expect(pinInputFields.nth(0)).toHaveAttribute("autocomplete", "one-time-code")
  await expect(tagsInputRoot).toHaveAttribute("data-state", "filled")
  await expect(tagsInputRoot).toHaveAttribute("data-value", "docs,preview")
  await expect(tagItems).toHaveCount(2)
  await expect(tagItems.nth(0)).toContainText("docs")
  await expect(tagItems.nth(1)).toContainText("preview")
  await expect(tagsInputField).toHaveAttribute("autocomplete", "off")
  await expect(fileUploadRoot).toHaveAttribute("data-state", "empty")
  await expect(fileUploadDropzone).toHaveAttribute("role", "group")
  await expect(fileUploadDropzone).not.toHaveAttribute("tabindex")
  await expect(fileUploadInput).toHaveAttribute("type", "file")
  await expect(fileUploadInput).toHaveAttribute("accept", ".txt")
  await expect(fileUploadItems).toHaveCount(0)
  await expect(datePickerRoot).toHaveAttribute("data-state", "closed")
  await expect(datePickerRoot).toHaveAttribute("data-value", "2026-06-18")
  await expect(datePickerInput).toHaveValue("06/18/2026")
  await expect(datePickerTrigger).toHaveAttribute("aria-haspopup", "grid")
  await expect(datePickerContent).toBeHidden()
  await expect(datePickerCells).toHaveCount(42)
  await expect(editableRoot).toHaveAttribute("data-state", "preview")
  await expect(editableRoot).toHaveAttribute("data-value", "Launch checklist")
  await expect(editablePreview).toContainText("Launch checklist")
  await expect(editableInput).toBeHidden()
  await expect(editableEdit).toBeVisible()
  await expect(editableSubmit).toBeHidden()
  await expect(editableCancel).toBeHidden()
  await expect(ratingRoot).toHaveAttribute("data-state", "filled")
  await expect(ratingRoot).toHaveAttribute("data-value", "3")
  await expect(ratingControl).toHaveAttribute("role", "radiogroup")
  await expect(ratingItems).toHaveCount(5)
  await expect(ratingItems.nth(2)).toHaveAttribute("data-checked", "")
  await expect(ratingItems.nth(4)).toHaveAttribute("aria-checked", "false")
  await expect(ratingInput).toHaveAttribute("type", "text")
  await expect(sliderThumb).toHaveAttribute("role", "slider")
  await expect(sliderThumb).toHaveAttribute("aria-valuemin", "0")
  await expect(sliderThumb).toHaveAttribute("aria-valuemax", "100")
  await expect(sliderThumb).toHaveAttribute("aria-valuenow", "40")
  await expect(menuTrigger).toHaveAttribute("aria-haspopup", "menu")
  await expect(menuTrigger).toHaveAttribute("data-state", "closed")
  await expect(menuItems).toHaveCount(3)
  await expect(menuItems.nth(0)).toHaveAttribute("role", "menuitem")
  await expect(menuItems.nth(2)).toHaveAttribute("aria-disabled", "true")
  await expect(menuContent).toBeHidden()
  await expect(contextMenuTrigger).toHaveAttribute("data-state", "closed")
  await expect(contextMenuTrigger).toHaveAttribute("data-scope", "menu")
  await expect(contextMenuItems).toHaveCount(3)
  await expect(contextMenuItems.nth(0)).toHaveAttribute("role", "menuitem")
  await expect(contextMenuItems.nth(2)).toHaveAttribute("aria-disabled", "true")
  await expect(contextMenuContent).toBeHidden()
  await expect(collapsibleTrigger).toHaveAttribute("aria-expanded", "false")
  await expect(collapsibleTrigger).toHaveAttribute("data-state", "closed")
  await expect(collapsibleContent).toBeHidden()
  await expect(accordionRoot).toHaveAttribute("data-state", "quality")
  await expect(accordionItems).toHaveCount(3)
  await expect(accordionItems.nth(0)).toHaveAttribute("data-state", "open")
  await expect(accordionItems.nth(0).locator("[part~='trigger']")).toHaveAttribute(
    "aria-expanded",
    "true",
  )
  await expect(accordionItems.nth(0).locator("[part~='content']")).toBeVisible()
  await expect(accordionItems.nth(1).locator("[part~='content']")).toBeHidden()
  await expect(accordionItems.nth(2)).toHaveAttribute("aria-disabled", "true")
  await expect(accordionItems.nth(2).locator("[part~='trigger']")).toBeDisabled()
  await expect(popoverTrigger).toHaveAttribute("aria-haspopup", "dialog")
  await expect(popoverTrigger).toHaveAttribute("aria-expanded", "false")
  await expect(popoverTrigger).toHaveAttribute("data-state", "closed")
  await expect(popoverContent).toBeHidden()
  await expect(dialogTrigger).toHaveAttribute("aria-haspopup", "dialog")
  await expect(dialogTrigger).toHaveAttribute("aria-expanded", "false")
  await expect(dialogTrigger).toHaveAttribute("data-state", "closed")
  await expect(dialogBackdrop).toBeHidden()
  await expect(dialogContent).toBeHidden()
  await expect(tooltipTrigger).toHaveAttribute("data-state", "closed")
  await expect(tooltipContent).toHaveAttribute("role", "tooltip")
  await expect(tooltipContent).toHaveAttribute("data-naos-presence", "closed")
  await expect(tooltipContent).toBeHidden()
  await expect(hoverCardTrigger).toHaveAttribute("data-state", "closed")
  await expect(hoverCardContent).toHaveAttribute("data-scope", "hover-card")
  await expect(hoverCardContent).toHaveAttribute("data-naos-presence", "closed")
  await expect(hoverCardContent).toBeHidden()
  await expect(progressRoot).toHaveAttribute("data-state", "loading")
  await expect(progressRoot).toHaveAttribute("data-value", "80")
  await expect(progressTrack).toHaveAttribute("role", "progressbar")
  await expect(progressTrack).toHaveAttribute("aria-valuenow", "80")
  await expect(progressRange).toHaveAttribute("style", /width:\s*80%/)
  await expect(progressValue).toHaveText("Release progress: 80%")
  await expect(avatarRoot).toHaveAttribute("data-state", "loaded")
  await expect(avatarImage).toHaveAttribute("alt", "Operations")
  await expect(avatarImage).toBeVisible()
  await expect(avatarFallback).toBeHidden()
  await expect(toastTrigger).toHaveAttribute("data-type", "success")
  await expect(toastRegion).toHaveAttribute("role", "region")
  await expect(toastRegion).toHaveAttribute("data-count", "0")
  await expect(tabItems).toHaveCount(3)
  await expect(tabItems.nth(0)).toHaveAttribute("role", "tab")
  await expect(tabItems.nth(0)).toHaveAttribute("data-state", "selected")
  await expect(tabPanels).toHaveCount(3)
  await expect(contractPanel).toBeVisible()
  await expect(behaviorPanel).toBeHidden()

  await primaryButton.locator("button").click()
  await expect(page.locator("#primitive-event")).toContainText('"variant":"primary"')

  await checkboxButton.click()
  await expect(checkboxButton).toHaveAttribute("data-state", "checked")
  await expect(page.locator("#primitive-event")).toContainText('"checked":true')

  await toggleButton.click()
  await expect(toggleButton).toHaveAttribute("data-state", "on")
  await expect(page.locator("#primitive-event")).toContainText('"pressed":true')

  await switchTrack.click()
  await expect(switchTrack).toHaveAttribute("data-state", "unchecked")
  await expect(switchTrack).toHaveAttribute("aria-checked", "false")
  await expect(page.locator("#primitive-event")).toContainText('"checked":false')
  await switchTrack.click()
  await expect(switchTrack).toHaveAttribute("data-state", "checked")
  await expect(switchTrack).toHaveAttribute("aria-checked", "true")
  await expect(page.locator("#primitive-event")).toContainText('"checked":true')

  await radios.nth(1).click()
  await expect(radios.nth(1)).toHaveAttribute("data-state", "checked")
  await expect(page.locator("#primitive-event")).toContainText('"value":"beta"')
  await expect(radios.nth(1)).toBeFocused()
  await radios.nth(1).press("ArrowLeft")
  await expect(radios.nth(0)).toHaveAttribute("data-state", "checked")
  await expect(radios.nth(0)).toBeFocused()

  await toggleItems.nth(1).click()
  await expect(toggleItems.nth(1)).toHaveAttribute("data-state", "on")
  await expect(page.locator("#primitive-event")).toContainText('"value":["web","docs"]')
  await expect(toggleItems.nth(1)).toBeFocused()
  await toggleItems.nth(1).press("ArrowLeft")
  await expect(toggleItems.nth(0)).toBeFocused()
  await toggleItems.nth(0).press("Space")
  await expect(toggleItems.nth(0)).toHaveAttribute("data-state", "off")
  await expect(page.locator("#primitive-event")).toContainText('"value":["docs"]')

  await segments.nth(2).click()
  await expect(segments.nth(2)).toHaveAttribute("data-state", "selected")
  await expect(page.locator("#primitive-event")).toContainText('"value":"monthly"')
  await expect(segments.nth(2)).toBeFocused()
  await segments.nth(2).press("ArrowLeft")
  await expect(segments.nth(1)).toHaveAttribute("data-state", "selected")
  await expect(segments.nth(1)).toBeFocused()
  await segments.nth(1).press("End")
  await expect(segments.nth(2)).toHaveAttribute("data-state", "selected")
  await expect(segments.nth(2)).toBeFocused()

  await selectTrigger.click()
  await expect(selectTrigger).toHaveAttribute("data-state", "open")
  await expect(selectContent).toBeVisible()
  await expect(page.locator("#primitive-event")).toContainText('"open":true')
  await selectItems.nth(2).click()
  await expect(selectTrigger).toHaveAttribute("data-state", "closed")
  await expect(selectContent).toBeHidden()
  await expect(selectItems.nth(2)).toHaveAttribute("data-state", "checked")
  await expect(selectTrigger.locator("[part~='value']")).toHaveText("APAC")
  await expect(page.locator("#primitive-event")).toContainText('"value":"apac"')
  await expect(selectTrigger).toBeFocused()

  await listboxContent.focus()
  await listboxContent.press("End")
  await expect(listboxItems.nth(3)).toHaveAttribute("data-highlighted", "")
  await listboxContent.press("Enter")
  await expect(listboxItems.nth(3)).toHaveAttribute("data-state", "checked")
  await expect(page.locator("#primitive-event")).toContainText('"value":["audit"]')

  await comboboxTrigger.click()
  await expect(comboboxContent).toBeVisible()
  await expect(page.locator("#primitive-event")).toContainText('"open":true')
  await comboboxItems.nth(1).click()
  await expect(comboboxContent).toBeHidden()
  await expect(comboboxItems.nth(1)).toHaveAttribute("data-state", "checked")
  await expect(comboboxInput).toHaveValue("Docs team")

  await numberInputIncrement.click()
  await expect(numberInputField).toHaveValue("3")
  await expect(page.locator("#primitive-event")).toContainText('"value":"3"')
  await numberInputField.press("ArrowUp")
  await expect(numberInputField).toHaveValue("4")
  await numberInputDecrement.click()
  await expect(numberInputField).toHaveValue("3")

  await pinInputFields.nth(3).fill("4")
  await expect(pinInputRoot).toHaveAttribute("data-state", "complete")
  await expect(page.locator("#primitive-event")).toContainText('"value":"1234"')

  await tagsInputField.fill("qa")
  await tagsInputField.press("Enter")
  await expect(tagsInputRoot).toHaveAttribute("data-value", "docs,preview,qa")
  await expect(tagItems).toHaveCount(3)
  await expect(page.locator("#primitive-event")).toContainText('"valueAsString":"docs,preview,qa"')
  await tagDeleteTriggers.nth(1).click()
  await expect(tagsInputRoot).toHaveAttribute("data-value", "docs,qa")
  await expect(tagItems).toHaveCount(2)

  await fileUploadInput.setInputFiles({
    name: "release.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("release notes"),
  })
  await expect(fileUploadRoot).toHaveAttribute("data-state", "filled")
  await expect(fileUploadRoot).toHaveAttribute("data-value", "release.txt")
  await expect(fileUploadItems).toHaveCount(1)
  await expect(fileUploadItems.nth(0)).toContainText("release.txt")
  await expect(page.locator("#primitive-event")).toContainText('"files":["release.txt"]')

  await datePickerTrigger.click()
  await expect(datePickerRoot).toHaveAttribute("data-state", "open")
  await expect(datePickerContent).toBeVisible()
  await expect(page.locator("#primitive-event")).toContainText('"open":true')
  await datePickerTable.focus()
  await datePickerTable.press("ArrowRight")
  await datePickerTable.press("Enter")
  await expect(datePickerRoot).toHaveAttribute("data-value", "2026-06-19")
  await expectPrimitiveEvent(page, "naos-change", { value: "2026-06-19" })
  await datePickerTrigger.click()
  await datePicker.locator("[part~='cell-trigger'][data-value='2026-06-20']").click()
  await expect(datePickerRoot).toHaveAttribute("data-value", "2026-06-20")
  await expectPrimitiveEvent(page, "naos-change", { value: "2026-06-20" })

  await editableEdit.click()
  await expect(editableRoot).toHaveAttribute("data-state", "edit")
  await expect(editableInput).toBeVisible()
  await editableInput.fill("Launch approved")
  await expect(editableRoot).toHaveAttribute("data-value", "Launch approved")
  await expectPrimitiveEvent(page, "naos-change", { value: "Launch approved" })
  await editableSubmit.click()
  await expect(editableRoot).toHaveAttribute("data-state", "preview")
  await expect(editablePreview).toContainText("Launch approved")
  await expectPrimitiveEvent(page, "naos-submit", { value: "Launch approved" })

  await ratingItems.nth(3).click()
  await expect(ratingRoot).toHaveAttribute("data-value", "4")
  await expect(ratingItems.nth(3)).toHaveAttribute("data-checked", "")
  await expect(page.locator("#primitive-event")).toContainText('"value":4')
  await expect(ratingItems.nth(3)).toBeFocused()
  await ratingItems.nth(3).press("ArrowLeft")
  await expect(ratingRoot).toHaveAttribute("data-value", "3")
  await expect(ratingItems.nth(2)).toHaveAttribute("data-checked", "")
  await expect(ratingItems.nth(2)).toBeFocused()

  await sliderThumb.evaluate((element) => {
    element.dispatchEvent(
      new KeyboardEvent("keydown", {
        bubbles: true,
        cancelable: true,
        composed: true,
        key: "ArrowRight",
      }),
    )
  })
  await expect(sliderThumb).toHaveAttribute("aria-valuenow", "50")
  await expect(page.locator("#primitive-event")).toContainText('"value":50')
  const sliderBox = await sliderControl.boundingBox()
  if (sliderBox == null) throw new Error("Slider control box missing")
  await sliderControl.click({
    position: {
      x: sliderBox.width * 0.8,
      y: sliderBox.height / 2,
    },
  })
  await expect(sliderThumb).toHaveAttribute("aria-valuenow", "80")

  await form.locator("button[type='submit']").click()
  await expect(page.locator("body")).toHaveAttribute(
    "data-last-primitive-form",
    "docs:reviewed, preview:enabled, notify:enabled, audience:stable, channels:docs, cadence:monthly, region:apac, lane:audit, owner:docs, approvals:3, release-code:1234, release-tags:docs,qa, release-file:release.txt, release-date:2026-06-20, release-note:Launch approved, release-rating:3, confidence:80",
  )
  await expect(page.locator("#primitive-form-event")).toHaveText(
    "Last primitive form data: docs:reviewed, preview:enabled, notify:enabled, audience:stable, channels:docs, cadence:monthly, region:apac, lane:audit, owner:docs, approvals:3, release-code:1234, release-tags:docs,qa, release-file:release.txt, release-date:2026-06-20, release-note:Launch approved, release-rating:3, confidence:80",
  )

  await form.locator("button[type='reset']").click()
  await expect(checkboxButton).toHaveAttribute("data-state", "unchecked")
  await expect(toggleButton).toHaveAttribute("data-state", "off")
  await expect(switchTrack).toHaveAttribute("data-state", "checked")
  await expect(radios.nth(0)).toHaveAttribute("data-state", "unchecked")
  await expect(toggleItems.nth(0)).toHaveAttribute("data-state", "on")
  await expect(toggleItems.nth(1)).toHaveAttribute("data-state", "off")
  await expect(segments.nth(1)).toHaveAttribute("data-state", "selected")
  await expect(selectItems.nth(1)).toHaveAttribute("data-state", "checked")
  await expect(selectTrigger.locator("[part~='value']")).toHaveText("Europe")
  await expect(listboxItems.nth(1)).toHaveAttribute("data-state", "checked")
  await expect(comboboxItems.nth(0)).toHaveAttribute("data-state", "checked")
  await expect(comboboxInput).toHaveValue("Operations")
  await expect(numberInputField).toHaveValue("2")
  await expect(pinInputRoot).toHaveAttribute("data-state", "incomplete")
  await expect(pinInputFields.nth(0)).toHaveValue("1")
  await expect(pinInputFields.nth(1)).toHaveValue("2")
  await expect(pinInputFields.nth(2)).toHaveValue("3")
  await expect(pinInputFields.nth(3)).toHaveValue("")
  await expect(tagsInputRoot).toHaveAttribute("data-value", "docs,preview")
  await expect(tagItems).toHaveCount(2)
  await expect(fileUploadRoot).toHaveAttribute("data-state", "empty")
  await expect(fileUploadItems).toHaveCount(0)
  await expect(datePickerRoot).toHaveAttribute("data-value", "2026-06-18")
  await expect(datePickerInput).toHaveValue("06/18/2026")
  await expect(editableRoot).toHaveAttribute("data-value", "Launch checklist")
  await expect(editablePreview).toContainText("Launch checklist")
  await expect(ratingRoot).toHaveAttribute("data-value", "3")
  await expect(ratingItems.nth(2)).toHaveAttribute("data-checked", "")
  await expect(sliderThumb).toHaveAttribute("aria-valuenow", "40")
  await expect(page.locator("body")).toHaveAttribute(
    "data-last-primitive-form",
    "notify:enabled, channels:web, cadence:weekly, region:eu, lane:review, owner:ops, approvals:2, release-code:123, release-tags:docs,preview, release-date:2026-06-18, release-note:Launch checklist, release-rating:3, confidence:40",
  )

  await fileUploadInput.setInputFiles({
    name: "cleanup.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("cleanup"),
  })
  await expect(fileUploadRoot).toHaveAttribute("data-value", "cleanup.txt")
  await fileUploadClear.click()
  await expect(fileUploadRoot).toHaveAttribute("data-state", "empty")
  await expect(fileUploadItems).toHaveCount(0)

  await combobox.evaluate((element) => {
    const item = document.createElement("naos-combobox-item")
    item.setAttribute("value", "support")
    item.setAttribute("label", "Support")
    element.append(item)
  })
  await expect(comboboxItems).toHaveCount(5)
  await comboboxTrigger.click()
  await comboboxItems.nth(4).click()
  await expect(comboboxItems.nth(4)).toHaveAttribute("data-state", "checked")
  await expect(comboboxInput).toHaveValue("Support")

  await select.evaluate((element) => {
    const item = document.createElement("naos-select-item")
    item.setAttribute("value", "latam")
    item.setAttribute("label", "LATAM")
    element.append(item)
  })
  await expect(selectItems).toHaveCount(5)
  await selectTrigger.click()
  await selectItems.nth(4).click()
  await expect(selectItems.nth(4)).toHaveAttribute("data-state", "checked")
  await expect(selectTrigger.locator("[part~='value']")).toHaveText("LATAM")
  await expect(page.locator("#primitive-event")).toContainText('"value":"latam"')

  await listbox.evaluate((element) => {
    const item = document.createElement("naos-listbox-item")
    item.setAttribute("value", "hotfix")
    item.setAttribute("label", "Hotfix")
    element.append(item)
  })
  await expect(listboxItems).toHaveCount(5)
  await listboxItems.nth(4).click()
  await expect(listboxItems.nth(4)).toHaveAttribute("data-state", "checked")
  await expect(page.locator("#primitive-event")).toContainText('"value":["hotfix"]')

  await segmentedControl.evaluate((element) => {
    const item = document.createElement("naos-segmented-item")
    item.setAttribute("value", "quarterly")
    item.setAttribute("label", "Quarterly")
    element.append(item)
  })
  await expect(segments).toHaveCount(5)
  await segments.nth(4).click()
  await expect(segments.nth(4)).toHaveAttribute("data-state", "selected")
  await expect(page.locator("#primitive-event")).toContainText('"value":"quarterly"')

  await tabItems.nth(1).click()
  await expect(contractPanel).toBeHidden()
  await expect(behaviorPanel).toBeVisible()
  await expect(tabItems.nth(1)).toHaveAttribute("data-state", "selected")
  await expect(page.locator("#primitive-event")).toContainText('"value":"behavior"')

  await tabItems.nth(1).press("ArrowRight")
  await expect(tabItems.nth(2)).toHaveAttribute("data-state", "selected")
  await expect(tabItems.nth(2)).toBeFocused()
  await tabItems.nth(2).press("Home")
  await expect(tabItems.nth(0)).toHaveAttribute("data-state", "selected")
  await expect(tabItems.nth(0)).toBeFocused()

  await tabs.evaluate((element) => {
    const disabledTab = document.createElement("naos-tab")
    disabledTab.setAttribute("value", "audit")
    disabledTab.setAttribute("label", "Audit")
    disabledTab.setAttribute("disabled", "")
    const disabledPanel = document.createElement("naos-tab-panel")
    disabledPanel.setAttribute("value", "audit")
    disabledPanel.textContent = "Disabled audit panel."
    element.append(disabledTab, disabledPanel)
  })
  await expect(tabItems).toHaveCount(4)
  await expect(tabItems.nth(3)).toHaveAttribute("aria-disabled", "true")
  await tabItems.nth(0).press("End")
  await expect(tabItems.nth(2)).toHaveAttribute("data-state", "selected")
  await expect(tabItems.nth(2)).toBeFocused()

  await tabs.evaluate((element) => {
    const tab = document.createElement("naos-tab")
    tab.setAttribute("value", "metrics")
    tab.setAttribute("label", "Metrics")
    const panel = document.createElement("naos-tab-panel")
    panel.setAttribute("value", "metrics")
    panel.textContent = "Runtime metrics panel."
    element.append(tab, panel)
  })
  await expect(tabItems).toHaveCount(5)
  await tabItems.nth(4).click()
  await expect(tabItems.nth(4)).toHaveAttribute("data-state", "selected")
  await expect(tabPanels.filter({ hasText: "Runtime metrics" })).toBeVisible()

  await dropdown.locator("button").click()
  await expect(dropdown.locator("[part~='panel']")).toBeVisible()
  await expect(page.locator("#primitive-event")).toContainText('"open":true')
  await dropdown.locator("button").press("Escape")
  await expect(dropdown.locator("[part~='panel']")).toBeHidden()
  await expect(dropdown.locator("button")).toBeFocused()

  await dropdown.locator("button").click()
  await expect(dropdown.locator("[part~='panel']")).toBeVisible()
  await page.locator("#counter-case").click()
  await expect(dropdown.locator("[part~='panel']")).toBeHidden()
  await expect(dropdown.locator("button")).toBeFocused()

  await menuTrigger.click()
  await expect(menuTrigger).toHaveAttribute("data-state", "open")
  await expect(menuContent).toBeVisible()
  await expect(page.locator("#primitive-event")).toContainText('"open":true')
  await menuItems.nth(1).click()
  await expect(menuTrigger).toHaveAttribute("data-state", "closed")
  await expect(menuContent).toBeHidden()
  await expect(page.locator("#primitive-event")).toContainText('"value":"schedule"')
  await expect(menuTrigger).toBeFocused()

  await menuTrigger.click()
  await expect(menuContent).toBeVisible()
  await menuContent.focus()
  await menuContent.press("Escape")
  await expect(menuContent).toBeHidden()
  await expect(menuTrigger).toBeFocused()

  await menuTrigger.click()
  await expect(menuContent).toBeVisible()
  await page.locator("#counter-case").click()
  await expect(menuContent).toBeHidden()
  await expect(menuTrigger).toBeFocused()

  await menu.evaluate((element) => {
    const item = document.createElement("naos-menu-item")
    item.setAttribute("value", "audit")
    item.setAttribute("label", "Audit release")
    element.append(item)
  })
  await expect(menuItems).toHaveCount(4)
  await menuTrigger.click()
  await menuItems.nth(3).click()
  await expect(page.locator("#primitive-event")).toContainText('"value":"audit"')

  await contextMenuTrigger.click({ button: "right" })
  await expect(contextMenuTrigger).toHaveAttribute("data-state", "open")
  await expect(contextMenuContent).toBeVisible()
  await expect(page.locator("#primitive-event")).toContainText('"open":true')
  await contextMenuContent.press("Escape")
  await expect(contextMenuContent).toBeHidden()
  await expect(page.locator("#primitive-event")).toContainText('"open":false')

  await contextMenuTrigger.click({ button: "right" })
  await expect(contextMenuContent).toBeVisible()
  await page.locator("#counter-case").click()
  await expect(contextMenuContent).toBeHidden()

  await contextMenuTrigger.click({ button: "right" })
  await expect(contextMenuContent).toBeVisible()
  await contextMenuItems.nth(1).click()
  await expect(contextMenuContent).toBeHidden()
  await expect(page.locator("#primitive-event")).toContainText('"value":"assign"')

  await collapsibleTrigger.click()
  await expect(collapsibleTrigger).toHaveAttribute("aria-expanded", "true")
  await expect(collapsibleTrigger).toHaveAttribute("data-state", "open")
  await expect(collapsibleContent).toBeVisible()
  await expect(page.locator("#primitive-event")).toContainText('"open":true')
  await collapsibleTrigger.click()
  await expect(collapsibleTrigger).toHaveAttribute("aria-expanded", "false")
  await expect(collapsibleContent).toBeHidden()
  await expect(page.locator("#primitive-event")).toContainText('"open":false')

  await page.evaluate(() => {
    const collapsible = document.createElement("naos-collapsible")
    collapsible.setAttribute("label", "Disabled notes")
    collapsible.setAttribute("disabled", "")
    document.querySelector("#primitive-package-case .primitive-stack")?.append(collapsible)
  })
  const disabledCollapsible = section.locator("naos-collapsible").nth(1)
  await expect(disabledCollapsible.locator("button")).toBeDisabled()
  await expect(disabledCollapsible.locator("[part~='content']")).toBeHidden()

  await accordionItems.nth(1).locator("[part~='trigger']").click()
  await expect(accordionItems.nth(0)).toHaveAttribute("data-state", "closed")
  await expect(accordionItems.nth(1)).toHaveAttribute("data-state", "open")
  await expect(accordionItems.nth(1).locator("[part~='content']")).toBeVisible()
  await expect(page.locator("#primitive-event")).toContainText('"value":["handoff"]')
  await accordionItems.nth(1).locator("[part~='trigger']").press("ArrowUp")
  await expect(accordionItems.nth(0).locator("[part~='trigger']")).toBeFocused()

  await accordion.evaluate((element) => {
    const item = document.createElement("naos-accordion-item")
    item.setAttribute("value", "audit")
    item.setAttribute("label", "Audit notes")
    item.textContent = "Audit notes can be expanded after dynamic sync."
    element.append(item)
  })
  await expect(accordionItems).toHaveCount(4)
  await accordionItems.nth(3).locator("[part~='trigger']").click()
  await expect(accordionItems.nth(3)).toHaveAttribute("data-state", "open")
  await expect(page.locator("#primitive-event")).toContainText('"value":["audit"]')

  await popoverTrigger.click()
  await expect(popoverTrigger).toHaveAttribute("aria-expanded", "true")
  await expect(popoverTrigger).toHaveAttribute("data-state", "open")
  await expect(popoverContent).toBeVisible()
  await expect(page.locator("#primitive-event")).toContainText('"open":true')
  await popoverClose.click()
  await expect(popoverContent).toBeHidden()
  await expect(popoverTrigger).toBeFocused()
  await expect(page.locator("#primitive-event")).toContainText('"open":false')

  await popoverTrigger.click()
  await expect(popoverContent).toBeVisible()
  await popoverContent.press("Escape")
  await expect(popoverContent).toBeHidden()
  await expect(popoverTrigger).toBeFocused()

  await popoverTrigger.click()
  await expect(popoverContent).toBeVisible()
  await page.locator("#counter-case").click()
  await expect(popoverContent).toBeHidden()
  await expect(popoverTrigger).toBeFocused()

  await dialogTrigger.click()
  await expect(dialogTrigger).toHaveAttribute("aria-expanded", "true")
  await expect(dialogTrigger).toHaveAttribute("data-state", "open")
  await expect(dialogBackdrop).toBeVisible()
  await expect(dialogContent).toBeVisible()
  await expect(dialog.locator("dialog")).toHaveRole("dialog")
  await expect(dialog.locator("dialog")).toHaveAttribute("aria-modal", "true")
  await expect(page.locator("#primitive-event")).toContainText('"open":true')
  await dialogClose.click()
  await expect(dialogContent).toBeHidden()
  await expect(dialogTrigger).toBeFocused()
  await expect(page.locator("#primitive-event")).toContainText('"open":false')

  await dialogTrigger.click()
  await expect(dialogContent).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(dialogContent).toBeHidden()
  await expect(dialogTrigger).toBeFocused()

  await dialogTrigger.click()
  await expect(dialogContent).toBeVisible()
  await page.mouse.click(4, 4)
  await expect(dialogContent).toBeHidden()
  await expect(dialogTrigger).toBeFocused()

  await tooltipTrigger.evaluate((trigger) => {
    trigger.dispatchEvent(
      new PointerEvent("pointermove", {
        bubbles: true,
        pointerType: "mouse",
      }),
    )
  })
  await expect(tooltipTrigger).toHaveAttribute("data-state", "open")
  await expect(tooltipTrigger).toHaveAttribute("aria-describedby", /.+/)
  await expect(tooltipContent).toBeVisible()
  await expect(tooltipContent).toHaveAttribute("data-naos-presence", "open")
  await tooltipContent.evaluate((content) => {
    ;(content as HTMLElement).style.setProperty("--naos-tooltip-motion-duration", "250ms")
  })
  await expect(page.locator("#primitive-event")).toContainText('"open":true')
  await observePresenceAttributes(tooltipContent, "tooltip")
  await page.keyboard.press("Escape")
  await expect(tooltipContent).toBeHidden()
  await expect(tooltipContent).toHaveAttribute("data-naos-presence", "closed")
  await expectObservedClosingPresence(page, "tooltip")
  await expect(page.locator("#primitive-event")).toContainText('"open":false')

  await tooltipTrigger.evaluate((trigger) => {
    trigger.dispatchEvent(
      new PointerEvent("pointermove", {
        bubbles: true,
        pointerType: "mouse",
      }),
    )
  })
  await expect(tooltipContent).toBeVisible()
  await expect(tooltipContent).toHaveAttribute("data-naos-presence", "open")
  await tooltipTrigger.evaluate((trigger) => {
    trigger.dispatchEvent(
      new PointerEvent("pointerleave", {
        bubbles: true,
        pointerType: "mouse",
      }),
    )
  })
  await expect(tooltipContent).toBeHidden()
  await expect(tooltipContent).toHaveAttribute("data-naos-presence", "closed")

  await hoverCardTrigger.evaluate((trigger) => {
    trigger.dispatchEvent(
      new PointerEvent("pointermove", {
        bubbles: true,
        pointerType: "mouse",
      }),
    )
  })
  await expect(hoverCardTrigger).toHaveAttribute("data-state", "open")
  await expect(hoverCardContent).toBeVisible()
  await expect(hoverCardContent).toHaveAttribute("data-naos-presence", "open")
  await hoverCardContent.evaluate((content) => {
    ;(content as HTMLElement).style.setProperty("--naos-hover-card-motion-duration", "250ms")
  })
  await expect(page.locator("#primitive-event")).toContainText('"open":true')
  await observePresenceAttributes(hoverCardContent, "hover-card")
  await page.keyboard.press("Escape")
  await expect(hoverCardContent).toBeHidden()
  await expect(hoverCardContent).toHaveAttribute("data-naos-presence", "closed")
  await expectObservedClosingPresence(page, "hover-card")
  await expect(page.locator("#primitive-event")).toContainText('"open":false')

  await hoverCardTrigger.evaluate((trigger) => {
    trigger.dispatchEvent(
      new PointerEvent("pointermove", {
        bubbles: true,
        pointerType: "mouse",
      }),
    )
  })
  await expect(hoverCardContent).toBeVisible()
  await expect(hoverCardContent).toHaveAttribute("data-naos-presence", "open")
  await hoverCardContent.evaluate((content) => {
    content.dispatchEvent(
      new PointerEvent("pointerleave", {
        bubbles: true,
        pointerType: "mouse",
      }),
    )
  })
  await expect(hoverCardContent).toBeHidden()
  await expect(hoverCardContent).toHaveAttribute("data-naos-presence", "closed")

  await toastTrigger.click()
  await expectPrimitiveEventType(page, "naos-create")
  await expect(toastRegion).toHaveAttribute("data-count", "1")
  await expect(toastItems).toHaveCount(1)
  await expect(toastItems.nth(0)).toHaveAttribute("data-type", "success")
  await expect(toastItems.nth(0).locator("[part~='title']")).toHaveText("Release queued")
  await expect(toastItems.nth(0).locator("[part~='description']")).toContainText(
    "managed by the notification queue",
  )
  await toastItems.nth(0).locator("[part~='close']").click()
  await expect(toastRegion).toHaveAttribute("data-count", "0")
})

test("date picker opens, selects and resets its submitted value", async ({ page }) => {
  await page.goto("/")
  await page.evaluate(() => {
    const form = document.createElement("form")
    form.id = "date-regression"
    form.style.cssText = "position: fixed; top: 0; left: 0; z-index: 99999"
    form.innerHTML =
      '<naos-date-picker name="date" value="2026-06-18" label="Date"></naos-date-picker>'
    document.body.append(form)
  })
  const form = page.locator("#date-regression")
  const picker = form.locator("naos-date-picker")
  await expect(picker.locator('[part~="input"]')).toHaveValue("06/18/2026")
  await picker.locator('[part~="trigger"]').click()
  await expect(picker.locator('[part~="content"]')).toBeVisible()
  await expect(picker.locator('[part~="cell-trigger"]')).toHaveCount(42)
  const grid = picker.locator('[part~="table"]')
  await grid.focus()
  await grid.press("ArrowRight")
  await grid.press("Enter")
  await expect(picker.locator('[part~="root"]')).toHaveAttribute("data-value", "2026-06-19")
  await picker.locator('[part~="trigger"]').click()
  await picker.locator('[part~="cell-trigger"][data-value="2026-06-20"]').click()
  expect(
    await form.evaluate((element) => new FormData(element as HTMLFormElement).get("date")),
  ).toBe("2026-06-20")
  await form.evaluate((element: HTMLFormElement) => element.reset())
  await expect(picker.locator('[part~="input"]')).toHaveValue("06/18/2026")
})

test("pin input completes and resets its submitted value", async ({ page }) => {
  await page.goto("/")
  await page.evaluate(() => {
    const form = document.createElement("form")
    form.id = "pin-regression"
    form.style.cssText = "position: fixed; top: 0; left: 0; z-index: 99999"
    form.innerHTML = '<naos-pin-input name="pin" value="123" otp label="Code"></naos-pin-input>'
    document.body.append(form)
  })
  const form = page.locator("#pin-regression")
  const inputs = form.locator('[part~="input"]')
  await expect(inputs).toHaveCount(4)
  await expect(inputs.nth(2)).toHaveValue("3")
  await inputs.nth(1).fill("x")
  await expect(inputs.nth(1)).toHaveValue("2")
  await expect(inputs.nth(2)).toHaveValue("3")
  await inputs.nth(1).press("5")
  await expect(inputs.nth(1)).toHaveValue("5")
  await expect(inputs.nth(2)).toBeFocused()
  await inputs.nth(1).fill("2")
  await inputs.nth(3).fill("x")
  await expect(inputs.nth(3)).toHaveValue("")
  await inputs.nth(3).fill("4")
  await expect(form.locator('[part~="root"]')).toHaveAttribute("data-state", "complete")
  expect(
    await form.evaluate((element) => new FormData(element as HTMLFormElement).get("pin")),
  ).toBe("1234")
  await form.evaluate((element: HTMLFormElement) => element.reset())
  await expect(inputs.nth(3)).toHaveValue("")
  await inputs.nth(3).press("Backspace")
  await expect(inputs.nth(2)).toBeFocused()
  await expect(inputs.nth(2)).toHaveValue("")
  await inputs.nth(2).press("Home")
  await expect(inputs.first()).toBeFocused()
  await inputs.first().press("End")
  await expect(inputs.nth(1)).toBeFocused()
})

test("rating selects and resets its submitted value", async ({ page }) => {
  await page.goto("/")
  await page.evaluate(() => {
    const form = document.createElement("form")
    form.id = "rating-regression"
    form.style.cssText = "position: fixed; top: 0; left: 0; z-index: 99999"
    form.innerHTML =
      '<naos-rating-group name="rating" value="3" label="Rating"></naos-rating-group>'
    document.body.append(form)
  })
  const form = page.locator("#rating-regression")
  const items = form.locator('[part~="item"]')
  await expect(items).toHaveCount(5)
  await items.nth(3).click()
  await expect(items.nth(3)).toHaveAttribute("aria-checked", "true")
  await expect(items.nth(3)).toBeFocused()
  expect(
    await form.evaluate((element) => new FormData(element as HTMLFormElement).get("rating")),
  ).toBe("4")
  await items.nth(3).press("ArrowLeft")
  await expect(items.nth(2)).toBeFocused()
  await expect(items.nth(2)).toHaveAttribute("aria-checked", "true")
  await form.evaluate((element: HTMLFormElement) => element.reset())
  await expect(items.nth(2)).toHaveAttribute("aria-checked", "true")
})

test("slider changes and resets its submitted value", async ({ page }) => {
  await page.goto("/")
  await page.evaluate(() => {
    const form = document.createElement("form")
    form.id = "slider-regression"
    form.style.cssText = "position: fixed; top: 0; left: 0; z-index: 99999"
    form.innerHTML = '<naos-slider name="level" value="40" step="10" label="Level"></naos-slider>'
    document.body.append(form)
  })
  const form = page.locator("#slider-regression")
  const thumb = form.locator('[part~="thumb"]')
  await expect(thumb).toHaveAttribute("aria-valuenow", "40")
  await thumb.focus()
  await thumb.press("ArrowRight")
  await expect(thumb).toHaveAttribute("aria-valuenow", "50")
  expect(
    await form.evaluate((element) => new FormData(element as HTMLFormElement).get("level")),
  ).toBe("50")
  const control = form.locator('[part~="control"]')
  const box = await control.boundingBox()
  if (!box) throw new Error("Slider control box missing")
  await control.click({ position: { x: box.width * 0.8, y: box.height / 2 } })
  await expect(thumb).toHaveAttribute("aria-valuenow", "80")
  await form.evaluate((element: HTMLFormElement) => element.reset())
  await expect(thumb).toHaveAttribute("aria-valuenow", "40")
})

test("number input steps and resets its submitted value", async ({ page }) => {
  await page.goto("/")
  await page.evaluate(() => {
    const form = document.createElement("form")
    form.id = "number-regression"
    form.style.cssText = "position: fixed; top: 0; left: 0; z-index: 99999"
    form.innerHTML =
      '<naos-number-input name="count" value="2" min="1" max="5" label="Count"></naos-number-input>'
    document.body.append(form)
  })
  const form = page.locator("#number-regression")
  const field = form.locator('[part~="input"]')
  await expect(field).toHaveValue("2")
  await form.locator('[part~="increment"]').click()
  await expect(field).toHaveValue("3")
  expect(
    await form.evaluate((element) => new FormData(element as HTMLFormElement).get("count")),
  ).toBe("3")
  await form.evaluate((element: HTMLFormElement) => element.reset())
  await expect(field).toHaveValue("2")
  expect(
    await form.evaluate((element) => new FormData(element as HTMLFormElement).get("count")),
  ).toBe("2")
})

test("fieldset disabled state does not overwrite a control's own disabled state", async ({
  page,
}) => {
  await page.goto("/")
  await page.evaluate(() => {
    const form = document.createElement("form")
    form.id = "fieldset-regression"
    form.innerHTML = `<fieldset><naos-number-input name="count" value="2" label="Count"></naos-number-input><naos-number-input name="own" value="3" disabled label="Own"></naos-number-input></fieldset>`
    document.body.append(form)
  })
  const fieldset = page.locator("#fieldset-regression fieldset")
  const inherited = fieldset.locator('naos-number-input[name="count"]')
  const own = fieldset.locator('naos-number-input[name="own"]')
  const values = () =>
    page
      .locator("#fieldset-regression")
      .evaluate((form) => Object.fromEntries(new FormData(form as HTMLFormElement)))
  await expect(inherited.locator("input")).toBeEnabled()
  expect(await values()).toEqual({ count: "2" })
  await fieldset.evaluate((element: HTMLFieldSetElement) => {
    element.disabled = true
  })
  await expect(inherited.locator("input")).toBeDisabled()
  await expect(inherited).not.toHaveAttribute("disabled")
  expect(await values()).toEqual({})
  await fieldset.evaluate((element: HTMLFieldSetElement) => {
    element.disabled = false
  })
  await expect(inherited.locator("input")).toBeEnabled()
  await expect(own.locator("input")).toBeDisabled()
  expect(await values()).toEqual({ count: "2" })
  await own.evaluate((element) => element.removeAttribute("disabled"))
  await expect(own.locator("input")).toBeEnabled()
  expect(await values()).toEqual({ count: "2", own: "3" })
})

test("form-associated primitive controls receive disabled fieldset state", async ({ page }) => {
  await page.goto("/")

  await page.evaluate(() => {
    const form = document.createElement("form")
    form.innerHTML = `
      <fieldset disabled>
        <naos-checkbox name="blocked" value="yes" label="Blocked"></naos-checkbox>
        <naos-toggle name="blocked-toggle" value="yes" label="Blocked toggle"></naos-toggle>
        <naos-switch name="blocked-switch" value="yes" label="Blocked switch"></naos-switch>
        <naos-radio-group name="blocked-radio" label="Blocked radio">
          <naos-radio value="yes" label="Yes"></naos-radio>
        </naos-radio-group>
        <naos-toggle-group name="blocked-toggle-group" label="Blocked toggles" multiple>
          <naos-toggle-item value="yes" label="Yes"></naos-toggle-item>
        </naos-toggle-group>
        <naos-segmented-control name="blocked-segmented" label="Blocked segmented">
          <naos-segmented-item value="yes" label="Yes"></naos-segmented-item>
        </naos-segmented-control>
        <naos-select name="blocked-select" label="Blocked select">
          <naos-select-item value="yes" label="Yes"></naos-select-item>
        </naos-select>
        <naos-listbox name="blocked-listbox" label="Blocked listbox">
          <naos-listbox-item value="yes" label="Yes"></naos-listbox-item>
        </naos-listbox>
        <naos-combobox name="blocked-combobox" label="Blocked combobox">
          <naos-combobox-item value="yes" label="Yes"></naos-combobox-item>
        </naos-combobox>
        <naos-number-input name="blocked-number" label="Blocked number" value="2"></naos-number-input>
        <naos-pin-input name="blocked-pin" label="Blocked pin" value="12"></naos-pin-input>
        <naos-tags-input name="blocked-tags" label="Blocked tags" value="docs,preview"></naos-tags-input>
        <naos-file-upload name="blocked-file" label="Blocked file"></naos-file-upload>
        <naos-date-picker name="blocked-date" label="Blocked date" value="2026-06-18"></naos-date-picker>
        <naos-editable name="blocked-note" label="Blocked note" value="Blocked note"></naos-editable>
        <naos-rating-group name="blocked-rating" label="Blocked rating" value="3"></naos-rating-group>
        <naos-slider name="blocked-slider" label="Blocked slider" value="40"></naos-slider>
      </fieldset>
    `
    document.body.append(form)
  })

  const checkboxButton = page.locator("form fieldset naos-checkbox button")
  const radio = page.locator("form fieldset naos-radio")
  const toggleButton = page.locator("form fieldset naos-toggle button")
  const switchInput = page.locator("form fieldset naos-switch input")
  const toggleItem = page.locator("form fieldset naos-toggle-item")
  const segmentedItem = page.locator("form fieldset naos-segmented-item")
  const selectButton = page.locator("form fieldset naos-select button")
  const selectItem = page.locator("form fieldset naos-select-item")
  const listboxItem = page.locator("form fieldset naos-listbox-item")
  const comboboxInput = page.locator("form fieldset naos-combobox input")
  const comboboxButton = page.locator("form fieldset naos-combobox button")
  const comboboxItem = page.locator("form fieldset naos-combobox-item")
  const numberInput = page.locator("form fieldset naos-number-input input")
  const numberIncrement = page.locator("form fieldset naos-number-input [part~='increment']")
  const pinInputField = page.locator("form fieldset naos-pin-input [part~='input']").first()
  const tagsInputField = page.locator("form fieldset naos-tags-input [part~='input']")
  const fileUploadInput = page.locator("form fieldset naos-file-upload [part~='input']")
  const fileUploadTrigger = page.locator("form fieldset naos-file-upload [part~='trigger']")
  const datePickerInput = page.locator("form fieldset naos-date-picker [part~='input']")
  const datePickerTrigger = page.locator("form fieldset naos-date-picker [part~='trigger']")
  const editableInput = page.locator("form fieldset naos-editable [part~='input']")
  const editableEdit = page.locator("form fieldset naos-editable [part~='edit']")
  const ratingRoot = page.locator("form fieldset naos-rating-group [part~='root']")
  const ratingItem = page.locator("form fieldset naos-rating-group [part~='item']").nth(3)
  const sliderThumb = page.locator("form fieldset naos-slider [part~='thumb']")

  await expect(checkboxButton).toBeDisabled()
  await expect(toggleButton).toBeDisabled()
  await expect(switchInput).toBeDisabled()
  await expect(selectButton).toBeDisabled()
  await expect(comboboxInput).toBeDisabled()
  await expect(comboboxButton).toBeDisabled()
  await expect(numberInput).toBeDisabled()
  await expect(numberIncrement).toBeDisabled()
  await expect(pinInputField).toBeDisabled()
  await expect(tagsInputField).toBeDisabled()
  await expect(fileUploadInput).toBeDisabled()
  await expect(fileUploadTrigger).toBeDisabled()
  await expect(datePickerInput).toBeDisabled()
  await expect(datePickerTrigger).toBeDisabled()
  await expect(editableInput).toBeDisabled()
  await expect(editableEdit).toBeDisabled()
  await expect(ratingItem).toHaveAttribute("aria-disabled", "true")
  await expect(sliderThumb).toHaveAttribute("aria-disabled", "true")
  await expect(radio).toHaveAttribute("aria-disabled", "true")
  await expect(toggleItem).toHaveAttribute("aria-disabled", "true")
  await expect(segmentedItem).toHaveAttribute("aria-disabled", "true")
  await expect(selectItem).toHaveAttribute("aria-disabled", "true")
  await expect(listboxItem).toHaveAttribute("aria-disabled", "true")
  await expect(comboboxItem).toHaveAttribute("aria-disabled", "true")
  await checkboxButton.evaluate((button) =>
    button.dispatchEvent(new MouseEvent("click", { bubbles: true })),
  )
  await toggleButton.evaluate((button) =>
    button.dispatchEvent(new MouseEvent("click", { bubbles: true })),
  )
  await radio.evaluate((item) => item.dispatchEvent(new MouseEvent("click", { bubbles: true })))
  await toggleItem.evaluate((item) =>
    item.dispatchEvent(new MouseEvent("click", { bubbles: true })),
  )
  await segmentedItem.evaluate((item) =>
    item.dispatchEvent(new MouseEvent("click", { bubbles: true })),
  )
  await selectItem.evaluate((item) =>
    item.dispatchEvent(new MouseEvent("click", { bubbles: true })),
  )
  await listboxItem.evaluate((item) =>
    item.dispatchEvent(new MouseEvent("click", { bubbles: true })),
  )
  await comboboxItem.evaluate((item) =>
    item.dispatchEvent(new MouseEvent("click", { bubbles: true })),
  )
  await ratingItem.evaluate((item) =>
    item.dispatchEvent(new MouseEvent("click", { bubbles: true })),
  )
  await expect(checkboxButton).toHaveAttribute("data-state", "unchecked")
  await expect(toggleButton).toHaveAttribute("data-state", "off")
  await expect(radio).toHaveAttribute("data-state", "unchecked")
  await expect(toggleItem).toHaveAttribute("data-state", "off")
  await expect(segmentedItem).toHaveAttribute("data-state", "unselected")
  await expect(selectItem).toHaveAttribute("data-state", "unchecked")
  await expect(listboxItem).toHaveAttribute("data-state", "unchecked")
  await expect(comboboxItem).toHaveAttribute("data-state", "unchecked")
  await expect(ratingRoot).toHaveAttribute("data-value", "3")
  await expect(ratingItem).toHaveAttribute("aria-checked", "false")
})

test("declarative shadow dom renders useful DOM before upgrade and hydrates after upgrade", async ({
  page,
}) => {
  await page.goto("/dsd.html?delayUpgrade=1")

  await expect
    .poll(() => page.evaluate(() => customElements.get("demo-counter") === undefined))
    .toBe(true)

  const counter = page.locator("#dsd-counter-case demo-counter")
  const counterButton = counter.locator("button")
  await expect(counterButton).toHaveText("Count: 0")
  await expect(counterButton).toHaveAttribute("data-count", "0")
  await expect(
    counter.evaluate((element) => {
      const root = element.shadowRoot
      if (!root?.querySelector("[data-naos-root]")) return false
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_COMMENT)
      for (let node; (node = walker.nextNode());) {
        if ((node as Comment).data === "naos:text0") return true
      }
      return false
    }),
  ).resolves.toBe(true)

  const toggle = page.locator("#dsd-toggle-case demo-toggle")
  const toggleButton = toggle.locator("button")
  await expect(toggleButton).toHaveAttribute("part", "root control")
  await expect(toggleButton).toHaveAttribute("data-state", "off")
  await expect(toggleButton).toHaveAttribute("aria-pressed", "false")
  await expect(toggleButton.locator("[part~='label']")).toHaveText("Power")
  await expect(toggleButton.locator("[part~='indicator']")).toContainText(["Off"])

  await page.evaluate(() =>
    (
      window as unknown as Window & {
        __naosUpgrade(): Promise<unknown>
      }
    ).__naosUpgrade(),
  )
  await expect
    .poll(() => page.evaluate(() => customElements.get("demo-counter") !== undefined))
    .toBe(true)

  await counterButton.click()
  await expect(counterButton).toHaveText("Count: 1")
  await expect(page.locator("body")).toHaveAttribute("data-last-change", "1")

  await toggleButton.click()
  await expect(toggleButton).toHaveAttribute("data-state", "on")
  await expect(toggleButton.locator("[part~='indicator']")).toContainText([
    "On",
    "Pressed",
    "Active",
  ])
  await expect(page.locator("body")).toHaveAttribute("data-last-toggle", "true")
})

test("declarative shadow dom reports development hydration mismatches", async ({ page }) => {
  const pageErrors: string[] = []
  page.on("pageerror", (error) => {
    pageErrors.push(error.message)
  })

  await page.goto("/dsd.html?delayUpgrade=1")
  await page.locator("#dsd-counter-case demo-counter").evaluate((element) => {
    element.shadowRoot?.querySelector("[data-naos-node='node0']")?.removeAttribute("data-naos-node")
  })

  await page.evaluate(() =>
    (
      window as unknown as Window & {
        __naosUpgrade(): Promise<unknown>
      }
    )
      .__naosUpgrade()
      .catch(() => undefined),
  )

  await expect
    .poll(() => pageErrors.some((message) => message.includes("Naos hydration mismatch")))
    .toBe(true)
})

test("declarative shadow dom remounts on production hydration mismatches", async ({ page }) => {
  const pageErrors: string[] = []
  page.on("pageerror", (error) => {
    pageErrors.push(error.message)
  })

  await page.goto("/dsd.html?delayUpgrade=1")
  const counter = page.locator("#dsd-counter-case demo-counter")
  await counter.evaluate((element) => {
    element.shadowRoot?.querySelector("[data-naos-node='node0']")?.removeAttribute("data-naos-node")
  })

  const counterSourcePath = fileURLToPath(new URL("../src/counter.wc.tsx", import.meta.url))
  const compiled = transformComponent({
    filename: counterSourcePath,
    mode: "production",
    source: readFileSync(counterSourcePath, "utf8"),
  })
  expect(compiled.code).not.toContain("#isDevelopment")
  expect(compiled.code).not.toContain("import.meta.env")

  await page.evaluate(async (productionCode) => {
    const response = await fetch("/src/counter.wc.tsx")
    const devCode = await response.text()
    const runtimeMatch = devCode.match(/from "([^"]*packages\/runtime\/dist\/internal\.mjs)";/)
    if (!runtimeMatch) {
      throw new Error("Could not resolve @naos-ui/runtime/internal URL from Vite dev server")
    }
    const runtimeUrl = new URL(runtimeMatch[1]!, window.location.href).href
    let code = productionCode
    code = code.replaceAll("./counter.wc.css?inline", "data:text/javascript,export default %22%22")
    code = code.replaceAll("@naos-ui/runtime/internal", runtimeUrl)
    const url = URL.createObjectURL(new Blob([code], { type: "text/javascript" }))
    try {
      await import(url)
    } finally {
      URL.revokeObjectURL(url)
    }
  }, compiled.code)

  expect(pageErrors).toEqual([])

  const counterButton = counter.locator("button")
  await expect(counterButton).toHaveText("Count: 0")
  await expect(
    counter.evaluate((element) => Boolean(element.shadowRoot?.querySelector("[data-naos-root]"))),
  ).resolves.toBe(false)

  await counterButton.click()
  await expect(counterButton).toHaveText("Count: 1")
})
