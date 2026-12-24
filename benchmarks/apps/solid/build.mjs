// Build entry for the Solid 2 reference apps (see apps/naos/build.mjs for the contract).

import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

import solid from "@solidjs/vite-plugin"

import { buildStaticApp, prerendered, renderOnServer } from "../../runner/vite-build.mjs"

const here = dirname(fileURLToPath(import.meta.url))
const benches = ["table", "todomvc", "form", "chat", "news", "dbmon"]

export async function build({ outDir, minify }) {
  const built = []
  for (const bench of benches) {
    const root = resolve(here, bench)
    const ssr = bench === "news"
    // Same compiler option as js-framework-benchmark's Solid entry.
    const createPlugin = () => solid({ solid: { omitNestedClosingTags: true }, ssr })
    const plugins = [createPlugin()]
    if (ssr)
      plugins.push(
        prerendered(await renderOnServer({ entry: "server.jsx", plugins: [createPlugin()], root })),
      )
    await buildStaticApp({ minify, outDir: join(outDir, bench), plugins, root })
    built.push({ bench, path: `${bench}/` })
  }
  return built
}
