// Build entry for the Preact + Signals reference apps (see apps/naos/build.mjs for the contract).

import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

import { buildStaticApp, prerendered, renderOnServer } from "../../runner/vite-build.mjs"

const here = dirname(fileURLToPath(import.meta.url))
const benches = ["table", "todomvc", "form", "chat", "news", "dbmon"]

/** Compiles JSX with Preact's automatic runtime (preact/jsx-runtime). */
const preactJsx = {
  config: () => ({ oxc: { jsx: { importSource: "preact", runtime: "automatic" } } }),
  name: "bench-preact-jsx",
}

export async function build({ outDir, minify }) {
  const built = []
  for (const bench of benches) {
    const root = resolve(here, bench)
    const plugins = [preactJsx]
    if (bench === "news")
      plugins.push(prerendered(await renderOnServer({ entry: "server.jsx", plugins, root })))
    await buildStaticApp({ minify, outDir: join(outDir, bench), plugins, root })
    built.push({ bench, path: `${bench}/` })
  }
  return built
}
