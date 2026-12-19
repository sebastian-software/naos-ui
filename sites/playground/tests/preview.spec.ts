import { expect, test } from "@playwright/test"
import { examples } from "../src/examples"
import { componentExamples } from "../../shared/component-examples"

// These flows drive the side-by-side studio. On a phone the editor and the
// preview are separate views; tests/layout.spec.ts covers that layout.
test.skip(({ viewport }) => (viewport?.width ?? 1280) <= 820, "wide layout only")

// User code renders in a sandboxed iframe. A run loads its frame hidden
// (data-pending) behind the current one until the component mounted.
const ACTIVE_FRAME = "#preview iframe:not([data-pending])"

/** Retries a read inside the preview when a run swaps the frame out mid-read. */
async function readFrame<T>(read: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await read()
    } catch (error) {
      if (
        attempt >= 20 ||
        !/frame was detached|execution context was destroyed/i.test(String(error))
      )
        throw error
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
  }
}

test("every example compiles and mounts its registered elements from the production build", async ({
  page,
}) => {
  const errors: string[] = []
  page.on("pageerror", (error) => errors.push(error.message))
  await page.goto("/playground/")
  const preview = page.frameLocator(ACTIVE_FRAME)
  const root = preview.locator("#root")

  for (const example of examples) {
    await test.step(example.label, async () => {
      const previous = await readFrame(() => root.evaluate((el) => el.firstElementChild?.localName))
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
          readFrame(() =>
            root.evaluate((el, prev) => {
              const host = el.firstElementChild
              return !!host?.shadowRoot?.childElementCount && host.localName !== prev
            }, previous),
          ),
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
  const preview = page.frameLocator(ACTIVE_FRAME)
  const advance = preview.getByRole("button", { name: "Advance" })
  await advance.click()
  await expect(preview.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "50")

  // Switch stage theme to dark and inspect Compiled JS tab lazily
  await page.getByRole("button", { name: "Dark", exact: true }).click()
  await expect(page.locator("#stage")).toHaveAttribute("data-theme", "dark")
  await expect(preview.locator("html")).toHaveAttribute("data-theme", "dark")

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
  const preview = page.frameLocator(ACTIVE_FRAME)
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
  await expect(recipient.locator("#preview iframe")).toHaveCount(0)
  // Editing it is not consent either: no debounced run.
  await recipient.locator(".cm-content").press("End")
  await recipient.keyboard.type(" ")
  await recipient.waitForTimeout(800)
  await expect(recipient.locator("#preview iframe")).toHaveCount(0)
  await expect(recipient.locator("#shared-note")).toBeVisible()
  await recipient.getByRole("button", { name: "Run", exact: true }).click()
  await expect(
    recipient.frameLocator(ACTIVE_FRAME).getByText("Edited in the playground"),
  ).toBeVisible()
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
  await expect(
    recipient.frameLocator(ACTIVE_FRAME).getByRole("button", { name: /Count/ }),
  ).toBeVisible()
  await recipient.locator(".cm-content").focus()
  await recipient.keyboard.press("ControlOrMeta+z")
  await recipient.waitForTimeout(800)
  await expect(recipient.locator(".cm-content")).not.toContainText("Edited in the playground")
  await expect(
    recipient.frameLocator(ACTIVE_FRAME).getByRole("button", { name: /Count/ }),
  ).toBeVisible()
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
  await expect(page.locator("#preview")).toHaveAttribute("data-stale", "true")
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
  await expect(page.locator("#preview")).not.toHaveAttribute("data-stale", "true")
  await page.reload()
  await expect(preview.getByRole("button", { name: /Count/ })).toBeVisible()
})

test("compiles deeply nested input without crashing the renderer", async ({ page }) => {
  const errors: string[] = []
  page.on("pageerror", (error) => errors.push(error.message))
  page.on("crash", () => errors.push("renderer crashed"))
  await page.goto("/playground/?example=counter")
  const preview = page.frameLocator(ACTIVE_FRAME)
  await expect(preview.getByRole("button", { name: /Count/ })).toBeVisible()

  // ~750 levels overflowed the old 1 MiB wasm shadow stack, which crashed
  // the renderer on x64 Chromium instead of trapping. 900 stays just under
  // naos-core's 1000-level nesting limit. Deeper input is covered by the
  // compiler unit tests (diagnostic, trap, fresh instance): in the browser,
  // CodeMirror's own parser can run out of stack on it first.
  const depth = 900
  await page
    .locator(".cm-content")
    .fill(
      `export function Deep() {\n  return ${"<div>".repeat(depth)}deepest${"</div>".repeat(depth)}\n}\n`,
    )
  await page.getByRole("button", { name: "Run", exact: true }).click()
  await expect(preview.getByText("deepest")).toBeVisible()
  await expect(page.locator("#diagnostics")).toBeHidden()
  await expect(page.locator("#status-chip")).toHaveText("Compiler ready")
  expect(errors).toEqual([])
})

test("runs user code in an opaque-origin sandbox that cannot reach the playground", async ({
  page,
}) => {
  await page.goto("/playground/?example=counter")
  const preview = page.frameLocator(ACTIVE_FRAME)
  await expect(preview.getByRole("button", { name: /Count/ })).toBeVisible()
  await expect(page.locator(ACTIVE_FRAME)).toHaveAttribute("sandbox", "allow-scripts allow-forms")
  // Something private to the playground origin that user code must not see.
  await page.evaluate(() => {
    localStorage.setItem("naos-playground:secret", "playground-only")
    document.title = "Naos Playground (secret title)"
  })

  // The compiler keeps only the component, so each probe is inline.
  const attempt = (read: string) =>
    `{(() => { try { return "leaked " + String(${read}) } catch (error) { return "blocked " + error.name } })()}`
  const probe = `export function Probe() {
  return (
    <ul>
      <li>origin {String(self.origin)}</li>
      <li>parent ${attempt("window.parent.document.title")}</li>
      <li>top ${attempt("window.top.location.href")}</li>
      <li>storage ${attempt('window.localStorage.getItem("naos-playground:secret")')}</li>
      <li>cookie ${attempt("document.cookie")}</li>
    </ul>
  )
}
`
  await page.locator(".cm-content").fill(probe)
  await page.getByRole("button", { name: "Run", exact: true }).click()
  await expect(preview.getByText("origin null")).toBeVisible()
  await expect(preview.getByText(/^parent /)).toHaveText("parent blocked SecurityError")
  await expect(preview.getByText(/^top /)).toHaveText("top blocked SecurityError")
  await expect(preview.getByText(/^storage /)).toHaveText("storage blocked SecurityError")
  await expect(preview.getByText(/^cookie /)).toHaveText("cookie blocked SecurityError")
  await expect(page.locator("#preview-error")).toBeHidden()
  // Exactly one preview frame remains; the previous run's frame is gone.
  await expect(page.locator("#preview iframe")).toHaveCount(1)
})

test("renders edits in a fresh frame and reports errors from user code", async ({ page }) => {
  await page.goto("/playground/?example=counter")
  const preview = page.frameLocator(ACTIVE_FRAME)
  await expect(preview.getByRole("button", { name: /Count/ })).toBeVisible()
  const firstFrame = await page.locator(ACTIVE_FRAME).elementHandle()

  // A debounced edit renders in a new frame that replaces the old one.
  await page
    .locator(".cm-content")
    .fill(
      'export function Updated() {\n  return <button onClick={() => { throw new Error("clicked boom") }}>Explode</button>\n}\n',
    )
  await expect(preview.getByRole("button", { name: "Explode" })).toBeVisible()
  expect(await firstFrame?.evaluate((frame) => frame.isConnected)).toBe(false)
  await expect(page.locator("#preview iframe")).toHaveCount(1)

  // An error thrown by the mounted component reaches the page.
  await expect(page.locator("#preview-error")).toBeHidden()
  await preview.getByRole("button", { name: "Explode" }).click()
  await expect(page.locator("#preview-error")).toHaveText("Preview error: clicked boom")

  // A module that fails to load keeps the last working preview and says why.
  await page
    .locator(".cm-content")
    .fill(
      'import "@naos-ui/primitives/missing"\n\nexport function Broken() {\n  return <p>never</p>\n}\n',
    )
  await page.getByRole("button", { name: "Run", exact: true }).click()
  await expect(page.locator("#preview-error")).toContainText("Preview failed:")
  await expect(page.locator("#preview")).toHaveAttribute("data-stale", "true")
  await expect(preview.getByRole("button", { name: "Explode" })).toBeVisible()
  await expect(page.locator("#preview iframe")).toHaveCount(1)
})

test("captures events and form data from the sandboxed preview", async ({ page }) => {
  await page.goto("/playground/?example=counter")
  const preview = page.frameLocator(ACTIVE_FRAME)
  await expect(preview.getByRole("button", { name: /Count/ })).toBeVisible()

  await page.locator(".cm-content").fill(`export function Inspected() {
  return (
    <form>
      <input name="release" value="v2" />
      <input name="toString" value="not a method" />
      <button
        type="button"
        onClick={(event) =>
          event.currentTarget.dispatchEvent(
            new CustomEvent("naos-press", { bubbles: true, composed: true, detail: { step: 2 } }),
          )
        }
      >
        Press
      </button>
    </form>
  )
}
`)
  await page.getByRole("button", { name: "Run", exact: true }).click()
  await preview.getByRole("button", { name: "Press" }).click()
  await expect(page.locator("#event-badge")).toHaveText("1")
  await page.getByRole("tab", { name: /Events & FormData/ }).click()
  await expect(page.locator("#event-log .event-type")).toHaveText(["naos-press"])
  await expect(page.locator("#event-log .event-detail")).toHaveText(['{"step":2}'])
  await expect(page.locator("#formdata-output")).toContainText('"release": "v2"')
  await expect(page.locator("#formdata-output")).toContainText('"toString": "not a method"')
  await expect(page.locator("#preview-error")).toBeHidden()
})

test("the preview page runs nothing unless it is sandboxed", async ({ page }) => {
  await page.goto("/playground/?example=counter")
  await expect(page.frameLocator(ACTIVE_FRAME).getByRole("button", { name: /Count/ })).toBeVisible()

  // Anyone can frame the public preview.html. Framed without the sandbox it
  // would share the playground's origin, so it must not run posted code.
  const outcome = await page.evaluate(async () => {
    const replies: unknown[] = []
    window.addEventListener("message", (event) => {
      if (event.source === frame.contentWindow) replies.push(event.data)
    })
    const frame = document.createElement("iframe")
    frame.src = "preview.html"
    document.body.append(frame)
    await new Promise((resolve) => frame.addEventListener("load", resolve, { once: true }))
    const code = 'localStorage.setItem("naos-playground:pwned", "yes")'
    frame.contentWindow?.postMessage(
      { type: "run", code, tagName: "x-pwned", theme: "light", viewport: "desktop" },
      "*",
    )
    await new Promise((resolve) => setTimeout(resolve, 1500))
    frame.remove()
    return { replies, pwned: localStorage.getItem("naos-playground:pwned") }
  })
  expect(outcome).toEqual({ replies: [], pwned: null })
})
