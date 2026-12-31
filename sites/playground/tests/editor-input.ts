import type { Page } from "@playwright/test"

/**
 * Replaces the editor's text with key presses. `fill()` selects the text in
 * the DOM and inserts in a second step. If the editor updates in between, for
 * example because the compiler just loaded, it restores its own selection, and
 * the new text ends up in front of the old one.
 */
export async function replaceEditorText(page: Page, text: string): Promise<void> {
  await page.locator(".cm-content").focus()
  await page.keyboard.press("ControlOrMeta+a")
  await page.keyboard.insertText(text)
}
