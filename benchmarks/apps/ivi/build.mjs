// Build entry for the ivi reference app (see apps/naos/build.mjs for the contract).

import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

import { ivi } from "@ivi/vite-plugin"

import { buildStaticApp } from "../../runner/vite-build.mjs"

const here = dirname(fileURLToPath(import.meta.url))
const benches = ["table"]

/**
 * Precompiles the html`` templates, as @ivi/rollup-plugin does for
 * js-framework-benchmark. The plugin also parses every module that merely
 * contains the text "ivi" (index.html has it in its title), so limit it to
 * scripts.
 */
function iviTemplates() {
  const plugin = ivi()
  const { transform } = plugin
  return {
    ...plugin,
    transform(code, id) {
      return /\.m?[jt]s$/.test(id.split("?")[0]) ? transform.call(this, code, id) : null
    },
  }
}

export async function build({ outDir, minify }) {
  const built = []
  for (const bench of benches) {
    await buildStaticApp({
      minify,
      outDir: join(outDir, bench),
      plugins: [iviTemplates()],
      root: resolve(here, bench),
    })
    built.push({ bench, path: `${bench}/` })
  }
  return built
}
