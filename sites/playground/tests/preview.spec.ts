import { expect, test } from "@playwright/test"
import { examples } from "../src/examples"
import { componentExamples } from "../../shared/component-examples"

test("every example compiles and mounts its registered elements from the production build", async ({
  page,
}) => {
  const errors: string[] = []
  page.on("pageerror", (error) => errors.push(error.message))
  await page.goto("/playground/")
  const preview = page.locator("#preview")

  for (const example of examples) {
    await test.step(example.label, async () => {
      const previous = await preview.evaluate((el) => el.firstElementChild?.localName)
      const sidebarItem = page.locator(`[data-example-id="${example.id}"]`)
      if (await sidebarItem.isVisible()) {
        if ((await sidebarItem.getAttribute("aria-current")) !== "true") {
          await sidebarItem.click()
        } else {
          await page.getByRole("button", { name: "Run", exact: true }).click()
        }
      } else {
        const picker = page.getByRole("combobox", { name: "Choose an example" })
        if ((await picker.inputValue()) !== example.id) await picker.selectOption(example.id)
        else await page.getByRole("button", { name: "Run", exact: true }).click()
      }

      await expect
        .poll(() =>
          preview.evaluate((el, prev) => {
            const host = el.firstElementChild
            return !!host?.shadowRoot?.childElementCount && host.localName !== prev
          }, previous),
        )
        .toBe(true)
      await expect(page.locator("#preview-error")).toBeHidden()
      await expect(page.locator("#diagnostics")).toBeHidden()

      const recipe = componentExamples.find(({ id }) => id === example.id)
      for (const tag of recipe?.tags ?? []) {
        await expect(preview.locator(tag).first()).toHaveJSProperty("localName", tag)
        expect(
          await preview
            .locator(tag)
            .first()
            .evaluate((el) => el.matches(":defined") && !!el.shadowRoot),
        ).toBe(true)
      }
    })
  }
  expect(errors).toEqual([])
})

test("opens a linked example, switches studio tabs and themes, and recovers after an invalid edit", async ({
  page,
}) => {
  await page.goto("/playground/?example=feedback")
  const preview = page.locator("#preview")
  const advance = preview.getByRole("button", { name: "Advance" })
  await advance.click()
  await expect(preview.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "50")

  // Switch stage theme to dark and inspect Compiled JS tab lazily
  await page.getByRole("button", { name: "Dark", exact: true }).click()
  await expect(page.locator("#stage")).toHaveAttribute("data-theme", "dark")

  await page.getByRole("tab", { name: "Compiled JS" }).click()
  await expect(page.locator("#generated")).toContainText("defineComponent")
  await page.getByRole("tab", { name: "Preview" }).click()

  // Invalid edit surfaces diagnostics, switching example recovers cleanly
  await page.locator(".cm-content").fill("export function Broken( {")
  await page.getByRole("button", { name: "Run", exact: true }).click()
  await expect(page.locator("#diagnostics")).toBeVisible()

  await page.locator('[data-example-id="counter"]').click()
  await preview.getByRole("button", { name: /Count/ }).click()
  await expect(preview.getByRole("button", { name: /Count/ })).toContainText("1")
  await expect(page.locator("#diagnostics")).toBeHidden()
})

test("shares and keeps edited code, and marks a stale preview after a failed build", async ({
  browser,
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async (text: string) => {
          ;(window as unknown as { copied: string }).copied = text
        },
      },
    })
  })
  await page.goto("/playground/?example=counter")
  const preview = page.locator("#preview")
  await expect(preview.getByRole("button", { name: /Count/ })).toBeVisible()

  const edited = "export function Shared() {\n  return <p>Edited in the playground</p>\n}\n"
  await page.locator(".cm-content").fill(edited)
  await expect(preview.getByText("Edited in the playground")).toBeVisible()

  // The copied link carries the edit and reproduces it in a fresh browser.
  await page.getByRole("button", { name: "Copy link" }).click()
  await expect(page.getByRole("button", { name: "Copied with your edits" })).toBeVisible()
  const link = await page.evaluate(() => (window as unknown as { copied: string }).copied)
  expect(link).toContain("example=counter")
  expect(link).toContain("#code=")
  const other = await browser.newContext()
  const recipient = await other.newPage()
  await recipient.goto(link)
  // Shared code is someone else's code: it waits for an explicit Run.
  await expect(recipient.locator("#shared-note")).toBeVisible()
  await expect(recipient.locator(".cm-content")).toContainText("Edited in the playground")
  await expect(recipient.locator("#preview")).toBeEmpty()
  // Editing it is not consent either: no debounced run.
  await recipient.locator(".cm-content").press("End")
  await recipient.keyboard.type(" ")
  await recipient.waitForTimeout(800)
  await expect(recipient.locator("#preview")).toBeEmpty()
  await expect(recipient.locator("#shared-note")).toBeVisible()
  await recipient.getByRole("button", { name: "Run", exact: true }).click()
  await expect(recipient.locator("#preview").getByText("Edited in the playground")).toBeVisible()
  await expect(recipient.locator("#shared-note")).toBeHidden()
  // Run saved the edited code as a draft and dropped the hash. Following the
  // link again in the same tab only changes the hash; the page reloads and
  // asks before the link's code replaces that draft.
  const prompts: string[] = []
  recipient.once("dialog", (dialog) => {
    prompts.push(dialog.message())
    void dialog.accept()
  })
  await recipient.evaluate((hash) => {
    location.hash = hash
  }, new URL(link).hash)
  await expect.poll(() => prompts.length).toBe(1)
  await expect(recipient.locator("#shared-note")).toBeVisible()
  // Reset while gated runs the trusted original, and Undo cannot bring the
  // shared code back past the gate.
  recipient.once("dialog", (dialog) => void dialog.accept())
  await recipient.getByRole("button", { name: "Reset", exact: true }).click()
  await expect(recipient.locator("#preview").getByRole("button", { name: /Count/ })).toBeVisible()
  await recipient.locator(".cm-content").focus()
  await recipient.keyboard.press("ControlOrMeta+z")
  await recipient.waitForTimeout(800)
  await expect(recipient.locator(".cm-content")).not.toContainText("Edited in the playground")
  await expect(recipient.locator("#preview").getByRole("button", { name: /Count/ })).toBeVisible()
  await other.close()

  // A reload, or a trip to another example and back, keeps the draft.
  await page.reload()
  await expect(preview.getByText("Edited in the playground")).toBeVisible()
  await page.locator('[data-example-id="feedback"]').click()
  await expect(preview.getByRole("button", { name: "Advance" })).toBeVisible()
  // Undo must not bring back the previous example's code.
  await page.locator(".cm-content").focus()
  await page.keyboard.press("ControlOrMeta+z")
  await expect(page.locator(".cm-content")).not.toContainText("Edited in the playground")
  await page.locator('[data-example-id="counter"]').click()
  await expect(preview.getByText("Edited in the playground")).toBeVisible()

  // A failed build marks the source and dims the last good preview.
  // Conditional JSX is rejected with a source location (parse errors carry none).
  await page
    .locator(".cm-content")
    .fill(
      "export function Shared({ flag = false }) {\n  return <p>{flag ? <b>yes</b> : <i>no</i>}</p>\n}\n",
    )
  await page.getByRole("button", { name: "Run", exact: true }).click()
  await expect(page.locator("#diagnostics")).toBeVisible()
  await expect(preview).toHaveAttribute("data-stale", "true")
  await expect(page.locator("#stale-note")).toBeVisible()
  await expect(page.locator(".cm-lintRange-error").first()).toBeVisible()
  await page.locator(".diagnostic-location").first().click()
  await expect(page.locator(".cm-editor")).toHaveClass(/cm-focused/)

  // Reset asks first, then restores the original and clears the draft.
  const dialogs: string[] = []
  page.once("dialog", (dialog) => {
    dialogs.push(dialog.message())
    void dialog.dismiss()
  })
  await page.getByRole("button", { name: "Reset", exact: true }).click()
  await expect.poll(() => dialogs.length).toBe(1)
  await expect(page.locator(".cm-content")).toContainText("flag ?")
  page.once("dialog", (dialog) => void dialog.accept())
  await page.getByRole("button", { name: "Reset", exact: true }).click()
  await expect(preview.getByRole("button", { name: /Count/ })).toBeVisible()
  await expect(preview).not.toHaveAttribute("data-stale", "true")
  await page.reload()
  await expect(preview.getByRole("button", { name: /Count/ })).toBeVisible()
})

test("compiles deep nesting and recovers when input exhausts the stack", async ({ page }) => {
  const errors: string[] = []
  page.on("pageerror", (error) => errors.push(error.message))
  page.on("crash", () => errors.push("renderer crashed"))
  await page.goto("/playground/?example=counter")
  const preview = page.locator("#preview")
  await expect(preview.getByRole("button", { name: /Count/ })).toBeVisible()
  const nested = (depth: number) =>
    `export function Deep() {\n  return ${"<div>".repeat(depth)}deepest${depth}${"</div>".repeat(depth)}\n}\n`

  // Around 1500 levels is where naos-core peaks on the shadow stack. It may
  // compile or exhaust the native stack, but it must not overflow the shadow
  // stack: on x64 Chromium that crashed the renderer instead of trapping.
  await page.locator(".cm-content").fill(nested(1500))
  await page.getByRole("button", { name: "Run", exact: true }).click()
  await expect(preview.getByText("deepest1500").or(page.locator("#diagnostics"))).toBeVisible()
  await expect(page.locator("#diagnostics")).not.toContainText("out of bounds")

  // 1000 levels overflowed the old 1 MiB wasm shadow stack.
  await page.locator(".cm-content").fill(nested(1000))
  await page.getByRole("button", { name: "Run", exact: true }).click()
  await expect(preview.getByText("deepest1000")).toBeVisible()
  await expect(page.locator("#diagnostics")).toBeHidden()

  // Deeper input exhausts Chromium's native stack and becomes a diagnostic.
  await page.locator(".cm-content").fill(nested(5000))
  await page.getByRole("button", { name: "Run", exact: true }).click()
  await expect(page.locator("#diagnostics")).toContainText("NAOS_WASM_TRAP")
  await expect(page.locator("#diagnostics")).not.toContainText("out of bounds")
  await expect(page.locator("#status-chip")).toHaveText("Compiler ready")

  await page
    .locator(".cm-content")
    .fill("export function Recovered() {\n  return <p>Compiles again</p>\n}\n")
  await page.getByRole("button", { name: "Run", exact: true }).click()
  await expect(preview.getByText("Compiles again")).toBeVisible()
  await expect(page.locator("#diagnostics")).toBeHidden()
  expect(errors).toEqual([])
})
