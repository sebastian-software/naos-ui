// Build entry for the Vue 3 reference apps (see apps/naos/build.mjs for the contract).

import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

import vue from "@vitejs/plugin-vue"

import { buildStaticApp } from "../../runner/vite-build.mjs"

const here = dirname(fileURLToPath(import.meta.url))
const benches = ["table", "todomvc"]

export async function build({ outDir, minify }) {
  const built = []
  for (const bench of benches) {
    await buildStaticApp({
      // Composition API only: let the bundler drop the Options API and devtools code.
      define: {
        __VUE_OPTIONS_API__: "false",
        __VUE_PROD_DEVTOOLS__: "false",
        __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: "false",
      },
      minify,
      outDir: join(outDir, bench),
      plugins: [vue()],
      root: resolve(here, bench),
    })
    built.push({ bench, path: `${bench}/` })
  }
  return built
}
