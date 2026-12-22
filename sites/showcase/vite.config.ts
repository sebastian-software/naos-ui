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

// Align the prerendered #naos-snapshot URL to the serving origin during local
// dev or when NAOS_SHOWCASE_ORIGIN is explicitly provided (e.g. local Pages
// preview). Production builds without NAOS_SHOWCASE_ORIGIN keep the canonical
// https://naos-ui.dev/showcase/hydration.html URL untouched, and expiresAt is
// never rewritten at boot.
function hydrationSnapshotOrigin(base: string): Plugin {
  const normalizedBase = base.endsWith("/") ? base : `${base}/`
  const explicitOrigin = process.env.NAOS_SHOWCASE_ORIGIN?.replace(/\/+$/u, "")

  return {
    name: "showcase-hydration-snapshot-origin",
    transformIndexHtml: {
      order: "pre",
      handler(html, ctx) {
        if (!html.includes('id="naos-snapshot"')) return html

        let targetOrigin = explicitOrigin
        if (!targetOrigin && ctx.server) {
          const localUrl = ctx.server.resolvedUrls?.local[0]
          if (localUrl) {
            targetOrigin = new URL(localUrl).origin
          } else {
            const addr = ctx.server.httpServer?.address()
            if (addr && typeof addr === "object") {
              const host =
                addr.address === "::" || addr.address === "0.0.0.0" ? "127.0.0.1" : addr.address
              targetOrigin = `http://${host}:${addr.port}`
            }
          }
        }
        if (!targetOrigin) return html

        const targetUrl = new URL(`${normalizedBase}hydration.html`, `${targetOrigin}/`).href
        return html.replace(
          /(<script id="naos-snapshot" type="application\/json">)([\s\S]*?)(<\/script>)/u,
          (_match, open: string, raw: string, close: string) => {
            const parsed = JSON.parse(raw) as Record<string, unknown>
            const updated = JSON.stringify({ ...parsed, url: targetUrl }).replaceAll("<", "\\u003c")
            return `${open}${updated}${close}`
          },
        )
      },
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
  plugins: [siteLinks(base), hydrationSnapshotOrigin(base), naos()],
})
