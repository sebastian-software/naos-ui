import { readFile } from "node:fs/promises"
import { expect, test } from "@playwright/test"
import { renderDeclarativeShadowDom } from "../../../packages/compiler/dist/index.mjs"

// The browser saves the state of a form control when the user leaves the page
// and hands it to `formStateRestoreCallback` when they come back. Two things
// make that easy to test by accident:
//
// - The back/forward cache brings back the whole page without that callback, so
//   the tests check that the page really loaded again.
// - Browsers match saved state to controls in the served HTML, so the form is
//   part of the document instead of being added by `page.evaluate()`.
//
// `<plain-quantity>` is a form-associated element without Naos. If it loses its
// state as well, the browser is the reason; if only `<demo-quantity>` does,
// Naos is.

type Recorded = Window & { left?: boolean; restored: Record<string, unknown[]> }

const quantity = new URL("../src/quantity.wc.tsx", import.meta.url)
const styles = new URL("../src/quantity.wc.css", import.meta.url)

async function formPage(defineAfterLoad: boolean) {
  const prerendered = renderDeclarativeShadowDom({
    filename: quantity.pathname,
    inlineStyles: { css: await readFile(styles, "utf8") },
    props: { label: "Prerendered", name: "prerendered", value: 2 },
    source: await readFile(quantity, "utf8"),
  })
  return `<!doctype html>
<html lang="en">
  <head><meta charset="utf-8" /><title>Form state restoration</title></head>
  <body>
    <form>
      <input name="native" value="2" />
      <plain-quantity name="plain"></plain-quantity>
      <demo-quantity name="compiled" label="Compiled" value="2"></demo-quantity>
      ${prerendered.html}
    </form>
    <script type="module">
      if (${defineAfterLoad}) {
        await new Promise((resolve) => addEventListener("load", resolve, { once: true }))
        await new Promise((resolve) => setTimeout(resolve, 50))
      }
      customElements.define("plain-quantity", class extends HTMLElement {
        static formAssociated = true
        #internals = this.attachInternals()
        connectedCallback() { this.set(2) }
        set(count) { this.#internals.setFormValue(String(count), "count:" + count) }
        formStateRestoreCallback(state) { this.set(state.replace("count:", "")) }
      })
      await import("/src/quantity.wc.tsx")
    </script>
  </body>
</html>`
}

for (const definition of ["with the page", "after the page has loaded"]) {
  test(`form controls defined ${definition} get their state back on history navigation`, async ({
    page,
  }) => {
    const body = await formPage(definition !== "with the page")
    await page.route("**/form-restore.html", (route) =>
      route.fulfill({ body, contentType: "text/html" }),
    )
    await page.route("**/elsewhere.html", (route) =>
      route.fulfill({
        body: "<!doctype html><title>Elsewhere</title>",
        contentType: "text/html",
      }),
    )
    // Records what the browser passes to each control.
    await page.addInitScript(() => {
      const recorded = window as unknown as Recorded
      recorded.restored = {}
      const define = customElements.define
      customElements.define = function (name, element, options) {
        const { formStateRestoreCallback: restore } = element.prototype
        element.prototype.formStateRestoreCallback = function (...state: unknown[]) {
          recorded.restored[this.getAttribute("name")] = state
          restore?.apply(this, state)
        }
        define.call(this, name, element, options)
      }
    })
    const values = () =>
      page
        .locator("form")
        .evaluate((form) => Object.fromEntries(new FormData(form as HTMLFormElement)))
    const all = (count: string) => ({
      compiled: count,
      native: count,
      plain: count,
      prerendered: count,
    })

    await page.goto("/form-restore.html")
    await expect.poll(values).toEqual(all("2"))
    await page.locator("input").fill("5")
    await page
      .locator("plain-quantity")
      .evaluate((element) => (element as HTMLElement & { set(count: number): void }).set(5))
    for (const label of ["Compiled", "Prerendered"]) {
      const increase = page.getByRole("group", { name: label }).getByRole("button").last()
      await increase.click({ clickCount: 3 })
    }
    await expect.poll(values).toEqual(all("5"))
    await page.evaluate(() => {
      ;(window as unknown as Recorded).left = true
    })

    await page.goto("/elsewhere.html")
    await page.goBack()
    await expect.poll(values).toEqual(all("5"))
    for (const label of ["Compiled", "Prerendered"]) {
      await expect(page.getByRole("group", { name: label }).locator("output")).toHaveText("5")
    }
    const saved = ["count:5", "restore"]
    expect(
      await page.evaluate(() => {
        const { left, restored } = window as unknown as Recorded
        const [navigation] = performance.getEntriesByType(
          "navigation",
        ) as PerformanceNavigationTiming[]
        return { left, navigation: navigation?.type, restored }
      }),
    ).toEqual({
      left: undefined,
      navigation: "back_forward",
      restored: { compiled: saved, plain: saved, prerendered: saved },
    })
  })
}
