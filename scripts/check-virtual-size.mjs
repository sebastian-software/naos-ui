import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { gzipSync } from "node:zlib"
import { build } from "tsdown"

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const distEntry = join(rootDir, "packages/virtual/dist/index.mjs")

/** Hard ceiling for the fixed-size virtualization path (ADR 0026 / RFC 0011). */
export const FIXED_PATH_MAX_GZIP_BYTES = 3072

export async function measureVirtualFixedPath() {
  const workDir = mkdtempSync(join(tmpdir(), "naos-virtual-size-"))
  const entryPath = join(workDir, "entry.mjs")
  const outDir = join(workDir, "out")
  try {
    writeFileSync(
      entryPath,
      [
        `import { fixedLayout, containerDriver, computeVirtualSegments, resolveFocusedChild, watchPinnedFocusOut, syncSpacer } from ${JSON.stringify(distEntry)}`,
        `export { fixedLayout, containerDriver, computeVirtualSegments, resolveFocusedChild, watchPinnedFocusOut, syncSpacer }`,
      ].join("\n"),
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
      budgetBytes: FIXED_PATH_MAX_GZIP_BYTES,
    }
  } finally {
    rmSync(workDir, { force: true, recursive: true })
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const { rawBytes, gzipBytes, budgetBytes } = await measureVirtualFixedPath()
  const kb = (gzipBytes / 1024).toFixed(2)
  const limitKb = (budgetBytes / 1024).toFixed(2)
  console.log(
    `@naos-ui/virtual fixed-size path: ${gzipBytes} B (${kb} kB) min+gzip / ${rawBytes} B raw (budget <= ${budgetBytes} B / ${limitKb} kB)`,
  )
  if (gzipBytes > budgetBytes) {
    console.error(
      `virtual-size: fixed-size path (${gzipBytes} B) exceeded budget (${budgetBytes} B)`,
    )
    process.exitCode = 1
  }
}
