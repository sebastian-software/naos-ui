import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { gzipSync } from "node:zlib"
import { build } from "tsdown"

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const distDir = join(rootDir, "packages/primitives/dist")

/**
 * Ceilings for the code a page loads up front (min+gzip, everything bundled).
 * Lazy chunks, such as the `@naos-ui/virtual` driver that option lists load
 * only when `virtual` is set, are reported but not counted (#455).
 */
export const primitiveSizeChecks = Object.freeze([
  { label: "barrel (all elements)", modules: ["index"], budgetBytes: 192 * 1024 },
  // The hydration helpers moved into the runtime (#453): one small element
  // pays for them once, every further element saves its own copy.
  // 4.7 kB since #345: the runtime stops effect update loops and restores
  // defaults for null prop writes (about 110 B).
  { label: "button", modules: ["button"], budgetBytes: 4.7 * 1024 },
  { label: "select + select-item", modules: ["select", "select-item"], budgetBytes: 30 * 1024 },
  {
    label: "combobox + combobox-item",
    modules: ["combobox", "combobox-item"],
    budgetBytes: 30 * 1024,
  },
  {
    label: "listbox + listbox-item",
    modules: ["listbox", "listbox-item"],
    budgetBytes: 27.5 * 1024,
  },
])

export async function measurePrimitiveModules(modules) {
  const workDir = mkdtempSync(join(tmpdir(), "naos-primitives-size-"))
  const entryPath = join(workDir, "entry.mjs")
  const outDir = join(workDir, "out")
  try {
    writeFileSync(
      entryPath,
      modules.map((name) => `import ${JSON.stringify(join(distDir, `${name}.mjs`))}`).join("\n"),
    )
    await build({
      clean: true,
      deps: { alwaysBundle: [/./] },
      dts: false,
      entry: { bundle: entryPath },
      format: ["esm"],
      logLevel: "silent",
      minify: true,
      outDir,
      platform: "browser",
      target: "es2023",
      treeshake: true,
    })
    const files = readdirSync(outDir).filter((name) => name.endsWith(".js"))
    const gzip = (name) => gzipSync(readFileSync(join(outDir, name)), { level: 9 }).byteLength
    const entryName = files.find((name) => name.startsWith("bundle"))
    if (!entryName) throw new Error(`primitives-size: no entry chunk in ${files.join(", ")}`)
    const lazy = files.filter((name) => name !== entryName)
    return {
      rawBytes: readFileSync(join(outDir, entryName)).byteLength,
      gzipBytes: gzip(entryName),
      lazyGzipBytes: lazy.reduce((total, name) => total + gzip(name), 0),
    }
  } finally {
    rmSync(workDir, { force: true, recursive: true })
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  for (const { label, modules, budgetBytes } of primitiveSizeChecks) {
    const { rawBytes, gzipBytes, lazyGzipBytes } = await measurePrimitiveModules(modules)
    const kb = (bytes) => (bytes / 1024).toFixed(2)
    console.log(
      `@naos-ui/primitives ${label}: ${gzipBytes} B (${kb(gzipBytes)} kB) min+gzip up front / ${rawBytes} B raw` +
        (lazyGzipBytes ? `, ${kb(lazyGzipBytes)} kB lazy` : "") +
        ` (budget <= ${kb(budgetBytes)} kB)`,
    )
    if (gzipBytes > budgetBytes) {
      console.error(`primitives-size: ${label} (${gzipBytes} B) exceeded budget (${budgetBytes} B)`)
      process.exitCode = 1
    }
  }
}
