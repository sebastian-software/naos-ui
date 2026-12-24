// Build entry for the Vue 3 reference apps (see apps/naos/build.mjs for the contract).

import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

import vue from "@vitejs/plugin-vue"

import { buildStaticApp, prerendered, renderOnServer } from "../../runner/vite-build.mjs"

const here = dirname(fileURLToPath(import.meta.url))
const benches = ["table", "todomvc", "form", "chat", "news", "dbmon"]

// Composition API only: let the bundler drop the Options API and devtools code.
const define = {
  __VUE_OPTIONS_API__: "false",
  __VUE_PROD_DEVTOOLS__: "false",
  __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: "false",
}

const createPlugins = () => [vue()]

export async function build({ outDir, minify }) {
  const built = []
  for (const bench of benches) {
    const root = resolve(here, bench)
    const plugins = createPlugins()
    if (bench === "news")
      plugins.push(
        prerendered(
          await renderOnServer({ define, entry: "server.js", plugins: createPlugins(), root }),
        ),
      )
    await buildStaticApp({ define, minify, outDir: join(outDir, bench), plugins, root })
    built.push({ bench, path: `${bench}/` })
  }
  return built
}
