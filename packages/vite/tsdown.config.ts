import { readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"

import { defineConfig } from "tsdown/config"

// Vite is ESM-only, so a CommonJS declaration file can't `import` its types
// (TS1479 for consumers with `skipLibCheck: false`). Type-only imports may
// pick the ESM resolution with the `resolution-mode` attribute.
const VITE_IMPORT = /^import \{([^}]*)\} from "vite";$/gm

export default defineConfig({
  clean: true,
  deps: {
    skipNodeModulesBundle: true,
  },
  dts: {
    build: true,
    tsconfig: "./tsconfig.build.json",
  },
  entry: {
    vite: "./src/vite.ts",
  },
  failOnWarn: false,
  format: ["esm", "cjs"],
  hooks: {
    async "build:done"({ chunks }) {
      for (const chunk of chunks) {
        if (!chunk.fileName.endsWith(".d.cts")) {
          continue
        }
        const path = join(chunk.outDir, chunk.fileName)
        const source = await readFile(path, "utf8")
        const rewritten = source.replace(
          VITE_IMPORT,
          'import type {$1} from "vite" with { "resolution-mode": "import" };',
        )
        if (/from "vite";$/m.test(rewritten)) {
          throw new Error(`${chunk.fileName} still imports "vite" without resolution-mode.`)
        }
        await writeFile(path, rewritten)
      }
    },
  },
  platform: "node",
  sourcemap: true,
  target: "node22",
})
