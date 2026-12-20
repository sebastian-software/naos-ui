// Static server that mimics GitHub Pages for browser tests: it serves built
// apps under their Pages mount paths, maps directories to index.html and /foo
// to foo.html, and answers every unknown path with status 404 and the site 404.html, including
// the SPA fallback from pages-spa-fallback.mjs. Unlike `vite preview`, it has
// no SPA fallback of its own, so deep links only work if the Pages fix does.
//
// Usage: node scripts/serve-pages-preview.mjs --port <n> \
//   --dir <mount>=<directory> ... --spa <mount>[=<entry>] ...
//   [--not-found <404.html>]  serve this file as is instead of a generated page

import { createReadStream, readFileSync, statSync } from "node:fs"
import { createServer } from "node:http"
import { extname, join, resolve, sep } from "node:path"

import { DEFAULT_404_HTML, injectFallback, parseMount } from "./pages-spa-fallback.mjs"

const MIME_TYPES = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".wasm": "application/wasm",
  ".woff2": "font/woff2",
}

function parseArgs(argv) {
  const dirs = []
  const spas = []
  let port = 4189
  let notFoundFile = null
  for (let i = 0; i < argv.length; i += 2) {
    const flag = argv[i]
    const value = argv[i + 1]
    if (value === undefined) throw new Error(`Missing value for ${flag}`)
    if (flag === "--port") port = Number(value)
    else if (flag === "--dir") {
      const [mount, dir] = value.split("=")
      if (!mount?.startsWith("/") || !mount.endsWith("/") || !dir) {
        throw new Error(`Expected --dir /mount/=directory, got ${value}`)
      }
      dirs.push({ mount, root: resolve(dir) })
    } else if (flag === "--spa") spas.push(parseMount(value))
    else if (flag === "--not-found") notFoundFile = value
    else throw new Error(`Unknown flag ${flag}`)
  }
  // Longest mount wins.
  dirs.sort((a, b) => b.mount.length - a.mount.length)
  return { dirs, notFoundFile, port, spas }
}

/** Returns the file to serve, "redirect" for a directory without its trailing slash, or null. */
function resolveFile(dirs, pathname) {
  for (const { mount, root } of dirs) {
    if (pathname === mount.slice(0, -1)) return "redirect"
    if (!pathname.startsWith(mount)) continue
    const target = resolve(join(root, pathname.slice(mount.length)))
    if (target !== root && !target.startsWith(root + sep)) return null
    try {
      const stats = statSync(target)
      if (stats.isFile()) return target
      if (stats.isDirectory()) {
        if (!pathname.endsWith("/")) return "redirect"
        if (statSync(join(target, "index.html")).isFile()) return join(target, "index.html")
      }
    } catch {
      // Missing file.
    }
    // Pages also serves foo.html at /foo.
    if (!pathname.endsWith("/")) {
      try {
        if (statSync(`${target}.html`).isFile()) return `${target}.html`
      } catch {
        // No such page either.
      }
    }
    return null
  }
  return null
}

const { dirs, notFoundFile, port, spas } = parseArgs(process.argv.slice(2))
const notFoundHtml = notFoundFile
  ? readFileSync(notFoundFile, "utf8")
  : injectFallback(DEFAULT_404_HTML, spas)

createServer((request, response) => {
  const rawPathname = new URL(request.url ?? "/", "http://localhost").pathname
  let pathname
  try {
    pathname = decodeURIComponent(rawPathname)
  } catch {
    response.writeHead(400).end()
    return
  }

  const file = resolveFile(dirs, pathname)
  if (file === "redirect") {
    // Pages redirects a directory without its trailing slash.
    response.writeHead(301, { location: `${rawPathname}/` }).end()
    return
  }

  if (!file) {
    response.writeHead(404, { "content-type": MIME_TYPES[".html"] }).end(notFoundHtml)
    return
  }

  response.writeHead(200, {
    "content-type": MIME_TYPES[extname(file)] ?? "application/octet-stream",
  })
  createReadStream(file).pipe(response)
}).listen(port, "127.0.0.1", () => {
  console.log(`Pages preview on http://127.0.0.1:${port}/`)
})
