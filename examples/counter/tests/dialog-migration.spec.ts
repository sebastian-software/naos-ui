import { expect, test } from "@playwright/test"

test("dialog preserves modal dismissal, focus and reconnect", async ({ page }) => {
  await page.goto("/")
  await page.emulateMedia({ reducedMotion: "reduce" })
  await page.evaluate(() => {
    const container = document.createElement("div")
    container.innerHTML = `<naos-dialog id="migration-dialog"><button>Inside</button></naos-dialog>`
    document.body.append(container)
    const dialog = container.firstElementChild as HTMLElement & { changes: boolean[] }
    dialog.changes = []
    dialog.addEventListener("naos-open-change", (event) => {
      if (event.target === dialog)
        dialog.changes.push((event as CustomEvent<{ open: boolean }>).detail.open)
    })
  })
  const dialog = page.locator("#migration-dialog")
  const trigger = dialog.locator("[part~='trigger']")
  const content = dialog.locator("[part~='content']")
  const native = dialog.locator("dialog")
  await trigger.click()
  await expect(content).toBeVisible()
  await expect(native).toHaveRole("dialog")
  await expect(native).toHaveAttribute("aria-modal", "true")
  await page.keyboard.press("Escape")
  await expect(content).toBeHidden()
  await expect(trigger).toBeFocused()
  expect(
    await dialog.evaluate((element) => (element as HTMLElement & { changes: boolean[] }).changes),
  ).toEqual([true, false])
  await trigger.click()
  await expect(content).toBeVisible()
  await dialog.evaluate((element) => {
    const parent = element.parentElement!
    element.remove()
    parent.append(element)
  })
  await expect(content).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(content).toBeHidden()
})

test("alert dialog names and describes its prompt, focuses cancel and restores nested focus", async ({
  browserName,
  page,
}) => {
  await page.goto("/")
  await page.emulateMedia({ reducedMotion: "reduce" })
  await page.evaluate(() => {
    const outer = document.createElement("naos-dialog")
    outer.id = "outer-dialog"
    outer.innerHTML = `<naos-dialog id="alert-dialog" alert title="Delete project?" description="This cannot be undone."><span slot="trigger">Delete</span><span slot="close">Cancel</span><button slot="actions" id="confirm">Delete project</button></naos-dialog>`
    document.body.append(outer)
  })
  const outer = page.locator("#outer-dialog")
  const alert = page.locator("#alert-dialog")
  const outerTrigger = outer.locator("[part~='trigger']").first()
  await outerTrigger.click()
  const trigger = alert.locator("[part~='trigger']")
  const isDarwinWebKit = process.platform === "darwin" && browserName === "webkit"
  // macOS WebKit does not focus buttons on mouse click (and blurs them on mousedown),
  // leaving outer's close button as the pre-open active element that native <dialog>
  // restores to. Activating via keyboard keeps trigger as the pre-open focused control.
  if (isDarwinWebKit) {
    await trigger.focus()
    await trigger.press("Enter")
  } else {
    await trigger.click()
  }
  const content = alert.locator("[part~='content']")
  const native = alert.locator("dialog")
  const cancel = alert.locator("[part~='close']")
  await expect(native).toHaveRole("alertdialog")
  await expect(native).toHaveAccessibleName("Delete project?")
  await expect(native).toHaveAccessibleDescription("This cannot be undone.")
  await expect(cancel).toBeFocused()
  // WebKit on macOS skips buttons on plain Tab unless Full Keyboard Access is on.
  const tabKey = isDarwinWebKit ? "Alt+Tab" : "Tab"
  await page.keyboard.press(tabKey)
  await expect(alert.locator("#confirm")).toBeFocused()
  await page.keyboard.press(`Shift+${tabKey}`)
  await expect(cancel).toBeFocused()
  await page.mouse.click(2, 2)
  await page.waitForTimeout(100)
  await expect(content).toBeVisible()
  await expect(outer.locator("[part~=content]").first()).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(content).toBeHidden()
  await expect(trigger).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(outerTrigger).toBeFocused()
})

test("alert dialog ignores outside presses", async ({ page }) => {
  await page.goto("/")
  await page.emulateMedia({ reducedMotion: "reduce" })
  await page.evaluate(() => {
    const dialog = document.createElement("naos-dialog")
    dialog.id = "outside-alert"
    dialog.setAttribute("alert", "")
    document.body.append(dialog)
  })
  const dialog = page.locator("#outside-alert")
  await dialog.locator("[part~='trigger']").click()
  const content = dialog.locator("[part~='content']")
  await expect(content).toBeVisible()
  await page.mouse.click(2, 2)
  await expect(content).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(content).toBeHidden()
})

test("initially open alert reconnects and can return to ordinary dialog semantics", async ({
  page,
}) => {
  await page.goto("/")
  await page.emulateMedia({ reducedMotion: "reduce" })
  await page.evaluate(() => {
    const dialog = document.createElement("naos-dialog")
    dialog.id = "initial-alert"
    dialog.setAttribute("alert", "")
    dialog.setAttribute("open", "")
    document.body.append(dialog)
  })
  const dialog = page.locator("#initial-alert")
  const content = dialog.locator("[part~='content']")
  const native = dialog.locator("dialog")
  const cancel = dialog.locator("[part~='close']")
  await expect(native).toHaveRole("alertdialog")
  await expect(cancel).toBeFocused()
  await dialog.evaluate((el) => {
    const parent = el.parentElement!
    el.remove()
    parent.append(el)
  })
  await expect(content).toBeVisible()
  await expect(cancel).toBeFocused()
  await dialog.evaluate((el) => el.removeAttribute("alert"))
  await expect(native).toHaveRole("dialog")
})

test("removing an open nested dialog leaves ordinary outside dismissal enabled", async ({
  page,
}) => {
  await page.goto("/")
  await page.emulateMedia({ reducedMotion: "reduce" })
  await page.evaluate(() => {
    const outer = document.createElement("naos-dialog")
    outer.id = "remove-outer"
    outer.innerHTML = '<naos-dialog id="remove-inner" alert></naos-dialog>'
    document.body.append(outer)
  })
  const outer = page.locator("#remove-outer")
  const inner = page.locator("#remove-inner")
  await outer.locator("[part~='trigger']").first().click()
  await inner.locator("[part~='trigger']").click()
  await expect(inner.locator("[part~='content']")).toBeVisible()
  await inner.evaluate((el) => el.remove())
  await page.mouse.click(2, 2)
  await expect(outer.locator("[part~='content']")).toBeHidden()
})

test("modal dialog keeps the page behind it from scrolling", async ({ page }) => {
  await page.goto("/")
  await page.emulateMedia({ reducedMotion: "reduce" })
  await page.evaluate(() => {
    const dialog = document.createElement("naos-dialog")
    dialog.id = "scroll-dialog"
    document.body.prepend(dialog)
    document.body.style.minHeight = "5000px"
  })
  const dialog = page.locator("#scroll-dialog")
  await dialog.locator("[part~='trigger']").click()
  await expect(dialog.locator("[part~='content']")).toBeVisible()
  await page.mouse.move(8, 8)
  await page.mouse.wheel(0, 600)
  await page.waitForTimeout(200)
  expect(await page.evaluate(() => scrollY)).toBe(0)
  await page.keyboard.press("Escape")
  await expect(dialog.locator("[part~='content']")).toBeHidden()
  await page.mouse.wheel(0, 600)
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(0)
})

test("modal dialogs inside a shadow root lock page scroll until the last closes (#300)", async ({
  page,
}) => {
  await page.goto("/")
  await page.emulateMedia({ reducedMotion: "reduce" })
  await page.evaluate(() => {
    const shell = document.createElement("div")
    shell.id = "dialog-shell"
    document.body.prepend(shell)
    document.body.style.minHeight = "5000px"
    shell.attachShadow({ mode: "open" }).innerHTML =
      `<naos-dialog id="shadow-dialog"></naos-dialog><naos-dialog id="other-dialog"></naos-dialog>`
  })
  const overflow = () => page.evaluate(() => getComputedStyle(document.documentElement).overflow)
  const dialog = page.locator("#shadow-dialog")
  const other = page.locator("#other-dialog")
  await dialog.locator("[part~='trigger']").click()
  await expect(dialog.locator("[part~='content']")).toBeVisible()
  expect(await overflow()).toBe("hidden")
  await page.mouse.move(8, 8)
  await page.mouse.wheel(0, 600)
  await page.waitForTimeout(200)
  expect(await page.evaluate(() => scrollY)).toBe(0)

  // A second open dialog holds the lock after the first one is removed.
  await other.evaluate((element) => {
    ;(element as HTMLElement & { open: boolean }).open = true
  })
  await expect(other.locator("[part~='content']")).toBeVisible()
  await dialog.evaluate((element) => element.remove())
  expect(await overflow()).toBe("hidden")
  await page.keyboard.press("Escape")
  await expect(other.locator("[part~='content']")).toBeHidden()
  await expect.poll(overflow).not.toBe("hidden")
  await page.mouse.move(12, 12)
  await page.mouse.wheel(0, 600)
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(0)
})

test("dialog .open follows the dialog and opens or closes it on writes (#301)", async ({
  page,
}) => {
  await page.goto("/")
  await page.emulateMedia({ reducedMotion: "reduce" })
  await page.evaluate(() => {
    const dialog = document.createElement("naos-dialog")
    dialog.id = "property-dialog"
    document.body.append(dialog)
  })
  const dialog = page.locator("#property-dialog")
  const content = dialog.locator("[part~='content']")
  const isOpen = () =>
    dialog.evaluate((element) => (element as HTMLElement & { open: boolean }).open)
  await dialog.evaluate((element) => {
    ;(element as HTMLElement & { open: boolean }).open = true
  })
  await expect(content).toBeVisible()
  expect(await isOpen()).toBe(true)
  await expect
    .poll(() => page.evaluate(() => getComputedStyle(document.documentElement).overflow))
    .toBe("hidden")
  await page.keyboard.press("Escape")
  await expect(content).toBeHidden()
  expect(await isOpen()).toBe(false)
  await dialog.locator("[part~='trigger']").click()
  await expect(content).toBeVisible()
  await dialog.evaluate((element) => {
    ;(element as HTMLElement & { open: boolean }).open = false
  })
  await expect(content).toBeHidden()
  expect(await isOpen()).toBe(false)
  await expect
    .poll(() => page.evaluate(() => getComputedStyle(document.documentElement).overflow))
    .not.toBe("hidden")

  // A prop change after connecting applies to the next .open write.
  await dialog.evaluate((element) => {
    const host = element as HTMLElement & { modal: boolean; open: boolean }
    host.modal = false
    host.open = true
  })
  await expect(content).toBeVisible()
  expect(await dialog.locator("dialog").evaluate((native) => native.matches(":modal"))).toBe(false)
})

test("dialog applies an .open veto from its own open-change listener (#301)", async ({ page }) => {
  await page.goto("/")
  await page.emulateMedia({ reducedMotion: "reduce" })
  await page.evaluate(() => {
    const dialog = document.createElement("naos-dialog") as unknown as HTMLElement & {
      open: boolean
      veto: boolean
    }
    dialog.id = "veto-dialog"
    dialog.veto = true
    dialog.addEventListener("naos-open-change", (event) => {
      if (dialog.veto && (event as CustomEvent<{ open: boolean }>).detail.open) dialog.open = false
    })
    document.body.append(dialog)
  })
  const dialog = page.locator("#veto-dialog")
  const content = dialog.locator("[part~='content']")
  const trigger = dialog.locator("[part~='trigger']")
  const isOpen = () =>
    dialog.evaluate((element) => (element as HTMLElement & { open: boolean }).open)
  await trigger.click()
  await expect(content).toBeHidden()
  expect(await isOpen()).toBe(false)
  await expect
    .poll(() => page.evaluate(() => getComputedStyle(document.documentElement).overflow))
    .not.toBe("hidden")

  await dialog.evaluate((element) => {
    ;(element as HTMLElement & { veto: boolean }).veto = false
  })
  await trigger.click()
  await expect(content).toBeVisible()
  expect(await isOpen()).toBe(true)
})

test("dialog settles .open writes made while it opens or closes (#301)", async ({ page }) => {
  await page.goto("/")
  await page.emulateMedia({ reducedMotion: "reduce" })
  await page.evaluate(() => {
    const dialog = document.createElement("naos-dialog") as unknown as HTMLElement & {
      open: boolean
      mode: "microtask-veto" | "keep-open" | "none"
    }
    dialog.id = "settle-dialog"
    dialog.mode = "microtask-veto"
    dialog.addEventListener("naos-open-change", (event) => {
      const open = (event as CustomEvent<{ open: boolean }>).detail.open
      if (dialog.mode === "microtask-veto" && open) queueMicrotask(() => (dialog.open = false))
      if (dialog.mode === "keep-open" && !open) {
        dialog.mode = "none"
        dialog.open = true
      }
    })
    document.body.append(dialog)
  })
  const dialog = page.locator("#settle-dialog")
  const content = dialog.locator("[part~='content']")
  const trigger = dialog.locator("[part~='trigger']")
  const isOpen = () =>
    dialog.evaluate((element) => (element as HTMLElement & { open: boolean }).open)
  const overflow = () => page.evaluate(() => getComputedStyle(document.documentElement).overflow)

  // A listener's microtask vetoes the open after the event has returned.
  await trigger.click()
  await expect(content).toBeHidden()
  expect(await isOpen()).toBe(false)
  await expect.poll(overflow).not.toBe("hidden")

  // A listener keeps the dialog open while it is closing.
  await dialog.evaluate((element) => {
    ;(element as unknown as { mode: string }).mode = "keep-open"
  })
  await trigger.click()
  await expect(content).toBeVisible()
  await dialog.locator("[part~='close']").click()
  await page.waitForTimeout(200)
  await expect(content).toBeVisible()
  expect(await isOpen()).toBe(true)

  // With no listener left, it closes normally.
  await dialog.locator("[part~='close']").click()
  await expect(content).toBeHidden()
  expect(await isOpen()).toBe(false)
  await expect.poll(overflow).not.toBe("hidden")
})

test("dialog reports an open and close in the same task, but not a reconnect", async ({ page }) => {
  await page.goto("/")
  const changes = await page.evaluate(async () => {
    const dialog = document.createElement("naos-dialog")
    document.body.append(dialog)
    const log: boolean[] = []
    dialog.addEventListener("naos-open-change", (event) => {
      log.push((event as CustomEvent<{ open: boolean }>).detail.open)
    })
    const trigger = dialog.shadowRoot!.querySelector<HTMLButtonElement>("[part~=trigger]")!
    trigger.click()
    dialog.shadowRoot!.querySelector("dialog")!.requestClose()
    trigger.click()
    dialog.remove()
    document.body.append(dialog)
    await new Promise((resolve) => setTimeout(resolve, 100))
    return log
  })
  expect(changes).toEqual([true, false, true])
})
