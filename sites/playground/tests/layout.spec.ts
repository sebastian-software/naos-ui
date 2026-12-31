import { expect, test } from "@playwright/test"
import { replaceEditorText } from "./editor-input"

const ACTIVE_FRAME = "#preview iframe:not([data-pending])"

test.describe("keyboard and screen reader support (#390)", () => {
  // The splitter and the side-by-side output tabs belong to the wide layout.
  test.skip(({ viewport }) => (viewport?.width ?? 1280) <= 820, "wide layout only")

  test("output tabs follow the WAI-ARIA tabs pattern", async ({ page }) => {
    await page.goto("/playground/")
    const tabs = page.getByRole("tab")
    await expect(tabs).toHaveCount(3)
    const preview = page.getByRole("tab", { name: "Preview" })
    const inspector = page.getByRole("tab", { name: /Events/ })
    const compiled = page.getByRole("tab", { name: "Compiled JS" })

    // Only the selected tab is in the Tab order.
    await expect(preview).toHaveAttribute("tabindex", "0")
    await expect(inspector).toHaveAttribute("tabindex", "-1")
    await expect(compiled).toHaveAttribute("tabindex", "-1")

    await preview.focus()
    await page.keyboard.press("ArrowRight")
    await expect(inspector).toBeFocused()
    await expect(inspector).toHaveAttribute("aria-selected", "true")
    await expect(inspector).toHaveAttribute("tabindex", "0")
    await expect(preview).toHaveAttribute("tabindex", "-1")
    await expect(page.locator("#panel-inspector")).toBeVisible()

    await page.keyboard.press("End")
    await expect(compiled).toBeFocused()
    await expect(page.locator("#panel-compiled")).toBeVisible()

    // Arrows wrap around.
    await page.keyboard.press("ArrowRight")
    await expect(preview).toBeFocused()
    await page.keyboard.press("ArrowLeft")
    await expect(compiled).toBeFocused()

    await page.keyboard.press("Home")
    await expect(preview).toBeFocused()
    await expect(preview).toHaveAttribute("aria-selected", "true")
    await expect(page.locator("#panel-preview")).toBeVisible()
  })

  test("the splitter reports its position", async ({ page }) => {
    await page.goto("/playground/")
    const splitter = page.getByRole("separator", { name: "Resize editor and preview" })
    await expect(splitter).toHaveAttribute("aria-valuemin", "24")
    await expect(splitter).toHaveAttribute("aria-valuemax", "72")
    await expect(splitter).toHaveAttribute("aria-valuenow", "46")

    await splitter.focus()
    await page.keyboard.press("ArrowRight")
    await expect(splitter).toHaveAttribute("aria-valuenow", "49")
    await page.keyboard.press("Home")
    await expect(splitter).toHaveAttribute("aria-valuenow", "24")
    await page.keyboard.press("End")
    await expect(splitter).toHaveAttribute("aria-valuenow", "72")
  })

  test("headings don't skip a level", async ({ page }) => {
    await page.goto("/playground/?example=counter")
    await replaceEditorText(page, "export function Broken( {")
    await page.getByRole("button", { name: "Run", exact: true }).click()
    await expect(page.locator("#diagnostics")).toBeVisible()

    const levels = await page
      .locator("h1, h2, h3, h4, h5, h6")
      .evaluateAll((headings) => headings.map((heading) => Number(heading.tagName.slice(1))))
    expect(levels[0]).toBe(1)
    for (let index = 1; index < levels.length; index += 1) {
      expect(levels[index]! - levels[index - 1]!).toBeLessThanOrEqual(1)
    }
  })
})

test.describe("phone layout (#448)", () => {
  // A viewport alone, so the spec also runs in browsers without isMobile.
  test.use({ viewport: { width: 360, height: 740 } })

  test("fits the screen without sideways scrolling", async ({ page }) => {
    await page.goto("/playground/")
    await expect(page.locator("#status-chip")).toHaveText("Compiler ready")
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360)

    await page.getByRole("button", { name: "Preview", exact: true }).click()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360)
  })

  test("reaches the site links through the menu button", async ({ page }) => {
    await page.goto("/playground/")
    const menu = page.getByRole("button", { name: "Menu" })
    const nav = page.getByRole("navigation", { name: "Site navigation" })
    await expect(menu).toHaveAttribute("aria-expanded", "false")
    await expect(nav).toBeHidden()

    await menu.click()
    await expect(menu).toHaveAttribute("aria-expanded", "true")
    for (const name of ["Showcase Apps", "Docs", "Components", "Kerameikos"]) {
      await expect(nav.getByRole("link", { name })).toBeVisible()
    }

    // Escape closes the menu and returns focus to its button.
    await nav.getByRole("link", { name: "Docs" }).focus()
    await page.keyboard.press("Escape")
    await expect(nav).toBeHidden()
    await expect(menu).toBeFocused()
    await expect(menu).toHaveAttribute("aria-expanded", "false")

    // A tap elsewhere closes it too.
    await menu.click()
    await expect(nav).toBeVisible()
    await page.locator(".cm-content").click()
    await expect(nav).toBeHidden()

    // So does moving focus away from the button, and Escape from anywhere.
    await menu.click()
    await menu.focus()
    await page.keyboard.press("Shift+Tab")
    await expect(nav).toBeHidden()
    await menu.click()
    await menu.evaluate((button) => (button as HTMLButtonElement).blur())
    await expect(nav).toBeVisible()
    expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true)
    await page.keyboard.press("Escape")
    await expect(nav).toBeHidden()
    await expect(menu).not.toBeFocused()
  })

  test("keeps the output tabs and the tag name inside the output pane", async ({ page }) => {
    await page.goto("/playground/?example=counter")
    await page.getByRole("button", { name: "Preview", exact: true }).click()
    await expect(page.locator("#tag-chip")).toBeVisible()
    const pane = (await page.locator(".pane-output").boundingBox())!
    for (const part of await page.locator(".tab-btn, #tag-chip").all()) {
      const box = (await part.boundingBox())!
      expect(box.x).toBeGreaterThanOrEqual(pane.x)
      expect(box.x + box.width).toBeLessThanOrEqual(pane.x + pane.width)
    }
  })

  test("shows the editor for a diagnostic location and the preview for Mod-Enter", async ({
    page,
  }) => {
    await page.goto("/playground/?example=counter")
    await expect(page.locator("#status-chip")).toHaveText("Compiler ready")
    await replaceEditorText(
      page,
      // An early return in setup is rejected with a line and column.
      "export function Broken({ on = false }) {\n  if (on) return <b>a</b>\n  return <i>b</i>\n}\n",
    )
    // CodeMirror handles Enter on Android through its own input path, which
    // emulated key presses don't reach; use Run there.
    const android = await page.evaluate(() => /Android/.test(navigator.userAgent))
    if (android) await page.getByRole("button", { name: "Run", exact: true }).click()
    else await page.locator(".cm-content").press("ControlOrMeta+Enter")
    await expect(page.locator(".pane-output")).toBeVisible()
    await expect(page.locator("#diagnostics")).toBeVisible()

    const jump = page.locator(".diagnostic-location").first()
    await expect(jump).toBeVisible()
    await jump.click()
    await expect(page.locator(".cm-editor")).toBeVisible()
    await expect(page.locator(".pane-output")).toBeHidden()
  })

  test("shows the editor and the preview one at a time, each with room to work", async ({
    page,
  }) => {
    await page.goto("/playground/?example=counter")
    const editor = page.locator(".cm-editor")
    const output = page.locator(".pane-output")
    const editorView = page.getByRole("button", { name: "Editor", exact: true })
    const previewView = page.getByRole("button", { name: "Preview", exact: true })

    await expect(editorView).toHaveAttribute("aria-pressed", "true")
    await expect(editor).toBeVisible()
    await expect(output).toBeHidden()
    const editorBox = await editor.boundingBox()
    expect(editorBox!.height).toBeGreaterThanOrEqual(400)
    expect(editorBox!.width).toBeGreaterThanOrEqual(320)

    // Typing works, and Run brings up the preview with the result.
    await replaceEditorText(
      page,
      "export function Phone() {\n  return <p>Typed on a phone</p>\n}\n",
    )
    await expect(page.locator(".cm-content")).toContainText("Typed on a phone")
    await page.getByRole("button", { name: "Run", exact: true }).click()
    await expect(previewView).toHaveAttribute("aria-pressed", "true")
    await expect(output).toBeVisible()
    await expect(editor).toBeHidden()
    await expect(page.frameLocator(ACTIVE_FRAME).getByText("Typed on a phone")).toBeVisible()
    const outputBox = await output.boundingBox()
    expect(outputBox!.height).toBeGreaterThanOrEqual(400)

    await editorView.click()
    await expect(editor).toBeVisible()
    await expect(output).toBeHidden()
  })
})
