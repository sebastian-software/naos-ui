// Build entry for the Preact + Signals reference apps (see apps/naos/build.mjs for the contract).

import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

import { buildStaticApp } from "../../runner/vite-build.mjs"

const here = dirname(fileURLToPath(import.meta.url))
const benches = ["table", "todomvc"]

/** Compiles JSX with Preact's automatic runtime (preact/jsx-runtime). */
const preactJsx = {
  config: () => ({ oxc: { jsx: { importSource: "preact", runtime: "automatic" } } }),
  name: "bench-preact-jsx",
}

export async function build({ outDir, minify }) {
  const built = []
  for (const bench of benches) {
    await buildStaticApp({
      minify,
      outDir: join(outDir, bench),
      plugins: [preactJsx],
      root: resolve(here, bench),
    })
    built.push({ bench, path: `${bench}/` })
  }
  return built
}
