import { readFileSync, writeFileSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"

import { renderDeclarativeShadowDom } from "@naos-ui/compiler"

const __dirname = dirname(fileURLToPath(import.meta.url))
const root = resolve(__dirname, "../../..")
const componentFilename = resolve(root, "examples/counter/src/plan-comparison.wc.tsx")
const componentSource = readFileSync(componentFilename, "utf8")

function resolveInlineStyles(source, filename) {
  const inlineStyles = {}
  const regex =
    /import\s+([A-Za-z_$][A-Za-z0-9_$]*)\s+from\s+["']([^"']+\.css\?inline(?:&[^"']*)?)["']/g
  for (const match of source.matchAll(regex)) {
    const [, localName, importSource] = match
    const cssPath = resolve(dirname(filename), importSource.split("?")[0])
    inlineStyles[localName] = readFileSync(cssPath, "utf8")
  }
  return inlineStyles
}

const inlineStyles = resolveInlineStyles(componentSource, componentFilename)

function renderInstance(id, props) {
  const rendered = renderDeclarativeShadowDom({
    filename: componentFilename,
    inlineStyles,
    props,
    source: componentSource,
  })
  return {
    ...rendered,
    html: rendered.html.replace(`<${rendered.tagName}`, `<${rendered.tagName} id="${id}"`),
  }
}

const englishInstance = renderInstance("comparison-en", {
  altHeading: "Abrechnungszeitraum",
  altLocale: "de",
  altPrimaryLabel: "Monatliche Abrechnung mit flexibler Kündigung",
  altPrimaryPrice: "18 € / Monat",
  altPrimarySummary: "Monatlich kündbar ohne feste Vertragslaufzeit.",
  altSecondaryLabel: "Jährliche Abrechnung mit Team-Lizenz und Vorrang-Support",
  altSecondaryPrice: "14 € / Monat",
  altSecondarySummary: "Jährliche Abrechnung inklusive zwei Gratis-Monaten.",
  heading: "Team plan comparison",
  initialSecondary: false,
  locale: "en",
  primaryLabel: "Monthly",
  primaryPrice: "$18 / month",
  primarySummary: "Pay month by month and cancel anytime.",
  secondaryLabel: "Annual",
  secondaryPrice: "$14 / month",
  secondarySummary: "Billed yearly with two months included.",
  switchToAltLabel: "Deutsch",
  switchToBaseLabel: "English",
})

const germanInstance = renderInstance("comparison-de", {
  altHeading: "Team plan comparison",
  altLocale: "en",
  altPrimaryLabel: "Monthly",
  altPrimaryPrice: "$18 / month",
  altPrimarySummary: "Pay month by month and cancel anytime.",
  altSecondaryLabel: "Annual",
  altSecondaryPrice: "$14 / month",
  altSecondarySummary: "Billed yearly with two months included.",
  heading: "Tarifvergleich für Teams",
  initialSecondary: true,
  locale: "de",
  primaryLabel: "Monatliche Abrechnung mit flexibler Kündigung",
  primaryPrice: "18 € / Monat",
  primarySummary: "Monatlich kündbar ohne feste Vertragslaufzeit.",
  secondaryLabel: "Jährliche Abrechnung mit Team-Lizenz und Vorrang-Support",
  secondaryPrice: "14 € / Monat",
  secondarySummary: "Jährliche Abrechnung inklusive zwei Gratis-Monaten.",
  switchToAltLabel: "English",
  switchToBaseLabel: "Deutsch",
})

const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta
      name="description"
      content="Localized Declarative Shadow DOM comparison built from one Naos component with outer theme tokens and delayed upgrade."
    />
    <link rel="canonical" href="https://naos-ui.dev/demos/comparison.html" />
    <link rel="icon" href="./node_modules/kerameikos/marks/naos/icons/favicon.ico" sizes="32x32" />
    <link rel="icon" type="image/svg+xml" href="./node_modules/kerameikos/marks/naos/mark-small-on-dark.svg" />
    <link rel="apple-touch-icon" href="./node_modules/kerameikos/marks/naos/icons/apple-touch-icon.png" />
    <meta property="og:type" content="website" />
    <meta property="og:site_name" content="Naos" />
    <meta property="og:title" content="Naos Localized DSD Comparison" />
    <meta
      property="og:description"
      content="Localized Declarative Shadow DOM comparison built from one Naos component with outer theme tokens and delayed upgrade."
    />
    <meta property="og:url" content="https://naos-ui.dev/demos/comparison.html" />
    <meta property="og:image" content="https://naos-ui.dev/og-image.png" />
    <meta name="twitter:card" content="summary_large_image" />
    <title>Naos Localized DSD Comparison</title>
    <link rel="stylesheet" href="/src/comparison.css" />
  </head>
  <body data-demo-mode="dsd-comparison">
    <header class="page-header">
      <p class="eyebrow">Naos progressive enhancement</p>
      <h1>Localized static comparison with delayed upgrade.</h1>
      <p class="intro">
        Public page content stays ordinary HTML. Both interactive comparisons below are
        prerendered with <code>renderDeclarativeShadowDom()</code> from the same
        <code>plan-comparison.wc.tsx</code> component and compiler version as the client module.
      </p>
      <nav class="demo-nav" aria-label="Demo pages">
        <a href="./">Vite build</a>
        <a href="./dsd.html">Static DSD</a>
        <a href="./comparison.html">Localized comparison</a>
        <a href="./comparison.html?delayUpgrade=1">Delayed upgrade</a>
      </nav>
    </header>

    <main class="page-main">
      <div class="comparison-grid">
        <article class="comparison-panel" id="panel-en" aria-labelledby="panel-en-title">
          <p class="section-kicker">Instance 01 · English · Default theme</p>
          <h2 id="panel-en-title">Default teal token theme</h2>
          <p>
            Starts on Monthly billing in English with JSON props rendered directly into the
            declarative shadow root.
          </p>
          ${englishInstance.html}
          <output id="comparison-en-log" data-activations="0" data-locale="en" data-selected="primary">No client updates yet</output>
        </article>

        <article class="comparison-panel theme-violet" id="panel-de" aria-labelledby="panel-de-title">
          <p class="section-kicker">Instance 02 · Deutsch · Outer token override</p>
          <h2 id="panel-de-title">Violet token theme with long German labels</h2>
          <p>
            Starts on Annual billing in German. Outer CSS custom properties on the article
            override the shadow tree accent and surface without touching internal markers.
          </p>
          ${germanInstance.html}
          <output id="comparison-de-log" data-activations="0" data-locale="de" data-selected="secondary">Keine Client-Aktionen bisher</output>
        </article>
      </div>

      <section class="static-notes" aria-labelledby="static-notes-title">
        <h2 id="static-notes-title">Prerender boundary on this page</h2>
        <ul>
          <li>
            <strong>Initial JSON props:</strong> headings, button labels, prices, summaries, and
            initial selection attributes render in static HTML and remain readable with scripts
            disabled.
          </li>
          <li>
            <strong>Computed labels:</strong> the footer status line uses <code>computed()</code>,
            so it stays empty in static HTML and populates after the custom element upgrades.
          </li>
          <li>
            <strong>Client-only updates:</strong> state toggles, locale switches, activation counts,
            and <code>comparison-change</code> events run only after the client module loads.
          </li>
        </ul>
      </section>
    </main>

    <script type="module">
      const params = new URLSearchParams(window.location.search)
      let upgrade
      window.__naosUpgrade = () => (upgrade ??= import("/src/comparison-main.ts"))
      if (!params.has("delayUpgrade")) {
        window.__naosUpgrade()
      }
    </script>
  </body>
</html>
`

writeFileSync(resolve(root, "examples/counter/comparison.html"), html)
