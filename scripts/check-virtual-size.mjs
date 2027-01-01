import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { gzipSync } from "node:zlib"
import { build } from "tsdown"

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const distEntry = join(rootDir, "packages/virtual/dist/index.mjs")

/**
 * Hard ceilings from ADR 0026. The same bundle can be up to 20 B larger on CI
 * than on your machine: Node.js builds bring different versions of zlib. CI, and
 * the builds from nodejs.org on macOS too, measure more than Homebrew's.
 */
export const FIXED_PATH_MAX_GZIP_BYTES = 4915
export const MEASURED_PATH_MAX_GZIP_BYTES = 6451

/** Each list of exports is what generated code imports for that kind of list. */
async function measureEntry(exportsList, budgetBytes) {
  const workDir = mkdtempSync(join(tmpdir(), "naos-virtual-size-"))
  const entryPath = join(workDir, "entry.mjs")
  const outDir = join(workDir, "out")
  try {
    const names = exportsList.join(", ")
    writeFileSync(
      entryPath,
      [`import { ${names} } from ${JSON.stringify(distEntry)}`, `export { ${names} }`].join("\n"),
    )
    await build({
      clean: true,
      dts: false,
      entry: { bundle: entryPath },
      format: ["esm"],
      logLevel: "silent",
      minify: true,
      outDir,
      platform: "browser",
      target: "es2022",
      treeshake: true,
    })
    const code = readFileSync(join(outDir, "bundle.js"))
    const gzip = gzipSync(code, { level: 9 })
    return {
      rawBytes: code.byteLength,
      gzipBytes: gzip.byteLength,
      budgetBytes,
    }
  } finally {
    rmSync(workDir, { force: true, recursive: true })
  }
}

export async function measureVirtualFixedPath() {
  return measureEntry(
    [
      "fixedLayout",
      "containerDriver",
      "resolveFocusedChild",
      "watchPinnedFocusOut",
      "syncItems",
      "syncSpacer",
    ],
    FIXED_PATH_MAX_GZIP_BYTES,
  )
}

export async function measureVirtualMeasuredPath() {
  return measureEntry(
    [
      "measuredLayout",
      "containerDriver",
      "resolveFocusedChild",
      "watchPinnedFocusOut",
      "syncItems",
      "syncSpacer",
    ],
    MEASURED_PATH_MAX_GZIP_BYTES,
  )
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const checks = [
    ["fixed-size path", await measureVirtualFixedPath()],
    ["measured-size path", await measureVirtualMeasuredPath()],
  ]

  for (const [label, { rawBytes, gzipBytes, budgetBytes }] of checks) {
    const kb = (gzipBytes / 1024).toFixed(2)
    const limitKb = (budgetBytes / 1024).toFixed(2)
    console.log(
      `@naos-ui/virtual ${label}: ${gzipBytes} B (${kb} kB) min+gzip / ${rawBytes} B raw (budget <= ${budgetBytes} B / ${limitKb} kB)`,
    )
    if (gzipBytes > budgetBytes) {
      console.error(`virtual-size: ${label} (${gzipBytes} B) exceeded budget (${budgetBytes} B)`)
      process.exitCode = 1
    }
  }
}
