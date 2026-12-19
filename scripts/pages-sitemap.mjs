// Ardo writes sitemap.xml for the docs pages only. The playground, showcase and
// demos are copied into the Pages artifact afterwards, so this script adds
// their entry pages to the sitemap once the artifact is assembled.
//
// Usage: node scripts/pages-sitemap.mjs <sitemap.xml> <url> ...

import { readFileSync, writeFileSync } from "node:fs"
import { pathToFileURL } from "node:url"

/** Escapes the characters XML text may not contain. */
function escapeXml(value) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
}

/**
 * Adds a `<url>` entry for each URL the sitemap doesn't list yet.
 *
 * @param {string} xml
 * @param {ReadonlyArray<string>} urls
 * @returns {string}
 */
export function addSitemapUrls(xml, urls) {
  const end = xml.lastIndexOf("</urlset>")
  if (end === -1) throw new Error("sitemap.xml has no </urlset> element.")
  const listed = new Set([...xml.matchAll(/<loc>([^<]*)<\/loc>/gu)].map(([, loc]) => loc))
  const entries = urls
    .map((url) => {
      const parsed = new URL(url)
      if (parsed.protocol !== "https:") throw new Error(`Sitemap URLs must use https: ${url}`)
      return escapeXml(parsed.href)
    })
    .filter((loc) => !listed.has(loc))
    .map((loc) => `  <url>\n    <loc>${loc}</loc>\n  </url>\n`)
  return xml.slice(0, end) + entries.join("") + xml.slice(end)
}

function main(argv) {
  const [file, ...urls] = argv
  if (!file || urls.length === 0) {
    throw new Error("Usage: pages-sitemap.mjs <sitemap.xml> <url> ...")
  }
  writeFileSync(file, addSitemapUrls(readFileSync(file, "utf8"), urls))
  console.log(`Added ${urls.join(", ")} to ${file}`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2))
}
