// Build entry for the Solid 2 reference apps (see apps/naos/build.mjs for the contract).

import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

import solid from "@solidjs/vite-plugin"

import { buildStaticApp } from "../../runner/vite-build.mjs"

const here = dirname(fileURLToPath(import.meta.url))
const benches = ["table", "todomvc"]

export async function build({ outDir, minify }) {
  const built = []
  for (const bench of benches) {
    await buildStaticApp({
      minify,
      outDir: join(outDir, bench),
      // Same compiler option as js-framework-benchmark's Solid entry.
      plugins: [solid({ solid: { omitNestedClosingTags: true } })],
      root: resolve(here, bench),
    })
    built.push({ bench, path: `${bench}/` })
  }
  return built
}
