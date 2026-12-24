// Build entry for the hand-optimized vanilla reference apps.
// See apps/naos/build.mjs for the build contract.

import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

import { buildStaticApp, prerendered, renderOnServer } from "../../runner/vite-build.mjs"

const here = dirname(fileURLToPath(import.meta.url))
const benches = ["table", "todomvc", "form", "chat", "news", "dbmon"]

export async function build({ outDir, minify }) {
  const built = []
  for (const bench of benches) {
    const root = resolve(here, bench)
    const plugins = []
    if (bench === "news")
      plugins.push(prerendered(await renderOnServer({ entry: "server.js", root })))
    await buildStaticApp({ minify, outDir: join(outDir, bench), plugins, root })
    built.push({ bench, path: `${bench}/` })
  }
  return built
}
