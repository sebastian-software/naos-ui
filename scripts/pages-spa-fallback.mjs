// GitHub Pages has no per-directory SPA fallback: every unknown path gets the
// site-wide 404.html. This script adds a small redirect to that page so deep
// links into the history-API apps (e.g. /showcase/pulse or /demos/settings)
// load the app entry with the original path and query in `?__naos_path=`. The
// fragment stays a fragment, so it never reaches the server. Each app
// restores that location with history.replaceState before its router starts.
//
// Usage: node scripts/pages-spa-fallback.mjs <404.html> <mount>[=<entry>] ...
//   <mount>  path prefix handled by an app, e.g. /showcase/
//   <entry>  page to load for that prefix (defaults to <mount>)
// Mounts are matched in the given order, so list more specific prefixes first.

import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { pathToFileURL } from "node:url"

export const REDIRECT_PARAM = "__naos_path"

const MARKER = "data-naos-spa-fallback"

/**
 * @param {string} spec
 * @returns {{ prefix: string, entry: string }}
 */
export function parseMount(spec) {
  const [prefix, entry = prefix] = spec.split("=")
  if (!prefix.startsWith("/") || !prefix.endsWith("/")) {
    throw new Error(`Mount prefix must start and end with "/": ${spec}`)
  }
  if (!entry.startsWith("/") || entry.startsWith("//")) {
    throw new Error(`Mount entry must be a root-relative path: ${spec}`)
  }
  return { prefix, entry }
}

/**
 * @param {ReadonlyArray<{ prefix: string, entry: string }>} mounts
 * @returns {string}
 */
export function createFallbackScript(mounts) {
  const table = JSON.stringify(mounts.map(({ prefix, entry }) => [prefix, entry]))
  // Plain ES5 so it runs first and everywhere. The param check stops a loop if
  // the entry itself is missing.
  return `<script ${MARKER}>
(function () {
  var mounts = ${table};
  var l = window.location;
  if (new RegExp("[?&]${REDIRECT_PARAM}=").test(l.search)) return;
  for (var i = 0; i < mounts.length; i++) {
    var prefix = mounts[i][0];
    if (l.pathname.indexOf(prefix) === 0 && l.pathname !== prefix) {
      l.replace(mounts[i][1] + "?${REDIRECT_PARAM}=" + encodeURIComponent(l.pathname + l.search) + l.hash);
      return;
    }
  }
})();
</script>`
}

/**
 * @param {string} html
 * @param {ReadonlyArray<{ prefix: string, entry: string }>} mounts
 * @returns {string}
 */
export function injectFallback(html, mounts) {
  if (html.includes(MARKER)) {
    throw new Error("404.html already contains the SPA fallback script.")
  }
  const script = createFallbackScript(mounts)
  const head = /<head(\s[^>]*)?>/iu.exec(html)
  if (!head) {
    throw new Error("404.html has no <head> element to inject the SPA fallback into.")
  }
  const at = head.index + head[0].length
  return `${html.slice(0, at)}\n${script}${html.slice(at)}`
}

export const DEFAULT_404_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <title>Page not found</title>
  </head>
  <body>
    <h1>Page not found</h1>
  </body>
</html>
`

function main(argv) {
  const [file, ...specs] = argv
  if (!file || specs.length === 0) {
    throw new Error("Usage: pages-spa-fallback.mjs <404.html> <mount>[=<entry>] ...")
  }
  const html = existsSync(file) ? readFileSync(file, "utf8") : DEFAULT_404_HTML
  writeFileSync(file, injectFallback(html, specs.map(parseMount)))
  console.log(`Added SPA fallback for ${specs.join(", ")} to ${file}`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2))
}
