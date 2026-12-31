import { execFile } from "node:child_process"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { promisify } from "node:util"

import { afterEach, beforeEach, describe, expect, it } from "vitest"

// These tests load the built package the way users do. The other suites import
// the sources, which hides packaging mistakes: 2.1.0 shipped with esbuild
// bundled into dist, where it can't run (#620).
const require = createRequire(import.meta.url)
const run = promisify(execFile)

const BUILD_SCRIPT = `
const { rollup } = await import(process.env.ROLLUP)
const { naosPlugin } = await import(process.env.NAOS_UNPLUGIN)
const bundle = await rollup({
  external: (id) => id.startsWith("@naos-ui/"),
  input: process.env.ENTRY,
  plugins: [naosPlugin.rollup()],
})
const { output } = await bundle.generate({ format: "esm" })
await bundle.close()
process.stdout.write(output[0].code)
`

let root: string

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "naos-unplugin-package-"))
  await mkdir(join(root, "src"))
  await writeFile(join(root, "package.json"), '{"name":"app","naos":{"tagPrefix":"app"}}\n')
  await writeFile(join(root, "src", "card.css"), "/* note */\n:host {\n  display: block;\n}\n")
  await writeFile(
    join(root, "src", "card.wc.tsx"),
    `import css from "./card.css?inline"

export const options = { styles: [css] }

export function Card() {
  return <p>card</p>
}
`,
  )
})

afterEach(async () => {
  await rm(root, { force: true, recursive: true })
})

describe("built package", () => {
  it.each([
    ["ESM", "../dist/index.mjs"],
    ["CommonJS", "../dist/index.cjs"],
  ])("minifies ?inline CSS in a production build (%s)", async (_format, file) => {
    // A child process keeps Vitest's module runner away from the package.
    const { stdout } = await run(
      process.execPath,
      ["--input-type=module", "--eval", BUILD_SCRIPT],
      {
        env: {
          ...process.env,
          ENTRY: join(root, "src", "card.wc.tsx"),
          NAOS_UNPLUGIN: pathToFileURL(require.resolve(file)).href,
          NODE_ENV: "production",
          ROLLUP: pathToFileURL(require.resolve("rollup")).href,
        },
      },
    )

    expect(stdout).toContain('"app-card"')
    expect(stdout).toContain(":host{display:block}")
  })
})
