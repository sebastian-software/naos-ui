import { expect, test } from "@playwright/test"

test("context menu leaves a closed editable trigger's keys native", async ({ page }) => {
  await page.goto("/")
  await page.evaluate(() => {
    document.body.insertAdjacentHTML(
      "afterbegin",
      `<naos-context-menu id="editable-context">
        <input slot="trigger" aria-label="Editable trigger" value="notes">
        <naos-menu-item value="copy">Copy</naos-menu-item>
      </naos-context-menu>`,
    )
    const context = document.querySelector("#editable-context")!
    const keys: Array<[string, boolean]> = []
    context.addEventListener("keydown", (event) => {
      if (!(event instanceof KeyboardEvent)) return
      keys.push([event.key, event.defaultPrevented])
      context.setAttribute("data-key-log", JSON.stringify(keys))
    })
  })
  const context = page.locator("#editable-context")
  const input = context.getByRole("textbox", { name: "Editable trigger" })
  const menu = context.getByRole("menu")
  await input.press("End")
  await input.evaluate((node: HTMLInputElement) => node.setSelectionRange(5, 5))
  await input.press("Space")
  await expect(input).toHaveValue("notes ")
  await input.press("Home")
  await input.press("ArrowDown")
  await input.press("Enter")
  await expect(context).toHaveAttribute(
    "data-key-log",
    '[["End",false],[" ",false],["Home",false],["ArrowDown",false],["Enter",false]]',
  )
  await expect(menu).toBeHidden()
  await input.press("Shift+F10")
  await expect(menu).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(menu).toBeHidden()
})

test("a real context click anchors the menu at the pointer", async ({ page }) => {
  await page.goto("/")
  await page.evaluate(() => {
    document.body.insertAdjacentHTML(
      "afterbegin",
      `<naos-context-menu id="pointer-context" style="position:fixed;left:48px;top:48px;width:520px;z-index:1000">
        <span slot="trigger">Right click area</span>
        <naos-menu-item value="copy">Copy</naos-menu-item>
      </naos-context-menu>`,
    )
  })
  const context = page.locator("#pointer-context")
  const trigger = context.locator("[part~='trigger']")
  const menu = context.getByRole("menu")
  const triggerBox = await trigger.boundingBox()
  if (!triggerBox) throw new Error("Missing context trigger")
  const x = triggerBox.x + 250
  const y = triggerBox.y + 20
  await page.mouse.click(x, y, { button: "right" })
  await expect(menu).toBeVisible()
  await expect.poll(async () => Math.abs((await menu.boundingBox())!.x - x)).toBeLessThan(3)
  await expect.poll(async () => Math.abs((await menu.boundingBox())!.y - y)).toBeLessThan(12)
})

test("primary click returns from an open context menu to the editable trigger", async ({
  page,
}) => {
  await page.goto("/")
  await page.evaluate(() => {
    document.body.insertAdjacentHTML(
      "afterbegin",
      `<naos-context-menu id="return-context">
        <input slot="trigger" aria-label="Editable region" value="notes">
        <naos-menu-item value="copy">Copy</naos-menu-item>
      </naos-context-menu>`,
    )
  })
  const context = page.locator("#return-context")
  const input = context.getByRole("textbox", { name: "Editable region" })
  const menu = context.getByRole("menu")
  await input.press("Shift+F10")
  await expect(menu).toBeVisible()
  await menu.press("ArrowDown")
  await expect(context.getByRole("menuitem", { name: "Copy" })).toHaveAttribute(
    "data-highlighted",
    "",
  )
  await input.click()
  await expect(menu).toBeHidden()
  await expect(input).toBeFocused()
  await input.evaluate((node: HTMLInputElement) => node.setSelectionRange(5, 5))
  await input.press("Space")
  await expect(input).toHaveValue("notes ")
})
