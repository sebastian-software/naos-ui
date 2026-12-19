import { defineArdoConfig } from "ardo/config"

import core from "../../packages/core/package.json" with { type: "json" }

const repository = process.env.GITHUB_REPOSITORY?.split("/")[1] ?? "naos-ui"
const pagesBase = process.env.NAOS_GITHUB_PAGES === "true" ? `/${repository}/` : "/"

const base = (process.env.NAOS_SITE_BASE ?? pagesBase).replace(/\/?$/, "/")

export default defineArdoConfig({
  title: "Naos",
  description: "React-like TSX authoring for native Custom Elements with a small shared runtime.",
  base,
  siteUrl: "https://naos-ui.dev",
  // GitHub Pages serves each page as a folder, so URLs without the slash redirect.
  trailingSlash: true,
  // scripts/brand-assets.mjs renders the card into public/ before each build.
  metadata: { image: `${base}og-image.png`, twitterCard: "summary_large_image" },
  project: {
    name: "Naos",
    // The footer shows this; the docs package itself is never released.
    version: core.version,
    repository: "https://github.com/sebastian-software/naos-ui",
    license: "Apache-2.0",
  },
  sidebar: { sectionOrder: ["guide", "how-it-works", "comparisons", "reference", "core-api"] },
  markdown: { lineNumbers: true },
  api: {
    title: "Core authoring API",
    entryPoints: { "@naos-ui/core": "../../packages/core/src/index.ts" },
    tsconfig: "./tsconfig.api.json",
    out: "core-api",
  },
  // The authoring helper Index is emitted as components/index.md, a directory index.
  redirects: [{ from: "/core-api/components/index/", to: base + "core-api/components/" }],
  seo: { llms: { includeFull: true } },
  // Pages mounts all standalone applications after the docs build.
  linkCheck: { level: "error", exclude: ["demos/**", "playground/**", "showcase/**"] },
})
