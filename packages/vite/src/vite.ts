import { readFile, writeFile } from "node:fs/promises"
import { basename } from "node:path"

import {
  createNaosManifest,
  createNaosPackageContextCache,
  formatNaosCodeFrame,
  isNaosCompilerError,
  renderDeclarativeShadowDom,
  renderNaosElementDeclaration,
  serializeNaosManifest,
  transformComponentAsync,
  type CompileMode,
  type NaosDiagnostic,
  type NaosManifest,
  type NaosManifestComponent,
  type NaosManifestComponentInput,
  type DomBackend,
  type RenderDeclarativeShadowDomRequest,
  type RenderDeclarativeShadowDomResult,
} from "@naos-ui/compiler"
import { createFilter, type FilterPattern, type ModuleNode, type Plugin } from "vite"

/** Options for the {@link naos} Vite plugin. */
export type NaosVitePluginOptions = {
  /** DOM backend forwarded to each component transform. Defaults to `imperative`. */
  domBackend?: DomBackend
  /**
   * Compilation mode forwarded to each component transform. Defaults to
   * `"development"` during `vite serve`, `"auto"` for library builds
   * (`build.lib`), and `"production"` for application builds.
   */
  mode?: CompileMode
  /** Modules to transform. Defaults to `/\.wc\.tsx$/`. */
  include?: FilterPattern
  /** Modules to skip. Defaults to `/node_modules/`. */
  exclude?: FilterPattern
  /**
   * Record shadow-DOM components as supporting Declarative Shadow DOM in the
   * build manifest. Defaults to `true`; `false` records `false` for all
   * components, and `{ include, exclude }` narrows which components are marked.
   */
  prerender?: boolean | NaosDeclarativeShadowDomPrerenderOptions
  /** Build manifest file name. Defaults to `"naos-manifest.json"`; `false` skips it. */
  manifestFile?: string | false
  /**
   * Write a `<component>.wc.tsx.d.ts` declaration next to each component:
   * the element class with typed properties and events, and its
   * `HTMLElementTagNameMap` entry. Defaults to `false`.
   */
  dts?: boolean
}

/** Narrow the DSD prerender check. Both filters default to the plugin's `include` and `exclude`. */
export type NaosDeclarativeShadowDomPrerenderOptions = {
  include?: FilterPattern
  exclude?: FilterPattern
}

/** One component entry of the build manifest. */
export type NaosDeclarativeShadowDomManifestEntry = NaosManifestComponent
/** The build manifest written to `manifestFile`. */
export type NaosDeclarativeShadowDomManifest = NaosManifest

/**
 * Vite plugin that compiles `.wc.tsx` components and emits a
 * `naos-manifest.json` build artifact. It does not write HTML; use
 * {@link renderNaosDeclarativeShadowDom} for that.
 *
 * @example
 * ```ts
 * // vite.config.ts
 * import { naos } from "@naos-ui/vite"
 *
 * export default defineConfig({ plugins: [naos()] })
 * ```
 */
export function naos(options: NaosVitePluginOptions = {}): Plugin {
  const filter = createFilter(options.include ?? /\.wc\.tsx$/, options.exclude ?? /node_modules/)
  const prerenderOptions = normalizePrerenderOptions(options.prerender)
  const manifestFile =
    options.manifestFile === undefined ? "naos-manifest.json" : options.manifestFile
  const prerenderFilter = prerenderOptions
    ? createFilter(
        prerenderOptions.include ?? options.include ?? /\.wc\.tsx$/,
        prerenderOptions.exclude ?? options.exclude ?? /node_modules/,
      )
    : null
  const manifest = new Map<string, NaosManifestComponentInput>()
  const packageContextCache = createNaosPackageContextCache()
  let sourcemap = true
  let resolvedMode: CompileMode = options.mode ?? "auto"

  return {
    name: "naos:transform",
    enforce: "pre",
    configResolved(config) {
      const isServe = config.command === "serve"
      sourcemap = isServe ? true : Boolean(config.build.sourcemap)
      resolvedMode =
        options.mode ?? (isServe ? "development" : config.build.lib ? "auto" : "production")
    },
    buildStart() {
      packageContextCache.clear()
    },
    watchChange(id) {
      if (basename(stripQuery(id)) === "package.json") {
        packageContextCache.clear()
      }
    },
    async transform(code, id) {
      const filename = stripQuery(id)
      if (!filter(filename) || hasAssetQuery(id)) {
        return null
      }

      try {
        const packageContext = packageContextCache.resolve(filename)
        const result = await transformComponentAsync({
          domBackend: options.domBackend,
          filename,
          mode: resolvedMode,
          packageContext,
          source: code,
          sourcemap,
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

        // The compiler's DSD renderer sets `usesDeclarativeShadowDom` from
        // `result.shadow`, so derive the manifest flag from transform metadata
        // instead of running a discarded full DSD render per component (#434).
        manifest.set(filename, {
          className: result.className,
          exportName: result.exportName,
          filename,
          package: result.package,
          shadow: result.shadow,
          tagName: result.tagName,
          usesDeclarativeShadowDom: Boolean(prerenderFilter?.(filename) && result.shadow),
        })

        return {
          code: result.code,
          map: result.map ?? null,
        }
      } catch (error) {
        if (isNaosCompilerError(error)) {
          const loc = error.diagnostics[0]?.loc
          this.error({
            id: filename,
            message: formatNaosDiagnostics(error.diagnostics, filename),
            ...(loc
              ? {
                  frame: formatNaosCodeFrame(code, loc),
                  loc: {
                    column: loc.startColumn - 1,
                    file: filename,
                    line: loc.startLine,
                  },
                }
              : {}),
          })
        }
        const message = error instanceof Error ? error.message : String(error)
        this.error(`Naos transform failed in ${filename}: ${message}`)
      }
    },
    handleHotUpdate(context) {
      const changedFile = stripQuery(context.file)
      if (basename(changedFile) === "package.json") {
        packageContextCache.clear()
      }
      // Custom element tags cannot be re-registered, so a component module
      // only picks up an edit, to itself or to a dependency such as its
      // `?inline` CSS or a helper, through a full page reload.
      if (!filter(changedFile) && !updateReachesComponent(context.modules, filter)) {
        return
      }

      context.server.hot.send({ type: "full-reload" })
      return []
    },
    generateBundle() {
      if (!manifestFile || manifest.size === 0) {
        return
      }

      const manifestJson = createNaosManifest([...manifest.values()])

      this.emitFile({
        fileName: manifestFile,
        source: serializeNaosManifest(manifestJson),
        type: "asset",
      })
    },
  }
}

/** Format compiler diagnostics as `file:line:column severity CODE: message` lines, with hints. */
export function formatNaosDiagnostics(
  diagnostics: readonly NaosDiagnostic[],
  fallbackFilename: string,
): string {
  return diagnostics
    .map((diagnostic) => {
      const filename = diagnostic.filename || fallbackFilename
      const location = diagnostic.loc
        ? `:${diagnostic.loc.startLine}:${diagnostic.loc.startColumn}`
        : diagnostic.span
          ? `:${diagnostic.span.start}-${diagnostic.span.end}`
          : ""
      const hint = diagnostic.hint ? `\nhint: ${diagnostic.hint}` : ""
      const docs = diagnostic.docsUrl ? `\ndocs: ${diagnostic.docsUrl}` : ""
      return `${filename}${location} ${diagnostic.severity} ${diagnostic.code}: ${diagnostic.message}${hint}${docs}`
    })
    .join("\n")
}

/** Render a component's host HTML with a Declarative Shadow DOM template. Same as the compiler's `renderDeclarativeShadowDom()`. */
export function renderNaosDeclarativeShadowDom(
  request: RenderDeclarativeShadowDomRequest,
): RenderDeclarativeShadowDomResult {
  return renderDeclarativeShadowDom(request)
}

/**
 * Follows Vite's HMR propagation (`propagateUpdate`) from the changed modules
 * up through their importers and reports whether it would re-execute a
 * component module. Propagation stops at modules Vite hasn't analyzed yet,
 * at modules that accept their own updates, at importers that accept the
 * changed dependency, and where `acceptExports()` covers every binding the
 * importer uses.
 */
function updateReachesComponent(
  modules: readonly ModuleNode[],
  isComponent: (id: string) => boolean,
): boolean {
  const seen = new Set<ModuleNode>()
  const pending = [...modules]
  while (pending.length > 0) {
    const module = pending.pop()
    if (!module || seen.has(module)) {
      continue
    }
    seen.add(module)
    const id = module.id ?? module.file
    if (id && isComponent(stripQuery(id)) && !hasAssetQuery(id)) {
      return true
    }
    if (module.isSelfAccepting || (module.id && module.isSelfAccepting === undefined)) {
      continue
    }
    for (const importer of module.importers) {
      if (importer.acceptedHmrDeps.has(module)) {
        continue
      }
      const acceptedExports = module.acceptedHmrExports
      const usedBindings = module.id ? importer.importedBindings?.get(module.id) : undefined
      if (
        acceptedExports &&
        usedBindings &&
        [...usedBindings].every((b) => acceptedExports.has(b))
      ) {
        continue
      }
      pending.push(importer)
    }
  }
  return false
}

const DECLARATION_HEADER =
  "// Generated by @naos-ui/vite from the component next to this file. Do not edit.\n"

async function writeIfChanged(path: string, content: string): Promise<void> {
  const current = await readFile(path, "utf8").catch(() => null)
  if (current !== content) {
    await writeFile(path, content)
  }
}

function stripQuery(id: string): string {
  return id.split("?")[0] ?? id
}

/**
 * Vite queries that load a module as something other than its JavaScript,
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

function normalizePrerenderOptions(
  options: NaosVitePluginOptions["prerender"],
): NaosDeclarativeShadowDomPrerenderOptions | null {
  if (options === false) {
    return null
  }
  if (options === undefined || options === true) {
    return {}
  }
  return options
}
