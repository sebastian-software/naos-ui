import { expect, test } from "@playwright/test"

test("popover isolates nested dismissal and reconnects while open", async ({ page }) => {
  await page.goto("/")
  await page.emulateMedia({ reducedMotion: "reduce" })
  await page.evaluate(() => {
    const container = document.createElement("div")
    container.innerHTML = `<naos-popover id="overlay-parent" modal><naos-popover id="overlay-child">Child content</naos-popover></naos-popover>`
    document.body.append(container)
    for (const element of container.querySelectorAll("naos-popover")) {
      ;(element as unknown as HTMLElement & { changes: boolean[] }).changes = []
      element.addEventListener("naos-open-change", (event) => {
        if (event.target === element) {
          ;(element as unknown as HTMLElement & { changes: boolean[] }).changes.push(
            (event as CustomEvent<{ open: boolean }>).detail.open,
          )
        }
      })
    }
  })
  const parent = page.locator("#overlay-parent")
  const child = page.locator("#overlay-child")
  const parentTrigger = parent.locator("[part~='trigger']").first()
  const childTrigger = child.locator("[part~='trigger']").first()
  const parentContent = parent.locator("[part~='content']").first()
  const childContent = child.locator("[part~='content']").first()
  const changes = (locator: typeof parent) =>
    locator.evaluate(
      (element) => (element as unknown as HTMLElement & { changes: boolean[] }).changes,
    )

  await parentTrigger.click()
  await childTrigger.click()
  await expect(childContent).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(childContent).toBeHidden()
  await expect(parentContent).toBeVisible()
  expect(await changes(parent)).toEqual([true])
  expect(await changes(child)).toEqual([true, false])
  await page.keyboard.press("Escape")
  await expect(parentContent).toBeHidden()
  await expect(parentTrigger).toBeFocused()
  expect(await changes(parent)).toEqual([true, false])

  await parentTrigger.click()
  await expect(parentContent).toBeVisible()
  await parent.evaluate((element) => {
    const container = element.parentElement!
    element.remove()
    container.append(element)
  })
  await parentTrigger.click()
  await page.keyboard.press("Escape")
  await expect(parentContent).toBeHidden()
})

test("outside press leaves focus on the field the user clicked (#298)", async ({ page }) => {
  await page.goto("/")
  await page.emulateMedia({ reducedMotion: "reduce" })
  await page.evaluate(() => {
    const field = document.createElement("input")
    field.id = "overlay-field"
    field.setAttribute("aria-label", "Name")
    const popover = document.createElement("naos-popover")
    popover.id = "initial-overlay"
    popover.setAttribute("open", "")
    document.body.append(field, popover)
  })
  const popover = page.locator("#initial-overlay")
  const content = popover.locator("[part~='content']")
  const field = page.locator("#overlay-field")
  await expect(content).toBeVisible()
  await field.click()
  await expect(content).toBeHidden()
  await page.keyboard.type("xyz")
  await expect(field).toBeFocused()
  await expect(field).toHaveValue("xyz")
})

test("outside press on blank page returns focus from the popover to its trigger", async ({
  page,
}) => {
  await page.goto("/")
  await page.emulateMedia({ reducedMotion: "reduce" })
  await page.evaluate(() => {
    const popover = document.createElement("naos-popover")
    popover.id = "focus-overlay"
    popover.innerHTML = `<button id="inside-overlay">Inside</button>`
    document.body.prepend(popover)
  })
  const popover = page.locator("#focus-overlay")
  const trigger = popover.locator("[part~='trigger']")
  const content = popover.locator("[part~='content']")
  await trigger.click()
  await expect(content).toBeVisible()
  await page.locator("#inside-overlay").focus()
  const box = (await content.boundingBox())!
  await page.mouse.click(box.x + box.width + 200, box.y + box.height + 200)
  await expect(content).toBeHidden()
  await expect(trigger).toBeFocused()
})

test("popover applies an .open veto from its own open-change listener (#301)", async ({ page }) => {
  await page.goto("/")
  await page.emulateMedia({ reducedMotion: "reduce" })
  await page.evaluate(() => {
    const popover = document.createElement("naos-popover") as unknown as HTMLElement & {
      open: boolean
      veto: boolean
    }
    popover.id = "veto-popover"
    popover.veto = true
    popover.addEventListener("naos-open-change", (event) => {
      if (popover.veto && (event as CustomEvent<{ open: boolean }>).detail.open)
        popover.open = false
    })
    document.body.prepend(popover)
  })
  const popover = page.locator("#veto-popover")
  const content = popover.locator("[part~='content']")
  const trigger = popover.locator("[part~='trigger']")
  const isOpen = () =>
    popover.evaluate((element) => (element as HTMLElement & { open: boolean }).open)
  await trigger.click()
  await expect(content).toBeHidden()
  expect(await isOpen()).toBe(false)

  await popover.evaluate((element) => {
    ;(element as HTMLElement & { veto: boolean }).veto = false
  })
  await trigger.click()
  await expect(content).toBeVisible()
  expect(await isOpen()).toBe(true)
})

test("modal popover locks page scroll, traps Tab focus, and consumes outside clicks", async ({
  page,
}) => {
  await page.goto("/")
  await page.emulateMedia({ reducedMotion: "reduce" })
  await page.evaluate(() => {
    document.body.style.minHeight = "4000px"
    const area = document.createElement("div")
    area.innerHTML = `
      <naos-popover id="modal-popover" modal>
        <input id="modal-first" aria-label="First" />
        <button id="modal-second" type="button">Second</button>
      </naos-popover>
      <button id="outside-action" type="button" style="position: fixed; right: 24px; top: 24px">Outside</button>
    `
    document.body.prepend(area)
    const outside = document.getElementById("outside-action") as HTMLButtonElement & {
      clicks: number
    }
    outside.clicks = 0
    outside.addEventListener("click", () => {
      outside.clicks += 1
    })
  })

  const popover = page.locator("#modal-popover")
  const trigger = popover.locator("[part~='trigger']")
  const content = popover.locator("[part~='content']")
  const close = popover.locator("[part~='close']")
  const first = page.locator("#modal-first")
  const second = page.locator("#modal-second")
  const outside = page.locator("#outside-action")
  const overflow = () => page.evaluate(() => getComputedStyle(document.documentElement).overflow)

  await trigger.click()
  await expect(content).toBeVisible()
  await expect(content).toHaveAttribute("aria-modal", "true")
  expect(await overflow()).toBe("hidden")

  await page.mouse.move(8, 8)
  await page.mouse.wheel(0, 500)
  await page.waitForTimeout(150)
  expect(await page.evaluate(() => scrollY)).toBe(0)

  // Tab and Shift+Tab wrap strictly inside the modal popover.
  await first.focus()
  await expect(first).toBeFocused()
  await page.keyboard.press("Tab")
  await expect(second).toBeFocused()
  await page.keyboard.press("Tab")
  await expect(close).toBeFocused()
  await page.keyboard.press("Shift+Tab")
  await expect(second).toBeFocused()

  // Programmatic focus outside is pulled back into the modal popover.
  await outside.evaluate((button: HTMLElement) => button.focus())
  await expect(outside).not.toBeFocused()

  // Clicking an outside button dismisses the modal popover without firing its click handler.
  await outside.click()
  await expect(content).toBeHidden()
  await expect(trigger).toBeFocused()
  expect(
    await outside.evaluate((el) => (el as HTMLButtonElement & { clicks: number }).clicks),
  ).toBe(0)
  await expect.poll(overflow).not.toBe("hidden")

  // Removing an open modal popover also releases the scroll lock.
  await trigger.click()
  await expect(content).toBeVisible()
  expect(await overflow()).toBe("hidden")
  await popover.evaluate((el) => el.remove())
  await expect.poll(overflow).not.toBe("hidden")
})

test("closing a parent popover programmatically cascades to open nested children", async ({
  page,
}) => {
  await page.goto("/")
  await page.emulateMedia({ reducedMotion: "reduce" })
  await page.evaluate(() => {
    const area = document.createElement("div")
    area.innerHTML = `
      <naos-popover id="sibling-popover" label="Sibling">Sibling body</naos-popover>
      <naos-popover id="cascade-parent" label="Parent">
        <naos-popover id="cascade-child" label="Child">Child body</naos-popover>
      </naos-popover>
    `
    document.body.prepend(area)
  })

  const sibling = page.locator("#sibling-popover")
  const parent = page.locator("#cascade-parent")
  const child = page.locator("#cascade-child")

  await sibling.locator("[part~='trigger']").click()
  await expect(sibling.locator("[part~='content']")).toBeVisible()
  await parent.locator("[part~='trigger']").first().click()
  await expect(parent.locator("[part~='content']").first()).toBeVisible()
  await child.locator("[part~='trigger']").click()
  await expect(child.locator("[part~='content']")).toBeVisible()

  // Programmatically closing the parent closes the nested child too.
  await parent.evaluate((el) => {
    ;(el as HTMLElement & { open: boolean }).open = false
  })
  await expect(parent.locator("[part~='content']").first()).toBeHidden()
  await expect(child.locator("[part~='content']")).toBeHidden()
  expect(await child.evaluate((el) => (el as HTMLElement & { open: boolean }).open)).toBe(false)

  // No orphaned child remains in the layer stack, so Escape closes the sibling right away.
  await page.keyboard.press("Escape")
  await expect(sibling.locator("[part~='content']")).toBeHidden()
})
