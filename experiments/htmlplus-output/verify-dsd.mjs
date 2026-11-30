import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { createRequire } from "node:module"
import { join, resolve } from "node:path"
import { pathToFileURL } from "node:url"

const scratch = resolve(process.argv[2])
const html = resolve(process.argv[3] ?? "../htmlplus")
const requireHtml = createRequire(join(html, "package.json"))
const { chromium, firefox, webkit } = requireHtml("playwright")
const { build } = requireHtml("esbuild")
const naos = resolve(import.meta.dirname, "../..")
const { renderDeclarativeShadowDom } = await import(
  pathToFileURL(join(naos, "packages/compiler/dist/index.mjs"))
)
const variants = ["baseline", "storageHydration", "lean", "markerRanges", "tableCombined"]
const engines = [chromium, firefox, webkit]
const browsers = []
let checked = 0

try {
  for (const engine of engines) browsers.push(await engine.launch())
  for (const name of ["switch", "interval", "date-range-picker"]) {
    const filename = join(html, "src", name + ".wc.tsx")
    const { html: markup, tagName } = renderDeclarativeShadowDom({
      filename,
      source: await readFile(filename, "utf8"),
    })
    for (const variant of variants) {
      for (const mode of ["valid", "dev-mismatch", "production-mismatch"]) {
        const { outputFiles } = await build({
          entryPoints: [join(scratch, variant, "src/elements", name + ".ts")],
          format: "iife",
          write: false,
          bundle: true,
          target: "es2022",
          minify: true,
          define: {
            "import.meta.env": JSON.stringify({ DEV: mode !== "production-mismatch" }),
            "process.env.NODE_ENV": '"production"',
          },
        })
        for (const browser of browsers) {
          const page = await browser.newPage()
          try {
            await page.setContent(markup)
            const errors = []
            page.on("pageerror", (error) => errors.push(error.message))
            await page.evaluate(
              ({ tagName, mode, name }) => {
                const root = document.querySelector(tagName).shadowRoot
                window.originalNode = root.firstElementChild
                if (mode !== "valid") {
                  const attr = name === "interval" ? "data-naos-text" : "data-naos-node"
                  const nodes = root.querySelectorAll("[" + attr + "]")
                  // node3 of the date range is a write-only marker in the range experiment.
                  const target =
                    name === "date-range-picker"
                      ? root.querySelector('[data-naos-node="node3"]')
                      : nodes[0]
                  target.removeAttribute(attr)
                }
              },
              { tagName, mode, name },
            )
            await page.addScriptTag({ content: outputFiles[0].text })
            const scenario = browser.browserType().name() + "/" + variant + "/" + name + "/" + mode
            if (mode === "dev-mismatch") {
              assert.ok(
                errors.some((message) => message.includes("Naos hydration mismatch")),
                scenario + JSON.stringify(errors),
              )
            } else {
              const state = await page.evaluate((tag) => {
                const field = document.querySelector(tag)
                return {
                  same: field.shadowRoot.firstElementChild === window.originalNode,
                  valid: field.validity.valid,
                }
              }, tagName)
              assert.deepEqual(errors, [], scenario)
              assert.equal(state.same, mode === "valid", scenario)
              assert.equal(state.valid, true, scenario)
            }
            checked++
          } finally {
            await page.close()
          }
        }
      }
    }
  }
} finally {
  await Promise.all(browsers.map((browser) => browser.close()))
}
console.log(`${checked} DSD checks passed`)
