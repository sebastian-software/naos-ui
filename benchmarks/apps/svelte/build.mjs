// Build entry for the Svelte 5 reference apps (see apps/naos/build.mjs for the contract).

import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

import { svelte } from "@sveltejs/vite-plugin-svelte"

import { buildStaticApp, prerendered, renderOnServer } from "../../runner/vite-build.mjs"

const here = dirname(fileURLToPath(import.meta.url))
const benches = ["table", "todomvc", "form", "chat", "news", "dbmon"]

const createPlugin = () =>
  svelte({
    compilerOptions: {
      runes: true,
      // The markup is fixed by the benchmark contract (click targets without href etc.).
      warningFilter: (warning) => !warning.code.startsWith("a11y"),
    },
    configFile: false,
  })

export async function build({ outDir, minify }) {
  const built = []
  for (const bench of benches) {
    const root = resolve(here, bench)
    const plugins = [createPlugin()]
    if (bench === "news")
      plugins.push(
        prerendered(await renderOnServer({ entry: "server.js", plugins: [createPlugin()], root })),
      )
    await buildStaticApp({ minify, outDir: join(outDir, bench), plugins, root })
    built.push({ bench, path: `${bench}/` })
  }
  return built
}
