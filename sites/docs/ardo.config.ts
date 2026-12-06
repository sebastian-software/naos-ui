import { defineArdoConfig } from "ardo/config"

const repository = process.env.GITHUB_REPOSITORY?.split("/")[1] ?? "naos-ui"
const pagesBase = process.env.NAOS_GITHUB_PAGES === "true" ? `/${repository}/` : "/"

const base = (process.env.NAOS_SITE_BASE ?? pagesBase).replace(/\/?$/, "/")

export default defineArdoConfig({
  title: "Naos",
  description: "React-like TSX authoring for native Custom Elements with a small shared runtime.",
  base,
  siteUrl: "https://naos-ui.dev",
  project: {
    name: "Naos",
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
