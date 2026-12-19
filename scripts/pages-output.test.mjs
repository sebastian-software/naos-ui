import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import test from "node:test"

import { checkPagesOutput } from "./check-pages-output.mjs"
import { addSitemapUrls } from "./pages-sitemap.mjs"

const SITE = "https://naos-ui.dev/"

const SITEMAP = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url>
    <loc>https://naos-ui.dev/</loc>
  </url>
</urlset>
`

function page({ canonical, main = 1, icon = "/icon.svg", touch = "/apple-touch-icon.png" }) {
  return `<!doctype html><html><head>
<meta name="description" content="A page."/>
<link rel="canonical" href="${canonical}"/>
<link rel="icon" href="${icon}"/>
<link rel="apple-touch-icon" href="${touch}"/>
<link rel="ard" href="https://naos-ui.dev/.well-known/ard.json"/>
<meta property="og:image" content="https://naos-ui.dev/og-image.png"/>
</head><body>${"<main></main>".repeat(main)}</body></html>`
}

function artifact(files) {
  const dir = mkdtempSync(join(tmpdir(), "naos-pages-"))
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true })
    writeFileSync(join(dir, path), content)
  }
  return dir
}

const BRAND_FILES = {
  "icon.svg": "<svg/>",
  "apple-touch-icon.png": "png",
  "og-image.png": "png",
  ".well-known/ard.json": "{}",
}

test("addSitemapUrls appends missing URLs once and keeps the listed ones", () => {
  const xml = addSitemapUrls(SITEMAP, [
    "https://naos-ui.dev/",
    "https://naos-ui.dev/playground/",
    "https://naos-ui.dev/showcase/hydration.html",
  ])
  assert.equal(xml.match(/<loc>https:\/\/naos-ui\.dev\/<\/loc>/gu)?.length, 1)
  assert.match(xml, /<loc>https:\/\/naos-ui\.dev\/playground\/<\/loc>/u)
  assert.match(
    xml,
    /<loc>https:\/\/naos-ui\.dev\/showcase\/hydration\.html<\/loc>\n {2}<\/url>\n<\/urlset>/u,
  )
  assert.equal(addSitemapUrls(xml, ["https://naos-ui.dev/playground/"]), xml)
  assert.throws(() => addSitemapUrls("<urlset>", ["https://naos-ui.dev/"]), /no <\/urlset>/u)
})

test("checkPagesOutput accepts a complete artifact", (t) => {
  const dir = artifact({
    ...BRAND_FILES,
    "index.html": page({ canonical: SITE }),
    "guide/start/index.html": page({ canonical: `${SITE}guide/start/` }),
    "showcase/hydration.html": page({
      canonical: `${SITE}showcase/hydration.html`,
      icon: "./assets/mark.svg",
    }),
    "showcase/assets/mark.svg": "<svg/>",
    "404.html": "<html><head></head><body><main></main><main></main></body></html>",
    "old/index.html": '<html><head><meta http-equiv="refresh" content="0;url=/"></head></html>',
    "playground/preview.html":
      '<html><head><meta name="robots" content="noindex" /></head><body></body></html>',
    "sitemap.xml": addSitemapUrls(SITEMAP, [`${SITE}guide/start/`]),
  })
  t.after(() => rmSync(dir, { recursive: true }))
  assert.deepEqual(checkPagesOutput(dir, SITE), [])
})

test("checkPagesOutput reports each broken page and sitemap entry", (t) => {
  const { "og-image.png": _og, ".well-known/ard.json": _ard, ...files } = BRAND_FILES
  const dir = artifact({
    ...files,
    "index.html": page({ canonical: SITE, main: 2 }),
    "guide/start/index.html": page({ canonical: `${SITE}guide/start`, touch: "/icon.svg" }),
    "sitemap.xml": addSitemapUrls(SITEMAP, [`${SITE}guide/start`, `${SITE}missing/`]),
  })
  t.after(() => rmSync(dir, { recursive: true }))
  assert.deepEqual(checkPagesOutput(dir, SITE).sort(), [
    "guide/start/index.html: apple-touch-icon /icon.svg is an SVG, which iOS ignores",
    "guide/start/index.html: ard https://naos-ui.dev/.well-known/ard.json is not in the artifact",
    "guide/start/index.html: canonical https://naos-ui.dev/guide/start redirects: it needs a trailing slash",
    "guide/start/index.html: og:image https://naos-ui.dev/og-image.png is not in the artifact",
    "index.html: ard https://naos-ui.dev/.well-known/ard.json is not in the artifact",
    "index.html: has 2 <main> landmarks",
    "index.html: og:image https://naos-ui.dev/og-image.png is not in the artifact",
    "sitemap.xml: https://naos-ui.dev/guide/start redirects: it needs a trailing slash",
    "sitemap.xml: https://naos-ui.dev/missing/ is not in the artifact",
  ])
})
