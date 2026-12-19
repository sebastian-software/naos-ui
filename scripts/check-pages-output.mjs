// Checks the assembled GitHub Pages artifact (docs plus the copied apps)
// before it is uploaded: every page states a description, a canonical URL that
// needs no redirect, and a social preview image; it has at most one <main>
// landmark; and every icon, canonical, `ard` and image link, as well as every
// sitemap URL, points at a file that is in the artifact.
//
// Usage: node scripts/check-pages-output.mjs <artifact dir> <site URL>
//   e.g. node scripts/check-pages-output.mjs sites/docs/build/client https://naos-ui.dev/

import { existsSync, readFileSync, readdirSync, statSync } from "node:fs"
import { join, relative, sep } from "node:path"
import { pathToFileURL } from "node:url"

/** Every attribute of each tag with the given name, as a lowercase-keyed map. */
function tags(html, name) {
  const found = []
  for (const [, attrs] of html.matchAll(new RegExp(`<${name}\\b([^>]*)>`, "giu"))) {
    const map = new Map()
    for (const [, key, value] of attrs.matchAll(/([\w:-]+)\s*=\s*"([^"]*)"/gu)) {
      map.set(key.toLowerCase(), value.replaceAll("&amp;", "&"))
    }
    found.push(map)
  }
  return found
}

function metaContent(head, key) {
  return tags(head, "meta")
    .find((attrs) => attrs.get("name") === key || attrs.get("property") === key)
    ?.get("content")
}

/** The artifact file that serves a URL on the site, or null for other origins. */
export function fileForUrl(dir, siteUrl, url) {
  const site = new URL(siteUrl)
  if (url.origin !== site.origin || !url.pathname.startsWith(site.pathname)) return null
  const path = decodeURIComponent(url.pathname.slice(site.pathname.length))
  return join(dir, path === "" || path.endsWith("/") ? `${path}index.html` : path)
}

function isFile(path) {
  return existsSync(path) && statSync(path).isFile()
}

/**
 * Problems with one page, given its URL on the site and its HTML.
 *
 * @param {{ dir: string, siteUrl: string, pageUrl: URL, html: string }} page
 * @returns {string[]}
 */
export function checkPage({ dir, siteUrl, pageUrl, html }) {
  const problems = []
  const head = html.slice(0, Math.max(html.search(/<\/head>/iu), 0))
  const mains = html.match(/<main\b/giu)?.length ?? 0
  if (mains > 1) problems.push(`has ${mains} <main> landmarks`)
  if (!metaContent(head, "description")) problems.push("has no meta description")
  if (!metaContent(head, "og:image")) problems.push("has no og:image")

  const links = tags(head, "link")
  const canonical = links.find((attrs) => attrs.get("rel") === "canonical")?.get("href")
  let checkCanonicalTarget = false
  if (canonical == null) {
    problems.push("has no canonical link")
  } else if (!canonical.startsWith(siteUrl)) {
    problems.push(`canonical ${canonical} is not on ${siteUrl}`)
  } else if (!/(?:\/|\.html)$/u.test(new URL(canonical).pathname)) {
    problems.push(`canonical ${canonical} redirects: it needs a trailing slash`)
  } else {
    checkCanonicalTarget = true
  }

  const targets = links
    .filter((attrs) => /^(?:icon|apple-touch-icon|ard)$/u.test(attrs.get("rel") ?? ""))
    .map((attrs) => [attrs.get("rel"), attrs.get("href")])
  targets.push(["og:image", metaContent(head, "og:image")])
  if (checkCanonicalTarget) targets.push(["canonical", canonical])
  for (const [rel, href] of targets) {
    if (href == null || href.startsWith("data:")) continue
    const url = new URL(href, pageUrl)
    if (rel === "apple-touch-icon" && url.pathname.endsWith(".svg")) {
      problems.push(`apple-touch-icon ${href} is an SVG, which iOS ignores`)
    }
    const file = fileForUrl(dir, siteUrl, url)
    if (file != null && !isFile(file)) problems.push(`${rel} ${href} is not in the artifact`)
  }
  return problems
}

function htmlFiles(dir) {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".html"))
    .map((entry) => join(entry.parentPath, entry.name))
}

/**
 * Problems across the whole artifact, one line each.
 *
 * @param {string} dir
 * @param {string} siteUrl Site root URL with a trailing slash.
 * @returns {string[]}
 */
export function checkPagesOutput(dir, siteUrl) {
  const problems = []
  for (const file of htmlFiles(dir)) {
    const path = relative(dir, file).split(sep).join("/")
    // The 404 page is served at any URL; redirect stubs have no content of their own.
    if (path === "404.html") continue
    const html = readFileSync(file, "utf8")
    if (/http-equiv="refresh"/iu.test(html)) continue
    // Pages kept out of search, such as the playground's sandboxed preview
    // frame, need no description, social card, or canonical URL.
    if (/<meta\s+name="robots"\s+content="[^"]*noindex/iu.test(html)) continue
    const pagePath = path === "index.html" ? "" : path.replace(/\/index\.html$/u, "/")
    const pageUrl = new URL(pagePath, siteUrl)
    for (const problem of checkPage({ dir, siteUrl, pageUrl, html })) {
      problems.push(`${path}: ${problem}`)
    }
  }

  const sitemap = join(dir, "sitemap.xml")
  if (isFile(sitemap)) {
    for (const [, loc] of readFileSync(sitemap, "utf8").matchAll(/<loc>([^<]*)<\/loc>/gu)) {
      const url = new URL(loc.replaceAll("&amp;", "&"))
      const file = fileForUrl(dir, siteUrl, url)
      if (!/(?:\/|\.html)$/u.test(url.pathname)) {
        problems.push(`sitemap.xml: ${loc} redirects: it needs a trailing slash`)
      } else if (file == null || !isFile(file)) {
        problems.push(`sitemap.xml: ${loc} is not in the artifact`)
      }
    }
  } else {
    problems.push("sitemap.xml is missing")
  }
  return problems
}

function main(argv) {
  const [dir, siteUrl] = argv
  if (!dir || !siteUrl?.endsWith("/")) {
    throw new Error("Usage: check-pages-output.mjs <artifact dir> <site URL ending in />")
  }
  const problems = checkPagesOutput(dir, siteUrl)
  if (problems.length > 0) {
    console.error(
      `The Pages artifact has ${problems.length} problem(s):\n- ${problems.join("\n- ")}`,
    )
    process.exitCode = 1
    return
  }
  console.log(`Checked ${htmlFiles(dir).length} pages and the sitemap in ${dir}`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2))
}
