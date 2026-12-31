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
  type RolldownPlugin,
  type UnpluginBuildContext,
  type UnpluginFactory,
  type UnpluginInstance,
  type UnpluginOptions,
} from "unplugin"

import { componentSourcePath, renderModuleDeclaration } from "./declarations.js"
import { minifyCss } from "./minify-css.js"
import { addTsdownPlugin, type TsdownConfig } from "./tsdown.js"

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
   * Defaults to `"auto"` under Vite and tsdown, so the app that uses the
   * component decides through `import.meta.env.DEV`. Under Rolldown and
   * Rollup it's `"production"` when `process.env.NODE_ENV === "production"`
   * and `"development"` otherwise.
   */
  readonly mode?: CompileMode
  /**
   * Shorthand for `mode: "development"` (`true`) or `mode: "production"`
   * (`false`). Ignored when `mode` is set explicitly.
   */
  readonly dev?: boolean
  /**
   * Whether to minify `?inline` CSS imports loaded by this plugin. Defaults to
   * `true`, except in development mode.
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
const DECLARATION_PLUGIN_NAME = "naos:declarations"

/** The file's text; `null` if there is no such file. */
async function readIfExists(path: string): Promise<string | null> {
  try {
    return await readFile(path, "utf8")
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
  let isTsdown = false

  const isComponent = (filename: string) => include.test(filename) && !exclude.test(filename)

  // Read per transform/load, so one plugin instance can serve several builds.
  function resolveMode(): CompileMode {
    if (options.mode !== undefined) {
      return options.mode
    }
    if (options.dev !== undefined) {
      return options.dev ? "development" : "production"
    }
    // Vite defines `import.meta.env.DEV`, which `"auto"` folds directly. tsdown
    // builds libraries, where that's up to the app that uses the component.
    if (meta.framework === "vite" || isTsdown) {
      return "auto"
    }
    return process.env.NODE_ENV === "production" ? "production" : "development"
  }

  async function compile(source: string, filename: string, sourcemap: boolean) {
    try {
      return await transformComponentAsync({
        domBackend: options.domBackend,
        filename,
        mode: resolveMode(),
        packageContext: packageContextCache.resolve(filename),
        source,
        sourcemap,
      })
    } catch (error) {
      if (isNaosCompilerError(error)) {
        const loc = error.diagnostics[0]?.loc
        const frame = loc ? `\n${formatNaosCodeFrame(source, loc)}` : ""
        throw new Error(`${formatDiagnostics(error.diagnostics, filename)}${frame}`, {
          cause: error,
        })
      }
      throw error
    }
  }

  // tsdown and rolldown-plugin-dts generate declarations from the component's
  // source, where it's still a function. Runs before they bundle the result.
  const declarationPlugin = {
    name: DECLARATION_PLUGIN_NAME,
    transform: {
      order: "pre",
      filter: { id: /\.d\.ts$/ },
      async handler(code, id) {
        const filename = componentSourcePath(id)
        if (filename === null || !isComponent(filename)) {
          return null
        }
        const source = await readIfExists(filename)
        if (source === null) {
          return null
        }
        const component = await compile(source, filename, false)
        const program = this.parse(code, { lang: "dts" })
        const declaration = renderModuleDeclaration(code, program, component)
        // The class has no counterpart in the source to map to.
        return declaration === null ? null : { code: declaration, map: { mappings: "" } }
      },
    },
  } satisfies RolldownPlugin

  const componentPlugin: UnpluginOptions = {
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
    async load(id) {
      // Only real files: virtual ids (the `\0` prefix) belong to the plugin that
      // made them.
      if (!handleInlineCss || !id.endsWith(INLINE_CSS_QUERY) || !isAbsolute(id)) {
        return null
      }
      const path = stripQuery(id)
      // The query keeps bundlers from watching the file on their own.
      this.addWatchFile(path)
      const css = await readIfExists(path)
      if (css === null) {
        return null
      }
      const shouldMinify = options.minifyCss ?? resolveMode() !== "development"
      const text = shouldMinify ? minifyCss(css) : css
      return { code: `export default ${JSON.stringify(text)};\n`, map: null }
    },
    transformInclude(id) {
      return isComponent(stripQuery(id)) && !hasAssetQuery(id)
    },
    async transform(code, id) {
      // rolldown-plugin-dts replaces the source with this stub when a build
      // emits declarations only. There is no component left to compile.
      if (code === "export {}") {
        return null
      }
      const filename = stripQuery(id)
      const result = await compile(code, filename, options.sourcemap ?? true)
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
    },
  }

  if (meta.framework !== "rolldown") {
    return componentPlugin
  }
  const tsdownHooks = {
    tsdownConfig(config: TsdownConfig) {
      isTsdown = true
      addTsdownPlugin(config, declarationPlugin)
    },
  }
  componentPlugin.rolldown = tsdownHooks as Partial<RolldownPlugin>
  return [componentPlugin, { name: DECLARATION_PLUGIN_NAME, rolldown: declarationPlugin }]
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
  // Rollup and Rolldown call hooks with their own plugin context.
  const rollupContext = context as Partial<RollupResolveContext>
  if (typeof rollupContext.resolve !== "function") {
    return null
  }
  const result = await rollupContext.resolve(specifier, importer, { skipSelf: true })
  return result && !result.external ? stripQuery(result.id) : null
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

const instance = createUnplugin(naosUnpluginFactory)

/**
 * Naos component transform for `naosPlugin.vite()`, `naosPlugin.rolldown()`
 * (also for tsdown), and `naosPlugin.rollup()`.
 *
 * The full-featured Vite integration (Declarative Shadow DOM prerendering,
 * manifest emission, HMR wiring) remains `@naos-ui/vite`; this package covers
 * the compile step, `?inline` CSS loading for bundlers without native support,
 * and element types in the declarations tsdown bundles. For custom toolchains,
 * `transformComponent()` from `@naos-ui/compiler` is the stable escape hatch
 * this plugin itself is built on.
 */
export const naosPlugin: Pick<
  UnpluginInstance<NaosUnpluginOptions | undefined>,
  "rolldown" | "rollup" | "vite"
> = {
  rolldown: instance.rolldown,
  rollup: instance.rollup,
  vite: instance.vite,
}

export default naosPlugin
