// Build entry for the Naos benchmark apps.
//
// Contract used by runner/build.mjs for every `apps/<framework>/build.mjs`:
//   export async function build({ outDir, minify }): Promise<{ bench: string, path: string }[]>
// `outDir` is `<variant dir>/<framework>`; each returned `path` is relative
// to it and must contain a self-contained index.html.

import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

import { naos } from "@naos-ui/vite"

import { buildStaticApp, prerendered } from "../../runner/vite-build.mjs"
import { writeBindingsSource } from "./bindings/generate.mjs"
import { prerenderNews } from "./news/prerender.mjs"

const here = dirname(fileURLToPath(import.meta.url))
const benches = [
  "table",
  "table-components",
  "todomvc",
  "components",
  "bindings",
  "virtual-list",
  "form",
  "chat",
  "news",
  "dbmon",
]

export async function build({ outDir, minify }) {
  await writeBindingsSource()

  const built = []
  for (const bench of benches) {
    // Imperative DOM backend (the compiler default), no prerender: the
    // benchmarks measure client-side mount and update. Only `news` starts
    // from server-rendered HTML.
    const plugins = [naos({ manifestFile: false, prerender: false })]
    if (bench === "news") plugins.push(prerendered(await prerenderNews()))
    await buildStaticApp({
      minify,
      outDir: join(outDir, bench),
      plugins,
      root: resolve(here, bench),
    })
    built.push({ bench, path: `${bench}/` })
  }
  return built
}
