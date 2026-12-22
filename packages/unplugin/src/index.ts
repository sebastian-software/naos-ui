import { readFile, writeFile } from "node:fs/promises"
import { basename, dirname, isAbsolute, resolve } from "node:path"

import {
  createNaosPackageContextCache,
  formatNaosCodeFrame,
  isNaosCompilerError,
  renderNaosElementDeclaration,
  transformComponentAsync,
  type CompileMode,
  type DomBackend,
  type NaosDiagnostic,
} from "@naos-ui/compiler"
import {
  createUnplugin,
  type UnpluginBuildContext,
  type UnpluginFactory,
  type UnpluginInstance,
} from "unplugin"

import { minifyInlineCss, type CssTransformFn } from "./minify-css.js"

/** Options for the bundler-agnostic Naos plugin. */
export type NaosUnpluginOptions = {
  /** DOM backend forwarded to each component transform. Defaults to `imperative`. */
  readonly domBackend?: DomBackend
  /** Files transformed as Naos components. Defaults to `\.wc\.tsx$`. */
  readonly include?: RegExp
  /** Files never transformed. Defaults to `node_modules`. */
  readonly exclude?: RegExp
  /**
   * Compilation mode forwarded to the compiler: `"development"`,
   * `"production"`, or `"auto"`.
   *
   * Defaults to the bundler's own mode: webpack/Rspack `mode` (production
   * when unset), esbuild's `process.env.NODE_ENV` define or minification
   * (as esbuild itself decides it), `"auto"` under Vite (so Vite's
   * `import.meta.env.DEV` replacement folds dev branches), and otherwise
   * `"production"` when `process.env.NODE_ENV === "production"`.
   */
  readonly mode?: CompileMode
  /**
   * Shorthand for `mode: "development"` (`true`) or `mode: "production"`
   * (`false`). Ignored when `mode` is set explicitly.
   */
  readonly dev?: boolean
  /**
   * Whether to minify `?inline` CSS imports loaded by this plugin. Defaults to
   * `true` in production mode and `false` otherwise.
   */
  readonly minifyCss?: boolean
  /**
   * Write a `<component>.wc.tsx.d.ts` declaration next to each component:
   * the element class with typed properties and events, and its
   * `HTMLElementTagNameMap` entry. Defaults to `false`.
   */
  readonly dts?: boolean
  /** Whether to generate source maps for compiled components. Defaults to `true`. */
  readonly sourcemap?: boolean
}

const INLINE_CSS_QUERY = ".css?inline"
const PLUGIN_NAME = "naos:unplugin"

/** The CSS file as a JS module exporting its text; `null` if there is no such file. */
async function readInlineCssModule(
  path: string,
  options: { minify: boolean; transformCss?: CssTransformFn },
): Promise<string | null> {
  try {
    const rawCss = await readFile(path, "utf8")
    const css = options.minify ? await minifyInlineCss(rawCss, options.transformCss) : rawCss
    return `export default ${JSON.stringify(css)};\n`
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return null
    }
    throw error
  }
}

/** The unplugin factory behind {@link naosPlugin}, for composing custom unplugin instances. */
export const naosUnpluginFactory: UnpluginFactory<NaosUnpluginOptions | undefined> = (
  options = {},
  meta,
) => {
  const include = options.include ?? /\.wc\.tsx$/
  const exclude = options.exclude ?? /node_modules/
  // Vite understands `?inline` CSS imports natively; every other bundler gets
  // them resolved and loaded by this plugin.
  const handleInlineCss = meta.framework !== "vite"
  const packageContextCache = createNaosPackageContextCache()

  function resolveModeFromDev(dev: boolean | undefined): CompileMode {
    if (dev !== undefined) {
      return dev ? "development" : "production"
    }
    // Vite defines `import.meta.env.DEV`, which `"auto"` folds directly.
    if (meta.framework === "vite") {
      return "auto"
    }
    return process.env.NODE_ENV === "production" ? "production" : "development"
  }

  // Read per transform/load from the build that runs it, so one plugin
  // instance can serve several builds with different modes.
  function resolveMode(context: UnpluginBuildContext): CompileMode {
    if (options.mode !== undefined) {
      return options.mode
    }
    if (options.dev !== undefined) {
      return options.dev ? "development" : "production"
    }
    return resolveModeFromDev(nativeBuildDev(context))
  }

  function resolveEsbuildMode(esbuildOptions: EsbuildDevOptions): CompileMode {
    if (options.mode !== undefined) {
      return options.mode
    }
    if (options.dev !== undefined) {
      return options.dev ? "development" : "production"
    }
    return resolveModeFromDev(esbuildDev(esbuildOptions))
  }

  function shouldMinifyCss(mode: CompileMode): boolean {
    if (options.minifyCss !== undefined) {
      return options.minifyCss
    }
    return mode === "production"
  }

  return {
    name: PLUGIN_NAME,
    enforce: "pre",
    buildStart() {
      packageContextCache.clear()
    },
    watchChange(id) {
      if (basename(stripQuery(id)) === "package.json") {
        packageContextCache.clear()
      }
    },
    async resolveId(id, importer) {
      if (!handleInlineCss || !id.endsWith(INLINE_CSS_QUERY)) {
        return null
      }
      if (isAbsolute(id) || !importer) {
        return id
      }
      if (id.startsWith("./") || id.startsWith("../")) {
        return resolve(dirname(stripQuery(importer)), id)
      }
      // Package specifiers and aliases go through the bundler's own resolver.
      const resolved = await resolveWithBundler(this, stripQuery(id), stripQuery(importer))
      return resolved === null ? null : `${resolved}${id.slice(stripQuery(id).length)}`
    },
    esbuild: {
      // unplugin's load hook runs for every esbuild namespace and doesn't see
      // which one, so esbuild gets namespaced loaders instead: the ids this
      // plugin resolved, and files esbuild resolved with an `?inline` suffix.
      // Paths in any other plugin's namespace stay with that plugin.
      setup(build) {
        const cssOptions = () => ({
          minify: shouldMinifyCss(resolveEsbuildMode(build.initialOptions)),
          transformCss: build.esbuild?.transform as CssTransformFn | undefined,
        })
        build.onLoad({ filter: /\.css\?inline$/, namespace: PLUGIN_NAME }, async (args) => {
          const contents = await readInlineCssModule(stripQuery(args.path), cssOptions())
          return contents === null ? undefined : { contents, loader: "js" }
        })
        // Other resolvers may keep `?inline` in the path or split it into the
        // suffix; both count.
        build.onLoad({ filter: /\.css(\?inline)?$/, namespace: "file" }, async (args) => {
          if (!args.path.endsWith(INLINE_CSS_QUERY) && args.suffix !== "?inline") return undefined
          const contents = await readInlineCssModule(stripQuery(args.path), cssOptions())
          return contents === null ? undefined : { contents, loader: "js" }
        })
      },
    },
    async load(id) {
      // Only real files: virtual ids (Rollup's `\0` prefix) belong to the
      // plugin that made them. esbuild loads through the hooks above.
      if (
        !handleInlineCss ||
        meta.framework === "esbuild" ||
        !id.endsWith(INLINE_CSS_QUERY) ||
        !isAbsolute(id)
      ) {
        return null
      }
      const code = await readInlineCssModule(stripQuery(id), {
        minify: shouldMinifyCss(resolveMode(this)),
      })
      return code === null ? null : { code, map: null }
    },
    // Filtering here rather than in transform() matters for esbuild, where a
    // transform-only plugin otherwise claims the load and keeps later loaders
    // (for example a ?raw loader) from running.
    transformInclude(id) {
      const filename = stripQuery(id)
      return include.test(filename) && !exclude.test(filename) && !hasAssetQuery(id)
    },
    async transform(code, id) {
      const filename = stripQuery(id)

      try {
        const packageContext = packageContextCache.resolve(filename)
        const result = await transformComponentAsync({
          domBackend: options.domBackend,
          filename,
          mode: resolveMode(this),
          packageContext,
          source: code,
          sourcemap: options.sourcemap ?? true,
        })
        if (!result.hasChanged) {
          return null
        }
        if (options.dts) {
          await writeIfChanged(
            `${filename}.d.ts`,
            `${DECLARATION_HEADER}${renderNaosElementDeclaration(result)}`,
          )
        }
        return { code: result.code, map: result.map ?? null }
      } catch (error) {
        if (isNaosCompilerError(error)) {
          const loc = error.diagnostics[0]?.loc
          const frame = loc ? `\n${formatNaosCodeFrame(code, loc)}` : ""
          throw new Error(`${formatDiagnostics(error.diagnostics, filename)}${frame}`, {
            cause: error,
          })
        }
        throw error
      }
    },
  }
}

function nativeBuildDev(context: UnpluginBuildContext): boolean | undefined {
  const native = context.getNativeBuildContext?.()
  if (native?.framework === "esbuild") {
    return esbuildDev(native.build.initialOptions)
  }
  if (native?.framework === "webpack" || native?.framework === "rspack") {
    return modeDev(native.compiler.options.mode)
  }
  return undefined
}

/** webpack and Rspack build for production when `mode` is not set. */
function modeDev(mode: string | undefined): boolean | undefined {
  if (mode === undefined || mode === "production") {
    return false
  }
  // `none` leaves NODE_ENV alone, so the environment decides.
  return mode === "development" ? true : undefined
}

type EsbuildDevOptions = {
  define?: Record<string, string>
  minify?: boolean
  minifyIdentifiers?: boolean
  minifySyntax?: boolean
  minifyWhitespace?: boolean
  platform?: string
}

/**
 * Mirrors esbuild: an explicit `process.env.NODE_ENV` define wins. Otherwise
 * esbuild defines it for the browser platform as `production` when all
 * minification is on and `development` when it is not.
 */
function esbuildDev(options: EsbuildDevOptions): boolean | undefined {
  const nodeEnv = options.define?.["process.env.NODE_ENV"]
  if (nodeEnv !== undefined) {
    const literal = /^\s*(["'`])(.*)\1\s*$/.exec(nodeEnv)
    return literal ? literal[2] !== "production" : undefined
  }
  // esbuild only defines NODE_ENV for the browser platform.
  if (options.platform === "node" || options.platform === "neutral") {
    return undefined
  }
  const minified =
    options.minify ||
    (options.minifyIdentifiers && options.minifySyntax && options.minifyWhitespace)
  return !minified
}

type RollupResolveContext = {
  resolve(
    source: string,
    importer: string,
    options: { skipSelf: boolean },
  ): Promise<{ id: string; external?: unknown } | null>
}

async function resolveWithBundler(
  context: UnpluginBuildContext,
  specifier: string,
  importer: string,
): Promise<string | null> {
  const native = context.getNativeBuildContext?.()
  if (native?.framework === "esbuild") {
    const result = await native.build.resolve(specifier, {
      importer,
      kind: "import-statement",
      // The importing component is a file; resolvers often filter on it.
      namespace: "file",
      resolveDir: dirname(importer),
    })
    // A plugin namespace means the CSS isn't a file this plugin can read.
    if (result.errors.length > 0 || result.external || result.namespace !== "file") {
      return null
    }
    return result.path
  }
  // Rollup and Rolldown call hooks with their own plugin context.
  const rollupContext = context as Partial<RollupResolveContext>
  if (typeof rollupContext.resolve === "function") {
    const result = await rollupContext.resolve(specifier, importer, { skipSelf: true })
    return result && !result.external ? stripQuery(result.id) : null
  }
  // webpack and Rspack resolve the original request, query included.
  return null
}

const DECLARATION_HEADER =
  "// Generated by @naos-ui/unplugin from the component next to this file. Do not edit.\n"

async function writeIfChanged(path: string, content: string): Promise<void> {
  const current = await readFile(path, "utf8").catch(() => null)
  if (current !== content) {
    await writeFile(path, content)
  }
}

function stripQuery(id: string): string {
  const queryIndex = id.indexOf("?")
  return queryIndex === -1 ? id : id.slice(0, queryIndex)
}

/**
 * Bundler queries that load a module as something other than its JavaScript,
 * such as `?raw` text or a `?url` asset. Such modules are not component
 * source, even when the file itself is a component.
 */
const ASSET_QUERY_FLAGS = new Set(["inline", "raw", "sharedworker", "url", "worker"])

/** Matches bare flags only (`?raw`, `&url`), as Vite does; `?url=x` is not one. */
function hasAssetQuery(id: string): boolean {
  const queryIndex = id.indexOf("?")
  if (queryIndex === -1) {
    return false
  }
  return id
    .slice(queryIndex + 1)
    .split("&")
    .some((part) => ASSET_QUERY_FLAGS.has(part))
}

function formatDiagnostics(diagnostics: readonly NaosDiagnostic[], filename: string): string {
  if (diagnostics.length === 0) {
    return `Naos failed to compile ${filename}.`
  }
  return diagnostics
    .map((diagnostic) => {
      const location = diagnostic.loc
        ? `${filename}:${diagnostic.loc.startLine}:${diagnostic.loc.startColumn}`
        : filename
      const hint = diagnostic.hint ? ` (${diagnostic.hint})` : ""
      const docs = diagnostic.docsUrl ? ` See ${diagnostic.docsUrl}` : ""
      return `[${diagnostic.code}] ${location}: ${diagnostic.message}${hint}${docs}`
    })
    .join("\n")
}

/**
 * Bundler-agnostic Naos component transform. Use the per-bundler accessors:
 * `naosPlugin.vite()`, `naosPlugin.rollup()`, `naosPlugin.esbuild()`,
 * `naosPlugin.webpack()`, and `naosPlugin.rspack()`.
 *
 * The full-featured Vite integration (Declarative Shadow DOM prerendering,
 * manifest emission, HMR wiring) remains `@naos-ui/vite`; this package covers
 * the compile step plus `?inline` CSS loading for bundlers without native
 * support. For custom toolchains, `transformComponent()` from
 * `@naos-ui/compiler` is the stable escape hatch this plugin itself is built
 * on.
 */
export const naosPlugin: UnpluginInstance<NaosUnpluginOptions | undefined> =
  createUnplugin(naosUnpluginFactory)

export default naosPlugin
