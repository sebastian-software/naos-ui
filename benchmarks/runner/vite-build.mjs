// Shared Vite build helper for benchmark apps.
//
// Every framework's `apps/<framework>/build.mjs` should build through this
// helper so that all variants are produced with identical settings:
// production mode, a relative base (the output can be served from any path)
// and, by default, NO minification so CPU profiles of the measured build stay
// readable. `target: "esnext"` keeps private fields, async functions etc. as
// authored; down-levelling would change what is being measured.

import { build as viteBuild } from "vite"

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
