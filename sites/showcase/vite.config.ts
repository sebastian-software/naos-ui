import { defineConfig } from "vite"
import { naos } from "@naos-ui/vite"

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
  plugins: [naos()],
})
