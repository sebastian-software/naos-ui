import { execFile } from "node:child_process"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { promisify } from "node:util"

import { afterEach, beforeEach, describe, expect, it } from "vitest"

// These tests load the built package the way users do. The other suites import
// the sources, which hides packaging mistakes: 2.1.0 shipped with esbuild
// bundled into dist, where it can't run (#620).
const require = createRequire(import.meta.url)
const run = promisify(execFile)

const BUILD_SCRIPT = `
const { BUNDLER, BUNDLER_URL, ENTRY, NAOS_UNPLUGIN } = process.env
const { [BUNDLER]: build } = await import(BUNDLER_URL)
const { naosPlugin } = await import(NAOS_UNPLUGIN)
const bundle = await build({
  external: (id) => id.startsWith("@naos-ui/"),
  input: ENTRY,
  plugins: [naosPlugin[BUNDLER]()],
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
    ["rolldown", "../dist/index.mjs"],
    ["rolldown", "../dist/index.cjs"],
    ["rollup", "../dist/index.mjs"],
    ["rollup", "../dist/index.cjs"],
  ])("minifies ?inline CSS in a %s production build with %s", async (bundler, file) => {
    // A child process keeps Vitest's module runner away from the package.
    const { stdout } = await run(
      process.execPath,
      ["--input-type=module", "--eval", BUILD_SCRIPT],
      {
        env: {
          ...process.env,
          BUNDLER: bundler,
          BUNDLER_URL: pathToFileURL(require.resolve(bundler)).href,
          ENTRY: join(root, "src", "card.wc.tsx"),
          NAOS_UNPLUGIN: pathToFileURL(require.resolve(file)).href,
          NODE_ENV: "production",
        },
      },
    )

    expect(stdout).toContain('"app-card"')
    expect(stdout).toContain(":host{display:block}")
  })

  // unplugin's own types need webpack, Rspack and the rest to be installed.
  it.each(["mts", "cts"])("declares naosPlugin without bundler types in .d.%s", async (type) => {
    const dist = fileURLToPath(new URL("../dist/", import.meta.url))
    const seen = new Set<string>()
    const packages = new Set<string>()
    const visit = async (file: string) => {
      if (seen.has(file)) return
      seen.add(file)
      const declaration = await readFile(join(dist, file), "utf8")
      for (const [, specifier = ""] of declaration.matchAll(/from "([^"]+)"/g)) {
        if (specifier.startsWith("./")) {
          await visit(specifier.replace(/\.([cm])js$/, ".d.$1ts"))
        } else {
          packages.add(specifier)
        }
      }
    }
    await visit(`index.d.${type}`)
    expect([...packages]).toEqual(["@naos-ui/compiler"])
  })
})
