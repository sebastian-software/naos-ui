import { resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { defineConfig } from "vite"
import { naos } from "@naos-ui/vite"

const rootDir = fileURLToPath(new URL(".", import.meta.url))

function showcaseBasePath(): string {
  if (process.env.NAOS_SHOWCASE_BASE) {
    return process.env.NAOS_SHOWCASE_BASE
  }

  if (process.env.NAOS_GITHUB_PAGES === "true") {
    return "/showcase/"
  }

  return "/"
}

export default defineConfig({
  base: showcaseBasePath(),
  build: {
    rollupOptions: {
      input: {
        main: resolve(rootDir, "index.html"),
        hydration: resolve(rootDir, "hydration.html"),
      },
    },
  },
  plugins: [naos()],
})
