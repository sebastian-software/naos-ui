import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { gzipSync } from "node:zlib"

import { build } from "vite"
import { naos } from "@naos-ui/vite"

const __dirname = dirname(fileURLToPath(import.meta.url))
const exampleRoot = resolve(__dirname, "..")

function measureBytes(buffer) {
  return {
    gzipBytes: gzipSync(buffer, { level: 9 }).byteLength,
    rawBytes: buffer.byteLength,
  }
}

function collectFiles(dir, prefix = "") {
  const results = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name
    const abs = join(dir, entry.name)
    if (entry.isDirectory()) {
      results.push(...collectFiles(abs, rel))
    } else if (entry.isFile()) {
      results.push({ abs, rel })
    }
  }
  return results
}

const outDir = mkdtempSync(join(tmpdir(), "naos-comparison-measure-"))

try {
  await build({
    base: "/",
    configFile: false,
    build: {
      emptyOutDir: true,
      outDir,
      rollupOptions: {
        input: {
          comparison: resolve(exampleRoot, "comparison.html"),
        },
      },
    },
    logLevel: "silent",
    plugins: [naos({ manifestFile: false })],
    root: exampleRoot,
  })

  const files = collectFiles(outDir)
  const htmlFiles = files.filter((file) => file.rel.endsWith(".html"))
  const cssFiles = files.filter((file) => file.rel.endsWith(".css"))
  const jsFiles = files.filter((file) => file.rel.endsWith(".js"))

  const summarize = (list) => {
    const items = list.map((file) => {
      const content = readFileSync(file.abs)
      return { file: file.rel, ...measureBytes(content) }
    })
    return {
      items,
      totalGzipBytes: items.reduce((sum, item) => sum + item.gzipBytes, 0),
      totalRawBytes: items.reduce((sum, item) => sum + item.rawBytes, 0),
    }
  }

  const componentCss = measureBytes(
    readFileSync(resolve(exampleRoot, "src/plan-comparison.wc.css")),
  )

  const report = {
    componentCss,
    css: summarize(cssFiles),
    html: summarize(htmlFiles),
    js: summarize(jsFiles),
  }

  console.log(JSON.stringify(report, null, 2))
} finally {
  rmSync(outDir, { force: true, recursive: true })
}
