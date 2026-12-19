import { resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { defineConfig, type Plugin } from "vite"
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

// On GitHub Pages the showcase is mounted one level below the site root, next
// to the playground and docs. Header links to those must not depend on the
// current route, so they are written as absolute paths at build time.
function siteLinks(base: string): Plugin {
  const siteRoot = base.replace(/[^/]+\/$/u, "")
  return {
    name: "showcase-site-links",
    transformIndexHtml: {
      order: "pre",
      handler: (html) => html.replaceAll("%NAOS_SITE_ROOT%", siteRoot),
    },
  }
}

const base = showcaseBasePath()

export default defineConfig({
  base,
  build: {
    rollupOptions: {
      input: {
        main: resolve(rootDir, "index.html"),
        hydration: resolve(rootDir, "hydration.html"),
      },
    },
  },
  plugins: [siteLinks(base), naos()],
})
