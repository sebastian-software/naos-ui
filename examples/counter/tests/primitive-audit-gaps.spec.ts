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

test("a horizontal radio group also moves on Up and Down (#347)", async ({ page }) => {
  await page.evaluate(() => {
    const group = document.createElement("naos-radio-group")
    group.id = "sizes"
    group.setAttribute("orientation", "horizontal")
    group.innerHTML = `<naos-radio value="s" label="Small"></naos-radio>
      <naos-radio value="m" label="Medium"></naos-radio>`
    document.body.append(group)
  })
  const small = page.getByRole("radio", { name: "Small" })
  const medium = page.getByRole("radio", { name: "Medium" })
  await small.focus()
  await page.keyboard.press("ArrowDown")
  await expect(medium).toBeFocused()
  await expect(medium).toBeChecked()
  await page.keyboard.press("ArrowUp")
  await expect(small).toBeFocused()
})

test("accordion and rating arrows follow RTL (#347)", async ({ page }) => {
  await page.evaluate(() => {
    const area = document.createElement("div")
    area.dir = "rtl"
    area.innerHTML = `<naos-accordion id="rtl-accordion">
        <naos-accordion-item value="one" label="One">A</naos-accordion-item>
        <naos-accordion-item value="two" label="Two">B</naos-accordion-item>
      </naos-accordion>
      <naos-rating-group id="rtl-rating" label="Rating" value="2"></naos-rating-group>`
    document.body.append(area)
  })
  const triggers = page.locator("#rtl-accordion naos-accordion-item [part~='trigger']")
  await expect(
    page.locator("#rtl-accordion").getByRole("heading", { name: "One", exact: true }),
  ).toBeVisible()
  await triggers.first().focus()
  await page.keyboard.press("ArrowLeft")
  await expect(triggers.nth(1)).toBeFocused()

  const rating = page.locator("#rtl-rating")
  await rating.locator("[part~='item'][aria-posinset='2']").focus()
  await page.keyboard.press("ArrowLeft")
  await expect(rating.locator("[part~='root']")).toHaveAttribute("data-value", "3")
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

test("an indeterminate progress doesn't animate with reduced motion (#347)", async ({ page }) => {
  await page.evaluate(() => {
    const progress = document.createElement("naos-progress")
    progress.id = "busy"
    progress.setAttribute("indeterminate", "")
    document.body.append(progress)
  })
  const range = page.locator("#busy [part~='range']")
  await expect(range).toHaveAttribute("data-state", "indeterminate")
  expect(await range.evaluate((element) => element.getAnimations().length)).toBe(0)
})
