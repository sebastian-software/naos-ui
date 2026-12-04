// Build entry for the Svelte 5 reference apps (see apps/naos/build.mjs for the contract).

import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

import { svelte } from "@sveltejs/vite-plugin-svelte"

import { buildStaticApp } from "../../runner/vite-build.mjs"

const here = dirname(fileURLToPath(import.meta.url))
const benches = ["table", "todomvc"]

export async function build({ outDir, minify }) {
  const built = []
  for (const bench of benches) {
    await buildStaticApp({
      minify,
      outDir: join(outDir, bench),
      plugins: [
        svelte({
          compilerOptions: {
            runes: true,
            // The markup is fixed by the benchmark contract (click targets without href etc.).
            warningFilter: (warning) => !warning.code.startsWith("a11y"),
          },
          configFile: false,
        }),
      ],
      root: resolve(here, bench),
    })
    built.push({ bench, path: `${bench}/` })
  }
  return built
}
