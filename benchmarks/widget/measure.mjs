// What a visitor downloads for one interactive widget on an otherwise static page.
//
// The same wall calculator (the one on the docs home page), written once per tool and built the
// way a site would ship it: one minified ES module with everything it needs, the component's CSS
// included. The result goes to sites/docs/app/data/widget-size.json, which the home page shows.
//
// Run from the repository root, after `pnpm build:native && pnpm build`:
//   node benchmarks/widget/measure.mjs

import { readFile, writeFile } from "node:fs/promises"
import { fileURLToPath } from "node:url"
import { gzipSync } from "node:zlib"

import { naos } from "@naos-ui/vite"
import { build } from "vite"

const here = fileURLToPath(new URL(".", import.meta.url))
const output = new URL("../../sites/docs/app/data/widget-size.json", import.meta.url)

const widgets = [
  {
    entry: "naos.js",
    name: "Naos",
    package: "@naos-ui/runtime",
    plugins: [naos({ manifestFile: false })],
  },
  { entry: "preact.jsx", name: "Preact", package: "preact" },
  { entry: "lit.js", name: "Lit", package: "lit" },
  { entry: "react.jsx", name: "React", package: "react-dom" },
]

async function installedVersion(name) {
  const file = new URL(`../node_modules/${name}/package.json`, import.meta.url)
  return JSON.parse(await readFile(file, "utf8")).version
}

async function bundle({ entry, plugins = [] }) {
  const [result] = [
    await build({
      build: {
        minify: true,
        modulePreload: false,
        reportCompressedSize: false,
        rollupOptions: { input: `${here}${entry}` },
        target: "es2023",
        write: false,
      },
      configFile: false,
      logLevel: "warn",
      mode: "production",
      plugins,
      root: here,
    }),
  ].flat()
  const chunks = result.output.filter((file) => file.type === "chunk")
  if (chunks.length !== 1) throw new Error(`${entry} built ${chunks.length} chunks, expected 1.`)
  return chunks[0].code
}

const rows = []
for (const widget of widgets) {
  const code = await bundle(widget)
  rows.push({
    gzip: gzipSync(code, { level: 9 }).byteLength,
    name: widget.name,
    raw: Buffer.byteLength(code),
    version: await installedVersion(widget.package),
  })
}
rows.sort((a, b) => a.gzip - b.gzip)

const report = { measuredAt: new Date().toISOString().slice(0, 10), rows }
await writeFile(output, `${JSON.stringify(report, null, 2)}\n`)
console.table(rows)
