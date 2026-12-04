// Build entry for the React 19 reference apps (see apps/naos/build.mjs for the contract).
// No plugin: Vite compiles .jsx with the automatic runtime (react/jsx-runtime).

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
