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
      // Hold the move at 15%, so the row sits still between its old and new
      // slot even if a frame passes before the second pass runs.
      for (const animation of running) {
        animation.pause()
        animation.currentTime = Number(animation.effect?.getTiming().duration) * 0.15
      }
      const before = row.getBoundingClientRect()
      mutate()
      // The next pass runs in a microtask after the mutation.
      await Promise.resolve()
      await Promise.resolve()
      // Compare with where the new move starts, not where it has got to.
      for (const animation of row.getAnimations()) {
        animation.pause()
        animation.currentTime = 0
      }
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
      // Hold the move, so a frame passing before the next one doesn't count.
      for (const animation of running) {
        animation.pause()
        animation.currentTime = Number(animation.effect?.getTiming().duration) * 0.15
      }
      const before = row.getBoundingClientRect()
      mutate()
      // The update pass and its FLIP run in a microtask after the state write.
      await Promise.resolve()
      await Promise.resolve()
      // Compare with where the new move starts, not where it has got to.
      for (const animation of row.getAnimations()) {
        animation.pause()
        animation.currentTime = 0
      }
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
  // One session drives the full gallery, so overlays also have to coexist on a page.
  await page.goto("/")
  await page.evaluate(() => {
    window.__naosPrimitiveEvents = []
    for (const type of ["naos-create", "naos-open-change", "naos-select", "naos-status-change"]) {
      document.addEventListener(type, (event) => {
        if (event instanceof CustomEvent) {
          window.__naosPrimitiveEvents?.push({ detail: event.detail, type })
        }
      })
    }
  })

  const section = page.locator("#primitive-package-case")
  const menu = section.locator("naos-menu")
  const menuTrigger = menu.locator("button")
  const menuContent = menu.locator("[part~='content']")
  const menuItems = menu.locator("naos-menu-item")
  const contextMenu = section.locator("naos-context-menu")
  const contextMenuTrigger = contextMenu.locator("[part~='trigger']")
  const contextMenuContent = contextMenu.locator("[part~='content']")
  const contextMenuItems = contextMenu.locator("naos-menu-item")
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
  const toast = section.locator("naos-toast")
  const toastTrigger = toast.locator("[part~='trigger']")
  const toastRoot = section.locator("naos-toast-root")
  const toastRegion = toastRoot.locator("[part~='root']")
  const toastItems = toastRoot.locator("[part~='toast']")
  const dropdown = section.locator("naos-dropdown")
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
  await expect(toastTrigger).toHaveAttribute("data-type", "success")
  await expect(toastRegion).toHaveAttribute("role", "region")
  await expect(toastRegion).toHaveAttribute("data-count", "0")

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
