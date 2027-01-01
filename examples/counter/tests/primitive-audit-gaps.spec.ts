import { expect, test } from "@playwright/test"

test.beforeEach(async ({ page }) => {
  await page.goto("/")
  await page.emulateMedia({ reducedMotion: "reduce" })
})

test("a non-modal dialog closes on Escape (#347)", async ({ page }) => {
  await page.evaluate(() => {
    const dialog = document.createElement("naos-dialog") as HTMLElement & { modal: boolean }
    dialog.id = "non-modal"
    dialog.modal = false
    dialog.innerHTML = "<p>Saved.</p>"
    document.body.append(dialog)
  })
  const dialog = page.locator("#non-modal")
  const content = dialog.locator("[part~='content']")
  await dialog.locator("[part~='trigger']").click()
  await expect(content).toBeVisible()
  expect(await dialog.locator("dialog").evaluate((native) => native.matches(":modal"))).toBe(false)
  await dialog.locator("[part~='close']").focus()
  await page.keyboard.press("Escape")
  await expect(content).toBeHidden()
})

test("a non-modal dialog closes on Escape from its trigger (#347)", async ({ page }) => {
  await page.evaluate(() => {
    const dialog = document.createElement("naos-dialog") as HTMLElement & { modal: boolean }
    dialog.id = "non-modal-trigger"
    dialog.modal = false
    dialog.innerHTML = "<p>Saved.</p>"
    document.body.append(dialog)
  })
  const dialog = page.locator("#non-modal-trigger")
  const trigger = dialog.locator("[part~='trigger']")
  await trigger.focus()
  await page.keyboard.press("Enter")
  await expect(dialog.locator("[part~='content']")).toBeVisible()
  // A non-modal dialog leaves the page usable, so focus can go back to the trigger.
  await trigger.focus()
  await page.keyboard.press("Escape")
  await expect(dialog.locator("[part~='content']")).toBeHidden()
})

test("a dialog is described by a plain message, not by a form (#347)", async ({ page }) => {
  await page.evaluate(() => {
    const message = document.createElement("naos-dialog")
    message.id = "message-dialog"
    message.innerHTML = "<p>This can't be undone.</p>"
    const form = document.createElement("naos-dialog")
    form.id = "form-dialog"
    form.innerHTML = "<form><label>Name <input /></label></form>"
    document.body.append(message, form)
  })
  await expect(page.locator("#message-dialog dialog")).toHaveAttribute(
    "aria-describedby",
    "description",
  )
  await expect(page.locator("#form-dialog dialog")).not.toHaveAttribute("aria-describedby", /.*/)
  await page.locator("#form-dialog").evaluate((element) => {
    element.innerHTML = "Just text now."
  })
  await expect(page.locator("#form-dialog dialog")).toHaveAttribute(
    "aria-describedby",
    "description",
  )
})

test("a popover is described by a plain message, not by a form (#660)", async ({ page }) => {
  await page.evaluate(() => {
    const message = document.createElement("naos-popover")
    message.id = "message-popover"
    message.innerHTML = "<p>Only people in your team can see this.</p>"
    const form = document.createElement("naos-popover")
    form.id = "form-popover"
    form.innerHTML = "<label>Owner <input /></label>"
    document.body.append(message, form)
  })
  const message = page.locator("#message-popover [role='dialog']")
  const form = page.locator("#form-popover [role='dialog']")
  await expect(message).toHaveAttribute("aria-describedby", "description")
  await expect(form).not.toHaveAttribute("aria-describedby", /.*/)
  await page.locator("#form-popover").evaluate((element) => {
    element.innerHTML = "Just text now."
  })
  await expect(form).toHaveAttribute("aria-describedby", "description")
})

for (const tag of ["naos-popover", "naos-dialog"]) {
  test(`${tag} looks at its content again before focus moves in (#660)`, async ({ page }) => {
    await page.evaluate((tag) => {
      const overlay = document.createElement(tag)
      overlay.id = "late-form"
      overlay.toggleAttribute("modal", true)
      overlay.innerHTML = `<div id="late-body">Loading</div>`
      document.body.append(overlay)
    }, tag)
    const described = page.locator("#late-form [aria-describedby='description']")
    await expect(described).toHaveCount(1)
    const describedOnFocus = await page.locator("#late-form").evaluate((overlay) => {
      // The slotted element stays the same, so there is no `slotchange`.
      document.getElementById("late-body")!.innerHTML = "<label>Name <input /></label>"
      const root = overlay.shadowRoot!
      const onFocus: boolean[] = []
      const content = root.querySelector("dialog, [role='dialog']")!
      content.addEventListener("focusin", () => {
        onFocus.push(content.hasAttribute("aria-describedby"))
      })
      root.querySelector<HTMLElement>("[aria-haspopup='dialog']")!.click()
      return onFocus
    })
    expect(describedOnFocus[0]).toBe(false)
    await expect(page.locator("#late-form input")).toBeVisible()
    await expect(described).toHaveCount(0)
  })

  test(`${tag} that starts open has no form as its description (#660)`, async ({ page }) => {
    const describedOnFocus = await page.evaluate((tag) => {
      const onFocus: boolean[] = []
      const overlay = document.createElement(tag)
      overlay.toggleAttribute("modal", true)
      overlay.toggleAttribute("open", true)
      overlay.innerHTML = "<label>Name <input /></label>"
      document.addEventListener("focusin", () => {
        const content = overlay.shadowRoot!.querySelector("dialog, [role='dialog']")!
        onFocus.push(content.hasAttribute("aria-describedby"))
      })
      document.body.append(overlay)
      return onFocus
    }, tag)
    expect(describedOnFocus[0]).toBe(false)
  })
}

for (const tag of ["naos-popover", "naos-dialog"]) {
  test(`${tag} finds a form that another component forwards to it (#660)`, async ({ page }) => {
    const described = await page.evaluate(async (tag) => {
      const describedBy = (markup: string, content: string) => {
        const wrapper = document.createElement("div")
        wrapper.innerHTML = content
        const root = wrapper.attachShadow({ mode: "open" })
        root.innerHTML = `<${tag}>${markup}</${tag}>`
        document.body.append(wrapper)
        return () =>
          root
            .querySelector(tag)!
            .shadowRoot!.querySelector("dialog, [role='dialog']")!
            .getAttribute("aria-describedby")
      }
      const nested = `<div><slot name="form"><button>Fallback</button></slot></div>`
      const checks = [
        describedBy(nested, `<input slot="form">`),
        describedBy(nested, `<p slot="form">Saved.</p>`),
        describedBy(nested, ""),
        describedBy(`<div><naos-dropdown></naos-dropdown></div>`, ""),
      ]
      await new Promise((resolve) => setTimeout(resolve, 50))
      return checks.map((check) => check())
    }, tag)
    expect(described).toEqual([null, "description", null, null])
  })
}

test("a hover card stays open while focus moves into it (#347)", async ({ page }) => {
  await page.evaluate(() => {
    const card = document.createElement("naos-hover-card")
    card.id = "card"
    card.setAttribute("close-delay", "50")
    card.innerHTML = `Profile <button type="button">Follow</button>`
    document.body.append(card)
  })
  const card = page.locator("#card")
  const trigger = card.locator("[part~='trigger']")
  const content = card.locator("[part~='content']")
  await expect(trigger).toHaveAttribute(
    "aria-describedby",
    (await content.getAttribute("id")) ?? "missing",
  )
  await trigger.focus()
  await expect(content).toBeVisible()
  // Focus moves the way Tab would; WebKit's default Tab order skips buttons.
  const follow = card.getByRole("button", { name: "Follow" })
  await follow.focus()
  await expect(follow).toBeFocused()
  await page.waitForTimeout(200)
  await expect(content).toBeVisible()
  await trigger.focus()
  await expect(trigger).toBeFocused()
  await page.waitForTimeout(200)
  await expect(content).toBeVisible()
  await trigger.blur()
  await expect(content).toBeHidden()
})

test("a toast pushed out of view is queued, not unmounted (#348)", async ({ page }) => {
  await page.evaluate(() => {
    document.querySelectorAll("naos-toast-root").forEach((root) => root.remove())
    const area = document.createElement("div")
    area.id = "toast-queue"
    area.innerHTML =
      `<naos-toast-root></naos-toast-root>` +
      Array.from(
        { length: 5 },
        (_, i) => `<naos-toast label="Add ${i}" title="Toast ${i}" duration="60000"></naos-toast>`,
      ).join("")
    document.body.append(area)
    const statuses: string[] = []
    ;(window as unknown as { toastStatuses: string[] }).toastStatuses = statuses
    area
      .querySelector("naos-toast-root")!
      .addEventListener("naos-status-change", (event) =>
        statuses.push((event as CustomEvent<{ status: string }>).detail.status),
      )
  })
  const triggers = page.locator("#toast-queue naos-toast button")
  for (let i = 0; i < 5; i++) await triggers.nth(i).click()
  const statuses = () =>
    page.evaluate(() => (window as unknown as { toastStatuses: string[] }).toastStatuses)
  await expect.poll(statuses).toContain("queued")
  expect(await statuses()).not.toContain("unmounted")
  expect((await statuses()).filter((status) => status === "visible")).toHaveLength(5)
})
