import { createHash } from "node:crypto"
import { readFile } from "node:fs/promises"
import { fileURLToPath } from "node:url"
import {
  type Connect,
  defineConfig,
  type HtmlTagDescriptor,
  type Plugin,
  transformWithOxc,
} from "vite"

import primitives from "../../packages/primitives/package.json" with { type: "json" }

const base = process.env.NAOS_PLAYGROUND_BASE ?? "/playground/"
const entries: Record<string, string> = {
  runtime: "runtime/dist/runtime.mjs",
  "runtime/internal": "runtime/dist/internal.mjs",
  motion: "motion/dist/index.mjs",
  virtual: "virtual/dist/index.mjs",
  data: "data/dist/index.mjs",
}
for (const [subpath, target] of Object.entries(primitives.exports)) {
  if (typeof target === "string") continue
  const name = subpath === "." ? "primitives" : "primitives" + subpath.slice(1)
  entries[name] = "primitives/" + target.import.slice(2)
}

// The playground page compiles code with wasm but never runs it: user code
// runs only in the sandboxed preview frame (preview.html).
const pagePolicy = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "frame-src 'self'",
  "worker-src 'none'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join("; ")

function scriptHash(text: string): string {
  return `'sha256-${createHash("sha256").update(text).digest("base64")}'`
}

// The preview frame has an opaque origin, so its module requests for the
// runtime are cross-origin and need CORS. GitHub Pages already answers with
// `Access-Control-Allow-Origin: *`; the Vite servers do the same for the
// public runtime modules only.
const allowModuleCors: Connect.NextHandleFunction = (req, res, next) => {
  if (req.url?.startsWith(base + "modules/")) {
    res.setHeader("Access-Control-Allow-Origin", "*")
  }
  next()
}

function previewFrame(): Plugin {
  const importMap = JSON.stringify({
    imports: Object.fromEntries(
      Object.keys(entries).map((name) => ["@naos-ui/" + name, base + "modules/" + name + ".js"]),
    ),
  })
  const source = (file: string) => fileURLToPath(new URL("./src/" + file, import.meta.url))

  return {
    name: "naos-preview-frame",
    configureServer(server) {
      server.middlewares.use(allowModuleCors)
    },
    configurePreviewServer(server) {
      server.middlewares.use(allowModuleCors)
    },
    async transformIndexHtml(_html, ctx): Promise<HtmlTagDescriptor[]> {
      if (!ctx.filename.endsWith("preview.html")) {
        // Vite's dev client needs inline scripts and a websocket; the policy
        // ships with the build.
        if (ctx.server) return []
        return [
          {
            tag: "meta",
            attrs: { "http-equiv": "Content-Security-Policy", content: pagePolicy },
            injectTo: "head-prepend",
          },
        ]
      }

      const styles = await readFile(source("preview-frame.css"), "utf8")
      const typed = await readFile(source("preview-frame.ts"), "utf8")
      const { code } = await transformWithOxc(typed, source("preview-frame.ts"), { lang: "ts" })
      const script = code.replace(/^export \{\};?\s*$/m, "").trim()

      // The frame runs the user's code by design. The policy keeps that code
      // to the runtime modules and its own blob module, and stops it from
      // submitting forms to or rebasing URLs on other sites.
      const framePolicy = [
        "default-src 'none'",
        `script-src 'self' blob: ${scriptHash(importMap)} ${scriptHash(script)}`,
        "style-src 'self' 'unsafe-inline'",
        "img-src * data: blob:",
        "font-src * data:",
        "media-src * data: blob:",
        "connect-src *",
        "object-src 'none'",
        "base-uri 'none'",
        "form-action 'none'",
      ].join("; ")

      return [
        {
          tag: "meta",
          attrs: { "http-equiv": "Content-Security-Policy", content: framePolicy },
          injectTo: "head",
        },
        { tag: "script", attrs: { type: "importmap" }, children: importMap, injectTo: "head" },
        { tag: "style", children: styles, injectTo: "head" },
        { tag: "script", children: script, injectTo: "body" },
      ]
    },
  }
}

export default defineConfig(({ mode }) => {
  if (mode === "preview-modules") {
    return {
      publicDir: false,
      build: {
        outDir: "public/modules",
        emptyOutDir: true,
        lib: {
          entry: Object.fromEntries(
            Object.entries(entries).map(([name, path]) => [
              name,
              fileURLToPath(new URL("../../packages/" + path, import.meta.url)),
            ]),
          ),
          formats: ["es"],
          fileName: (_format: string, name: string) => name + ".js",
        },
      },
    }
  }
  return {
    base,
    plugins: [previewFrame()],
    build: {
      rolldownOptions: {
        input: {
          main: fileURLToPath(new URL("./index.html", import.meta.url)),
          preview: fileURLToPath(new URL("./preview.html", import.meta.url)),
        },
      },
    },
  }
})
