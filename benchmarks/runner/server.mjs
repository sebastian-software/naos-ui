// Tiny static file server: one instance (and therefore one origin) per variant.

import { createReadStream } from "node:fs"
import { stat } from "node:fs/promises"
import { createServer } from "node:http"
import { extname, join, normalize, resolve, sep } from "node:path"

const contentTypes = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".wasm": "application/wasm",
}

/**
 * Serves `directory` on an ephemeral 127.0.0.1 port.
 * @returns {Promise<{ origin: string, close(): Promise<void> }>}
 */
export async function serveDirectory(directory) {
  const root = resolve(directory)

  const server = createServer(async (request, response) => {
    try {
      const url = new URL(request.url ?? "/", "http://127.0.0.1")
      let filePath = normalize(join(root, decodeURIComponent(url.pathname)))
      if (filePath !== root && !filePath.startsWith(root + sep)) {
        response.writeHead(403).end("Forbidden")
        return
      }
      let info = await stat(filePath).catch(() => null)
      if (info?.isDirectory()) {
        filePath = join(filePath, "index.html")
        info = await stat(filePath).catch(() => null)
      }
      if (!info?.isFile()) {
        response.writeHead(404).end("Not found")
        return
      }
      response.writeHead(200, {
        "Cache-Control": "no-store",
        // Cross-origin isolation unlocks 5 µs performance.now() resolution
        // (100 µs otherwise), which matters for sub-millisecond operations.
        "Cross-Origin-Embedder-Policy": "require-corp",
        "Cross-Origin-Opener-Policy": "same-origin",
        "Content-Length": info.size,
        "Content-Type": contentTypes[extname(filePath)] ?? "application/octet-stream",
      })
      createReadStream(filePath).pipe(response)
    } catch (error) {
      response.writeHead(500).end(String(error))
    }
  })

  await new Promise((resolveListen, rejectListen) => {
    server.once("error", rejectListen)
    server.listen(0, "127.0.0.1", resolveListen)
  })
  const { port } = server.address()

  return {
    close: () =>
      new Promise((resolveClose) => {
        server.closeAllConnections?.()
        server.close(() => resolveClose())
      }),
    origin: `http://127.0.0.1:${port}`,
  }
}
