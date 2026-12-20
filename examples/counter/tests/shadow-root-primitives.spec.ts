import { expect, test, type Locator, type Page } from "@playwright/test"

import { focusIsInside, mountModes, mountPrimitives } from "./mount-modes.js"

// The key interaction checks for overlay and form primitives, run once in the
// light DOM and once inside another element's open shadow root (#343). Naos
// apps render primitives in their components' shadow roots, where outside
// presses are retargeted and the document can't see the focused element.

const formData = (form: Locator, name: string) =>
  form.evaluate((element, name) => new FormData(element as HTMLFormElement).getAll(name), name)

const recordEvents = (element: Locator, type: string) =>
  element.evaluate((node, type) => {
    const log: unknown[] = []
    node.setAttribute("data-log", "[]")
    node.addEventListener(type, (event) => {
      log.push((event as CustomEvent).detail)
      node.setAttribute("data-log", JSON.stringify(log))
    })
  }, type)

// Keeps the outside target clear of listboxes that open below their trigger.
const outsideStyle = "position: fixed; right: 24px; top: 24px"

/** Clicks a blank spot of the page, well past the right edge of `box`. */
async function clickBesides(page: Page, box: Locator) {
  const rect = (await box.boundingBox())!
  await page.mouse.click(rect.x + rect.width + 200, rect.y + rect.height + 200)
}

for (const mode of mountModes) {
  test.describe(`primitives in the ${mode}`, () => {
    test("dialog traps focus, restores it, dismisses outside and locks scroll", async ({
      page,
    }) => {
      const host = await mountPrimitives(
        page,
        mode,
        `<naos-dialog id="modal"><input id="first" aria-label="First"><input id="second" aria-label="Second"></naos-dialog>
         <button id="outside" type="button" style="${outsideStyle}">Outside</button>`,
      )
      await page.evaluate(() => (document.body.style.minHeight = "5000px"))
      const dialog = host.locator("#modal")
      const trigger = dialog.locator("[part~='trigger']")
      const content = dialog.locator("[part~='content']")
      const overflow = () =>
        page.evaluate(() => getComputedStyle(document.documentElement).overflow)

      await trigger.click()
      await expect(content).toBeVisible()
      await expect(dialog.locator("dialog")).toHaveAttribute("aria-modal", "true")
      const modal = dialog.locator("dialog")
      await expect.poll(() => focusIsInside(modal)).toBe(true)
      // The rest of the page is inert, the outside button included.
      await host.locator("#outside").evaluate((button: HTMLElement) => button.focus())
      expect(await focusIsInside(modal)).toBe(true)
      await host.locator("#first").focus()
      await page.keyboard.press("Tab")
      await expect(host.locator("#second")).toBeFocused()
      await page.keyboard.press("Shift+Tab")
      await expect(host.locator("#first")).toBeFocused()

      expect(await overflow()).toBe("hidden")
      await page.mouse.move(8, 8)
      await page.mouse.wheel(0, 600)
      await page.waitForTimeout(200)
      expect(await page.evaluate(() => scrollY)).toBe(0)

      await page.keyboard.press("Escape")
      await expect(content).toBeHidden()
      await expect(trigger).toBeFocused()
      await expect.poll(overflow).not.toBe("hidden")

      await trigger.click()
      await expect(content).toBeVisible()
      await page.mouse.click(2, 2)
      await expect(content).toBeHidden()
      await expect.poll(overflow).not.toBe("hidden")
      await page.mouse.move(12, 12)
      await page.mouse.wheel(0, 600)
      await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(0)
    })

    test("popover keeps inside presses, dismisses outside and restores focus", async ({ page }) => {
      const host = await mountPrimitives(
        page,
        mode,
        `<naos-popover id="popover"><button id="inside">Inside</button></naos-popover>
         <input id="field" aria-label="Name">`,
      )
      const popover = host.locator("#popover")
      const trigger = popover.locator("[part~='trigger']")
      const content = popover.locator("[part~='content']")
      const field = host.locator("#field")

      await trigger.click()
      await expect(content).toBeVisible()
      await host.locator("#inside").click()
      // aria-expanded flips at once; the content stays visible while it exits.
      await expect(trigger).toHaveAttribute("aria-expanded", "true")
      await expect(content).toBeVisible()
      await page.keyboard.press("Escape")
      await expect(content).toBeHidden()
      await expect(trigger).toBeFocused()

      // A blank outside press returns focus to the trigger.
      await trigger.click()
      await expect(content).toBeVisible()
      await clickBesides(page, content)
      await expect(content).toBeHidden()
      await expect(trigger).toBeFocused()

      // Pressing a field outside leaves focus on that field (#298).
      await trigger.click()
      await expect(content).toBeVisible()
      await field.click()
      await expect(content).toBeHidden()
      await page.keyboard.type("xyz")
      await expect(field).toBeFocused()
      await expect(field).toHaveValue("xyz")
    })

    test("popover stays open while focus moves into its content", async ({ page }) => {
      const host = await mountPrimitives(
        page,
        mode,
        `<naos-popover id="popover"><input id="inside" aria-label="Inside"></naos-popover>`,
      )
      const popover = host.locator("#popover")
      const trigger = popover.locator("[part~='trigger']")
      const content = popover.locator("[part~='content']")
      // Opened without focusing the trigger, as after a click in Safari.
      await popover.evaluate((element) => {
        ;(element as HTMLElement & { open: boolean }).open = true
        ;(document.activeElement as HTMLElement | null)?.blur()
      })
      await expect(content).toBeVisible()
      await host.locator("#inside").focus()
      await page.keyboard.type("Ada")
      await expect(trigger).toHaveAttribute("aria-expanded", "true")
      await expect(content).toBeVisible()
      await expect(host.locator("#inside")).toHaveValue("Ada")

      // Focus that really leaves still closes it (#514).
      await page.evaluate(() => {
        const outside = document.createElement("input")
        outside.id = "outside"
        outside.setAttribute("aria-label", "Outside")
        document.body.append(outside)
        outside.focus()
      })
      await expect(trigger).toHaveAttribute("aria-expanded", "false")
      await expect(content).toBeHidden()
    })

    test("dropdown keeps inside presses and closes from its trigger, Escape and outside", async ({
      page,
    }) => {
      const host = await mountPrimitives(
        page,
        mode,
        `<naos-dropdown label="Menu"><button id="inside">Inside</button></naos-dropdown>
         <button id="outside" type="button" style="${outsideStyle}">Outside</button>`,
      )
      const root = host.locator("naos-dropdown [part~='root']")
      const trigger = host.locator("naos-dropdown [part~='trigger']")

      await trigger.click()
      await expect(root).toHaveAttribute("data-state", "open")
      await host.locator("#inside").click()
      await expect(root).toHaveAttribute("data-state", "open")
      await trigger.click()
      await expect(root).toHaveAttribute("data-state", "closed")
      await trigger.click()
      await expect(root).toHaveAttribute("data-state", "open")
      await page.keyboard.press("Escape")
      await expect(root).toHaveAttribute("data-state", "closed")
      await trigger.click()
      await expect(root).toHaveAttribute("data-state", "open")
      await host.locator("#outside").click()
      await expect(root).toHaveAttribute("data-state", "closed")
    })

    for (const tag of ["naos-menu", "naos-context-menu"]) {
      test(`${tag} selects by keyboard and pointer, restores focus and dismisses outside`, async ({
        page,
      }) => {
        const host = await mountPrimitives(
          page,
          mode,
          `<${tag} id="menu">
             <naos-menu-item value="one">First</naos-menu-item>
             <naos-menu-item value="skip" disabled>Skip</naos-menu-item>
             <naos-menu-item value="two">Second</naos-menu-item>
           </${tag}>
           <button id="outside" type="button" style="${outsideStyle}">Outside</button>`,
        )
        const menu = host.locator("#menu")
        const trigger = menu.locator("[part~='trigger']")
        const content = menu.locator("[part~='content']")
        const open = () =>
          tag === "naos-menu" ? trigger.click() : trigger.click({ button: "right" })
        await recordEvents(menu, "naos-select")

        await open()
        await expect(content).toBeVisible()
        await expect.poll(() => focusIsInside(content)).toBe(true)
        await page.keyboard.press("ArrowDown")
        await page.keyboard.press("ArrowDown")
        await expect(menu.locator("naos-menu-item[value='two']")).toHaveAttribute(
          "data-highlighted",
          "",
        )
        await page.keyboard.press("Enter")
        await expect(content).toBeHidden()
        await expect(menu).toHaveAttribute("data-log", '[{"value":"two"}]')

        // A press on an item inside the open menu selects it.
        await open()
        await expect(content).toBeVisible()
        await menu.locator("naos-menu-item[value='one']").click()
        await expect(content).toBeHidden()
        await expect(menu).toHaveAttribute("data-log", '[{"value":"two"},{"value":"one"}]')

        await trigger.focus()
        if (tag === "naos-menu") await trigger.press("Enter")
        else await trigger.press("Shift+F10")
        await expect(content).toBeVisible()
        await expect.poll(() => focusIsInside(content)).toBe(true)
        await page.keyboard.press("Escape")
        await expect(content).toBeHidden()
        await expect(trigger).toBeFocused()

        await open()
        await expect(content).toBeVisible()
        await host.locator("#outside").click()
        await expect(content).toBeHidden()
      })
    }

    test("select picks by keyboard and pointer, dismisses outside and keeps its form value", async ({
      page,
    }) => {
      const host = await mountPrimitives(
        page,
        mode,
        `<form id="form">
           <naos-select name="region" value="eu" label="Region">
             <naos-select-item value="eu" label="Europe">Europe</naos-select-item>
             <naos-select-item value="other" label="Other" disabled>Other</naos-select-item>
             <naos-select-item value="na" label="North America">North America</naos-select-item>
             <naos-select-item value="sa" label="South America">South America</naos-select-item>
           </naos-select>
           <button type="reset">Reset</button>
         </form>
         <button id="outside" type="button" style="${outsideStyle}">Outside</button>`,
      )
      const form = host.locator("#form")
      const select = form.locator("naos-select")
      const trigger = select.getByRole("combobox", { name: "Region" })
      const content = select.locator("[part~='content']")
      const item = (value: string) => select.locator(`naos-select-item[value="${value}"]`)

      await expect(trigger).toContainText("Europe")
      await expect.poll(() => formData(form, "region")).toEqual(["eu"])
      await trigger.press("ArrowDown")
      await expect(content).toBeVisible()
      await expect(item("eu")).toHaveAttribute("data-highlighted", "")
      await page.keyboard.press("ArrowDown")
      await expect(item("na")).toHaveAttribute("data-highlighted", "")
      await page.keyboard.press("Enter")
      await expect(content).toBeHidden()
      await expect(trigger).toContainText("North America")
      await expect(trigger).toBeFocused()
      await expect.poll(() => formData(form, "region")).toEqual(["na"])

      await trigger.click()
      await expect(content).toBeVisible()
      await item("sa").click()
      await expect(content).toBeHidden()
      await expect(trigger).toContainText("South America")
      await expect.poll(() => formData(form, "region")).toEqual(["sa"])

      await trigger.click()
      await expect(content).toBeVisible()
      await host.locator("#outside").click()
      await expect(content).toBeHidden()
      await expect.poll(() => formData(form, "region")).toEqual(["sa"])

      await form.getByRole("button", { name: "Reset" }).click()
      await expect.poll(() => formData(form, "region")).toEqual(["eu"])
      await expect(trigger).toContainText("Europe")
    })

    test("combobox filters, picks by keyboard and pointer, reverts outside and keeps its form value", async ({
      page,
    }) => {
      const host = await mountPrimitives(
        page,
        mode,
        `<form id="form">
           <naos-combobox name="team" value="docs" label="Team">
             <naos-combobox-item value="docs" label="Docs team">Docs team</naos-combobox-item>
             <naos-combobox-item value="ops" label="Operations">Operations</naos-combobox-item>
             <naos-combobox-item value="design" label="Design">Design</naos-combobox-item>
           </naos-combobox>
           <button type="reset">Reset</button>
         </form>
         <button id="outside" type="button" style="${outsideStyle}">Outside</button>`,
      )
      const form = host.locator("#form")
      const combo = form.locator("naos-combobox")
      const input = combo.getByRole("combobox", { name: "Team" })
      const item = (value: string) => combo.locator(`naos-combobox-item[value="${value}"]`)

      await expect(input).toHaveValue("Docs team")
      await expect.poll(() => formData(form, "team")).toEqual(["docs"])
      await input.fill("")
      await input.pressSequentially("o")
      await expect(input).toHaveAttribute("aria-expanded", "true")
      await expect(item("design")).toBeHidden()
      // The first label that starts with the query is highlighted.
      await expect(item("ops")).toHaveAttribute("data-highlighted", "")
      // Focus stays in the input while the listbox is open.
      await expect(input).toBeFocused()
      await page.keyboard.press("ArrowUp")
      await expect(item("docs")).toHaveAttribute("data-highlighted", "")
      await page.keyboard.press("ArrowDown")
      await expect(item("ops")).toHaveAttribute("data-highlighted", "")
      await expect(input).toBeFocused()
      await page.keyboard.press("Enter")
      await expect(input).toHaveAttribute("aria-expanded", "false")
      await expect(input).toHaveValue("Operations")
      await expect.poll(() => formData(form, "team")).toEqual(["ops"])

      await input.fill("missing team")
      await expect(input).toHaveAttribute("aria-expanded", "true")
      await host.locator("#outside").click()
      await expect(input).toHaveAttribute("aria-expanded", "false")
      await expect(input).toHaveValue("Operations")
      await expect.poll(() => formData(form, "team")).toEqual(["ops"])

      await input.click()
      await expect(input).toHaveAttribute("aria-expanded", "true")
      await item("design").click()
      await expect(input).toHaveAttribute("aria-expanded", "false")
      await expect(input).toHaveValue("Design")
      await expect.poll(() => formData(form, "team")).toEqual(["design"])

      await form.getByRole("button", { name: "Reset" }).click()
      await expect.poll(() => formData(form, "team")).toEqual(["docs"])
      await expect(input).toHaveValue("Docs team")
    })

    for (const tag of ["naos-tooltip", "naos-hover-card"]) {
      test(`${tag} opens on focus and hover and closes on Escape and leave`, async ({ page }) => {
        const host = await mountPrimitives(page, mode, `<${tag} id="hover">Description</${tag}>`)
        const overlay = host.locator("#hover")
        const trigger = overlay.locator("[part~='trigger']")
        const content = overlay.locator("[part~='content']")

        await trigger.focus()
        await expect(content).toBeVisible()
        await page.evaluate(
          () =>
            new Promise<void>((resolve) =>
              requestAnimationFrame(() =>
                requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
              ),
            ),
        )
        await page.keyboard.press("Escape")
        await expect(content).toBeHidden()

        await trigger.evaluate((element: HTMLElement) => element.blur())
        await trigger.hover()
        await expect(content).toBeVisible()
        await page.mouse.move(600, 600)
        await expect(content).toBeHidden()
      })
    }

    test("form controls report validity, block submit, submit their values and reset", async ({
      page,
    }) => {
      const host = await mountPrimitives(
        page,
        mode,
        `<form id="form">
           <naos-editable name="nick" required label="Nickname"></naos-editable>
           <naos-checkbox name="terms" value="yes" label="Terms"></naos-checkbox>
           <button type="reset">Reset</button>
         </form>`,
      )
      const form = host.locator("#form")
      await recordEvents(form, "submit")
      await form.evaluate((element) =>
        element.addEventListener("submit", (event) => event.preventDefault()),
      )
      const validity = () =>
        form.evaluate((element: HTMLFormElement) => ({
          form: element.checkValidity(),
          nickMissing: (element.elements.namedItem("nick") as HTMLInputElement).validity
            .valueMissing,
        }))
      const submit = () => form.evaluate((element: HTMLFormElement) => element.requestSubmit())

      expect(await validity()).toEqual({ form: false, nickMissing: true })
      await submit()
      await expect(form).toHaveAttribute("data-log", "[]")

      // The blocked submit focuses the invalid editable, which starts editing.
      const nick = form.getByRole("textbox", { name: "Nickname" })
      await expect(nick).toBeVisible()
      await nick.fill("Ada")
      await form.getByRole("button", { name: "Save Nickname" }).click()
      await form.getByRole("checkbox", { name: "Terms" }).click()
      await expect.poll(validity).toEqual({ form: true, nickMissing: false })
      await expect.poll(() => formData(form, "nick")).toEqual(["Ada"])
      await expect.poll(() => formData(form, "terms")).toEqual(["yes"])
      await submit()
      await expect(form).toHaveAttribute("data-log", "[null]")

      await form.getByRole("button", { name: "Reset" }).click()
      await expect.poll(() => formData(form, "terms")).toEqual([])
      await expect.poll(validity).toEqual({ form: false, nickMissing: true })
    })
  })
}
