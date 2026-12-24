// Shared Vite build helper for benchmark apps.
//
// Every framework's `apps/<framework>/build.mjs` should build through this
// helper so that all variants are produced with identical settings:
// production mode, a relative base (the output can be served from any path)
// and, by default, NO minification so CPU profiles of the measured build stay
// readable. `target: "esnext"` keeps private fields, async functions etc. as
// authored; down-levelling would change what is being measured.

import { rm } from "node:fs/promises"
import { basename, dirname, join } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

import { build as viteBuild } from "vite"

const benchmarksDir = dirname(dirname(fileURLToPath(import.meta.url)))

/**
 * @param {object} options
 * @param {string} options.root Directory containing the app's index.html.
 * @param {string} options.outDir Absolute output directory.
 * @param {boolean} [options.minify]
 * @param {import("vite").PluginOption[]} [options.plugins]
 * @param {Record<string, unknown>} [options.define]
 */
export async function buildStaticApp({ root, outDir, minify = false, plugins = [], define }) {
  await viteBuild({
    base: "./",
    build: {
      assetsInlineLimit: 0,
      cssMinify: minify,
      emptyOutDir: true,
      minify,
      modulePreload: false,
      outDir,
      reportCompressedSize: false,
      sourcemap: false,
      target: "esnext",
    },
    configFile: false,
    define,
    logLevel: "warn",
    mode: "production",
    plugins,
    root,
  })
}

/**
 * Renders an app on the server at build time. `entry` exports `render()`,
 * which returns the HTML of the app, or an object with more placeholders to
 * fill in (see `prerendered`).
 *
 * @param {object} options
 * @param {string} options.root Directory containing the app.
 * @param {string} options.entry Server entry, relative to `root`.
 * @param {import("vite").PluginOption[]} [options.plugins]
 * @param {Record<string, unknown>} [options.define]
 * @returns {Promise<Record<string, string>>}
 */
export async function renderOnServer({ root, entry, plugins = [], define }) {
  // Inside node_modules, so that the external imports of the bundle resolve.
  const name = `${basename(dirname(root))}-${basename(root)}`
  const outDir = join(benchmarksDir, "node_modules", ".cache", "server", name)
  await viteBuild({
    build: {
      emptyOutDir: true,
      minify: false,
      outDir,
      rollupOptions: { output: { entryFileNames: "server.mjs" } },
      ssr: entry,
      target: "esnext",
    },
    configFile: false,
    define,
    logLevel: "warn",
    mode: "production",
    plugins,
    root,
  })
  // The time makes every build a module of its own.
  const { render } = await import(`${pathToFileURL(join(outDir, "server.mjs")).href}?${Date.now()}`)
  const result = await render()
  await rm(outDir, { force: true, recursive: true })
  return typeof result === "string" ? { app: result } : result
}

/**
 * Puts server-rendered HTML into index.html: `{ app }` replaces `<!--app-->`.
 *
 * @param {Record<string, string>} parts
 * @returns {import("vite").Plugin}
 */
export function prerendered(parts) {
  return {
    name: "bench-prerendered",
    transformIndexHtml: (html) =>
      html.replace(/<!--(app|head)-->/g, (_, name) => parts[name] ?? ""),
  }
}
