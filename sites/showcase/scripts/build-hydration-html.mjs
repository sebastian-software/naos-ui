import { readFileSync, writeFileSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"

import { renderDeclarativeShadowDom } from "@naos-ui/compiler"

const __dirname = dirname(fileURLToPath(import.meta.url))
const showcaseRoot = resolve(__dirname, "..")
const overviewFile = resolve(showcaseRoot, "src/hydration-overview.wc.tsx")
const source = readFileSync(overviewFile, "utf8")

function resolveInlineStyles(fileSource, filename) {
  const inlineStyles = {}
  const regex =
    /import\s+([A-Za-z_$][A-Za-z0-9_$]*)\s+from\s+["']([^"']+\.css\?inline(?:&[^"']*)?)["']/g
  for (const match of fileSource.matchAll(regex)) {
    const [, localName, importSource] = match
    const cssPath = resolve(dirname(filename), importSource.split("?")[0])
    inlineStyles[localName] = readFileSync(cssPath, "utf8")
  }
  return inlineStyles
}

function escapeHtml(text) {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
}

const initialOverview = {
  release: "Naos v1.2 Platform Rollout",
  status: "Ready for canary",
  approvals: 3,
  regions: "eu-central, us-east, ap-northeast",
}

const rendered = renderDeclarativeShadowDom({
  filename: overviewFile,
  inlineStyles: resolveInlineStyles(source, overviewFile),
  props: {
    release: initialOverview.release,
    status: initialOverview.status,
    regions: initialOverview.regions,
  },
  source,
})

const dsdMarkup = rendered.html.replace(
  `</${rendered.tagName}>`,
  `Light-DOM slot projected before JavaScript upgrade.</${rendered.tagName}>`,
)

const SNAPSHOT_TTL_MS = 30 * 24 * 60 * 60 * 1000
const snapshotOrigin = (process.env.NAOS_SHOWCASE_ORIGIN || "https://naos-ui.dev").replace(
  /\/+$/u,
  "",
)
const rawBase = process.env.NAOS_SHOWCASE_BASE || "/showcase/"
const snapshotBase = rawBase.endsWith("/") ? rawBase : `${rawBase}/`
const snapshotUrl = new URL(`${snapshotBase}hydration.html`, `${snapshotOrigin}/`).href

const snapshotJson = JSON.stringify({
  version: 1,
  url: snapshotUrl,
  route: "/hydration.html",
  expiresAt: Date.now() + SNAPSHOT_TTL_MS,
  data: initialOverview,
  actionData: null,
  resources: [["hydration-overview", initialOverview]],
}).replaceAll("<", "\\u003c")

const html = `<!doctype html>
<html lang="en" class="light">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>DSD Hydration &amp; Code Splitting — Naos UI Showcase</title>
    <meta
      name="description"
      content="Live walkthrough of Declarative Shadow DOM prerendering, snapshot cache hydration, in-place upgrade, and route-level code splitting in Naos UI."
    />
    <link rel="canonical" href="https://naos-ui.dev/showcase/hydration.html" />
    <link rel="icon" href="./node_modules/kerameikos/marks/naos/icons/favicon.ico" sizes="32x32" />
    <link rel="icon" type="image/svg+xml" href="./node_modules/kerameikos/marks/naos/mark-small-on-dark.svg" />
    <link rel="apple-touch-icon" href="./node_modules/kerameikos/marks/naos/icons/apple-touch-icon.png" />
    <meta property="og:type" content="website" />
    <meta property="og:site_name" content="Naos" />
    <meta property="og:title" content="DSD Hydration &amp; Code Splitting — Naos UI Showcase" />
    <meta property="og:description" content="Live walkthrough of Declarative Shadow DOM prerendering, snapshot cache hydration, in-place upgrade, and route-level code splitting in Naos UI." />
    <meta property="og:url" content="https://naos-ui.dev/showcase/hydration.html" />
    <meta property="og:image" content="https://naos-ui.dev/og-image.png" />
    <meta name="twitter:card" content="summary_large_image" />
    <link rel="stylesheet" href="/src/showcase.css" />
    <link rel="stylesheet" href="/src/hydration.css" />
    <script type="module" src="/src/hydration-boot.ts"></script>
  </head>
  <body>
    <div class="showcase-shell">
      <header class="showcase-header">
        <div class="showcase-brand-group">
          <a class="showcase-brand" rel="external" href="%BASE_URL%">
            <img class="showcase-brand-mark" data-naos-mark alt="" width="28" height="28" />
            <span class="showcase-brand-name">Naos</span>
            <span class="showcase-brand-sep" aria-hidden="true">/</span>
            <span class="showcase-brand-context">Showcase</span>
          </a>
        </div>

        <nav class="showcase-app-nav" aria-label="Showcase applications">
          <a class="app-nav-link" rel="external" href="%BASE_URL%">
            <span class="app-nav-title">Relay</span>
            <span class="app-nav-meta">Router · Data · 10k</span>
          </a>
          <a class="app-nav-link" rel="external" href="%BASE_URL%?app=launchpad">
            <span class="app-nav-title">Launchpad</span>
            <span class="app-nav-meta">Native Forms · Tokens</span>
          </a>
          <a class="app-nav-link" rel="external" href="%BASE_URL%?app=pulse">
            <span class="app-nav-title">Pulse</span>
            <span class="app-nav-meta">Streams · 100k Logs</span>
          </a>
          <a class="app-nav-link" rel="external" href="%BASE_URL%hydration.html" aria-current="page">
            <span class="app-nav-title">Hydration</span>
            <span class="app-nav-meta">DSD · Code Splitting</span>
          </a>
        </nav>

        <div class="showcase-actions">
          <a class="header-ext-link" rel="external" href="%NAOS_SITE_ROOT%playground/">Playground</a>
          <a class="header-ext-link" rel="external" href="%NAOS_SITE_ROOT%">Docs</a>
        </div>
      </header>

      <main class="showcase-stage">
        <div class="hydration-page" data-hydration-page>
          <section class="hyd-hero">
            <div>
              <h1 class="hyd-title">Declarative Shadow DOM + Router + Code Splitting</h1>
              <p class="hyd-subtitle">
                This page ships prerendered <code>&lt;template shadowrootmode="open"&gt;</code> HTML
                plus a dehydrated <code>#naos-snapshot</code> cache. Boot the router to hydrate
                Chunk 1 in-place with zero remounts, then hover or click secondary routes to load
                Chunks 2 &amp; 3 on demand.
              </p>
            </div>
            <div class="hyd-hero-actions">
              <button
                type="button"
                class="hyd-btn hyd-btn--primary"
                data-boot-router-btn
              >
                1. Boot router &amp; hydrate
              </button>
              <button
                type="button"
                class="hyd-btn"
                data-raw-dsd-toggle
                aria-expanded="false"
              >
                Inspect DSD HTML
              </button>
            </div>
          </section>

          <section class="hyd-telemetry-grid" aria-label="Live hydration diagnostics">
            <div class="hyd-metric-card">
              <span class="hyd-metric-label">Overview element</span>
              <span class="hyd-metric-value" data-metric-el-status>:not(:defined)</span>
            </div>
            <div class="hyd-metric-card">
              <span class="hyd-metric-label">Shadow root</span>
              <span class="hyd-metric-value" data-metric-shadow>Checking...</span>
            </div>
            <div class="hyd-metric-card">
              <span class="hyd-metric-label">Loaded route chunks</span>
              <span class="hyd-metric-value" data-metric-chunks>0 / 3</span>
            </div>
            <div class="hyd-metric-card">
              <span class="hyd-metric-label">Client loader fetches</span>
              <span class="hyd-metric-value" data-metric-fetches>0</span>
            </div>
          </section>

          <div class="hyd-proof-banner" role="status" data-hydration-proof hidden></div>

          <section class="hyd-raw-drawer" data-raw-dsd-drawer hidden>
            <p class="hyd-raw-title">Prerendered HTML served before JavaScript loads</p>
            <pre class="hyd-raw-pre">${escapeHtml(dsdMarkup)}</pre>
          </section>

          <div class="hyd-workspace">
            <div class="hyd-main-col">
              <nav class="hyd-route-bar" aria-label="Code-split sub-routes">
                <div class="hyd-route-links">
                  <a
                    class="hyd-route-link"
                    data-hydration-route="overview"
                    data-locked="true"
                    aria-current="page"
                    href="%BASE_URL%hydration.html"
                  >
                    <span>Overview (DSD)</span>
                    <span class="hyd-chunk-pill" data-chunk-pill="overview">unloaded</span>
                  </a>
                  <a
                    class="hyd-route-link"
                    data-hydration-route="metrics"
                    data-naos-prefetch="hover"
                    data-locked="true"
                    href="%BASE_URL%hydration/metrics"
                  >
                    <span>Edge Metrics</span>
                    <span class="hyd-chunk-pill" data-chunk-pill="metrics">unloaded</span>
                  </a>
                  <a
                    class="hyd-route-link"
                    data-hydration-route="changelog"
                    data-naos-prefetch="hover"
                    data-locked="true"
                    href="%BASE_URL%hydration/checklist"
                  >
                    <span>Rollout Checklist</span>
                    <span class="hyd-chunk-pill" data-chunk-pill="changelog">unloaded</span>
                  </a>
                </div>
                <span class="hyd-route-hint">Hover prefetches chunk · Click navigates</span>
              </nav>

              <div data-hydration-outlet>${dsdMarkup}</div>
            </div>

            <aside class="hyd-side-panel" aria-label="Hydration & chunk timeline">
              <header class="hyd-side-head">
                <h2 class="hyd-side-title">Live lifecycle log</h2>
              </header>
              <ul class="hyd-timeline" data-hydration-timeline></ul>
            </aside>
          </div>
        </div>
      </main>
    </div>

    <script id="naos-snapshot" type="application/json">${snapshotJson}</script>
  </body>
</html>
`

writeFileSync(resolve(showcaseRoot, "hydration.html"), html)
console.log(`Generated ${resolve(showcaseRoot, "hydration.html")} (${rendered.tagName})`)
