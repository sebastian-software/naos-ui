// Builds the wall calculator the home page shows, the way a CMS theme would ship it: one
// standalone module in public/home/. The compiled excerpt, a compiler error and the prerendered HTML
// go to app/data/home-element.json, so the page only quotes what this build produced.
//
// Needs the compiler and the packages: run `pnpm build:native && pnpm build` once.

import { mkdir, readFile, writeFile } from "node:fs/promises"
import { fileURLToPath } from "node:url"

import {
  formatNaosCodeFrame,
  renderDeclarativeShadowDom,
  transformComponent,
} from "@naos-ui/compiler"
import { naos } from "@naos-ui/vite"
import { build } from "vite"

const root = new URL("../home-element/", import.meta.url)
const filename = fileURLToPath(new URL("wall-calculator.wc.tsx", root))
const source = await readFile(filename, "utf8")
const css = await readFile(new URL("wall-calculator.wc.css", root), "utf8")

const [result] = [
  await build({
    build: {
      minify: true,
      modulePreload: false,
      reportCompressedSize: false,
      rollupOptions: { input: filename },
      target: "es2023",
      write: false,
    },
    configFile: false,
    logLevel: "warn",
    mode: "production",
    plugins: [naos({ manifestFile: false })],
    root: fileURLToPath(root),
  }),
].flat()
const chunks = result.output.filter((file) => file.type === "chunk")
if (chunks.length !== 1) throw new Error(`Expected one module, got ${chunks.length}.`)
const { code } = chunks[0]

/** The method `name` of the compiled class, without its indentation. */
function method(compiled, name) {
  const lines = compiled.split("\n")
  const start = lines.findIndex((line) => line.trim().startsWith(`${name}(`) && line.endsWith("{"))
  const indent = lines[start]?.match(/^\s*/)[0]
  const end = lines.findIndex((line, index) => index > start && line.startsWith(`${indent}}`))
  if (start === -1 || end === -1) throw new Error(`The compiled output has no ${name}().`)
  return lines
    .slice(start, end + 1)
    .map((line) => line.slice(indent.length))
    .join("\n")
    .replace(/,$/, "")
}

/**
 * What runs when the length slider moves: the setter, then the branches of update() for its dirty
 * bit, 8. The branch that also sets the wall's two styles is one very long line and is left out.
 */
function lengthUpdate(compiled) {
  const branches = method(compiled, "update").matchAll(
    /^ {2}if \(dirty & (\d+)\) \{\n(.*?)^ {2}\}/gms,
  )
  const kept = [...branches]
    .filter(([, bits]) => Number(bits) & 8)
    .map(([, bits, body]) => {
      const styles = body.replace(
        /^ {4}\{\n.*?^ {4}\}\n/ms,
        "    // … and the two styles that draw the wall\n",
      )
      return `  if (dirty & ${bits}) {\n${styles}  }`
    })
  if (kept.length !== 3) throw new Error(`Expected 3 branches for the length, got ${kept.length}.`)
  return [method(compiled, "#setS0"), "", "update(__naosInstance, dirty) {", ...kept, "}"].join(
    "\n",
  )
}

/** The error for a component written as if it were React, in the words the Vite plugin prints. */
function reactHabitError() {
  const habit = `import { state } from "@naos-ui/core"

export function Offer() {
  const open = state(false)
  return (
    <section>
      {open() && <p>Pick up your blocks on Friday.</p>}
    </section>
  )
}
`
  try {
    transformComponent({ filename: fileURLToPath(new URL("offer.wc.tsx", root)), source: habit })
  } catch (error) {
    const [{ code: name, hint, loc, message, severity }] = error.diagnostics
    const place = `offer.wc.tsx:${loc.startLine}:${loc.startColumn}`
    const frame = formatNaosCodeFrame(habit, loc)
    return `${place} ${severity} ${name}:\n${message}\n\nhint: ${hint}\n\n${frame}`
  }
  throw new Error("The compiler accepted a conditional JSX expression.")
}

const compiled = transformComponent({ filename, source })
const prerendered = renderDeclarativeShadowDom({
  filename,
  inlineStyles: { css },
  props: { heading: "Your garden wall", price: 7.5 },
  source,
})

await mkdir(new URL("../public/home/", import.meta.url), { recursive: true })
await writeFile(new URL("../public/home/wall-calculator.js", import.meta.url), code)
await writeFile(
  new URL("../app/data/home-element.json", import.meta.url),
  `${JSON.stringify(
    {
      lengthUpdate: lengthUpdate(compiled.code),
      prerendered: prerendered.html,
      reactHabitError: reactHabitError(),
      source,
      tagName: compiled.tagName,
    },
    null,
    2,
  )}\n`,
)
