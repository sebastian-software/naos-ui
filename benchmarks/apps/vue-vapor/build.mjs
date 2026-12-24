// Build entry for the Vue Vapor reference apps (see apps/naos/build.mjs for the contract).
//
// Vapor mode ships with Vue 3.6, which is a release candidate. It is
// installed next to the stable Vue under the alias `vue-vapor`, so these apps
// are compiled with the 3.6 SFC compiler and resolve `vue` to the 3.6 runtime.

import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

import vue from "@vitejs/plugin-vue"
import * as compiler from "vue-vapor/compiler-sfc"

import { buildStaticApp, prerendered, renderOnServer } from "../../runner/vite-build.mjs"

const here = dirname(fileURLToPath(import.meta.url))
const benches = ["table", "todomvc", "form", "chat", "news", "dbmon"]

const vue36 = {
  config: () => ({
    resolve: { alias: [{ find: /^vue(?=$|\/server-renderer$)/, replacement: "vue-vapor" }] },
  }),
  name: "bench-vue-vapor-alias",
}

const define = {
  __VUE_OPTIONS_API__: "false",
  __VUE_PROD_DEVTOOLS__: "false",
  __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: "false",
}

const createPlugins = () => [vue36, vue({ compiler })]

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
