import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

import { naos } from "@naos-ui/vite"

import { buildStaticApp } from "../../runner/vite-build.mjs"

const here = dirname(fileURLToPath(import.meta.url))

export async function build({ outDir, minify }) {
  await buildStaticApp({
    minify,
    outDir: join(outDir, "virtual-list"),
    plugins: [naos({ manifestFile: false, prerender: false })],
    root: resolve(here, "virtual-list"),
  })
  return [{ bench: "virtual-list", path: "virtual-list/" }]
}
