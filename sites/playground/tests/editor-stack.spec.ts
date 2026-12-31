import { expect, test } from "@playwright/test"
import { replaceEditorText } from "./editor-input"

// CodeMirror's parser (Lezer) builds its tree recursively. On deep input that
// overflowed the stack inside the editor's state update at a few thousand
// levels (fewer under some JIT states), and the keystroke was lost. A smaller
// V8 stack makes that happen on every run. The flag is Chromium-only.
test.use({ launchOptions: { args: ["--js-flags=--stack-size=500"] } })
test.skip(({ browserName }) => browserName !== "chromium", "uses a V8 flag")
test.skip(({ viewport }) => (viewport?.width ?? 1280) <= 820, "wide layout only")

const ACTIVE_FRAME = "#preview iframe:not([data-pending])"

test("keeps editing when the editor's parser runs out of stack", async ({ page }) => {
  const errors: string[] = []
  const warnings: string[] = []
  page.on("pageerror", (error) => errors.push(error.message))
  page.on("console", (message) => {
    if (message.type() === "warning") warnings.push(message.text())
  })
  await page.goto("/playground/?example=counter")
  const preview = page.frameLocator(ACTIVE_FRAME)
  await expect(preview.getByRole("button", { name: /Count/ })).toBeVisible()

  // Below Lezer's 2500-level cutoff (deeper trees are built flat), and deep
  // enough to overflow even after V8 has optimized the tree builder.
  const depth = 2400
  const editor = page.locator(".cm-content")
  await replaceEditorText(
    page,
    `export function Deep() {\n  return ${"<div>".repeat(depth)}deepest${"</div>".repeat(depth)}\n}\n`,
  )
  await page.keyboard.press("ControlOrMeta+End")
  await page.keyboard.type("// still editing")
  await expect(editor).toContainText("// still editing")
  await page.getByRole("button", { name: "Run", exact: true }).click()
  await expect(page.locator("#diagnostics")).toContainText(/NAOS_(?:NESTING_TOO_DEEP|WASM_TRAP)/)
  // The guard did catch an overflow; otherwise this test proves nothing.
  await expect.poll(() => warnings).toContainEqual(expect.stringContaining("ran out of stack"))

  // Highlighting comes back once the document is shallow again.
  await replaceEditorText(page, "export function Shallow() {\n  return <p>shallow</p>\n}\n")
  await page.getByRole("button", { name: "Run", exact: true }).click()
  await expect(preview.getByText("shallow")).toBeVisible()
  await expect(editor.locator("span", { hasText: /^return$/u })).toBeVisible()
  expect(errors).toEqual([])
})
