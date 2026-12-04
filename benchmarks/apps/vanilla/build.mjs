// Build entry for the hand-optimized vanilla reference apps.
// See apps/naos/build.mjs for the build contract.

import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

import { buildStaticApp } from "../../runner/vite-build.mjs"

const here = dirname(fileURLToPath(import.meta.url))
const benches = ["table", "todomvc"]

export async function build({ outDir, minify }) {
  const built = []
  for (const bench of benches) {
    await buildStaticApp({ minify, outDir: join(outDir, bench), root: resolve(here, bench) })
    built.push({ bench, path: `${bench}/` })
  }
  return built
}
