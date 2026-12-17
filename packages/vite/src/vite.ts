import { readFile } from "node:fs/promises"

import {
  createNaosManifest,
  formatNaosCodeFrame,
  isNaosCompilerError,
  renderDeclarativeShadowDom,
  serializeNaosManifest,
  transformComponent,
  type NaosDiagnostic,
  type NaosManifest,
  type NaosManifestComponent,
  type NaosManifestComponentInput,
  type NativeStyleImport,
  type DomBackend,
  type RenderDeclarativeShadowDomRequest,
  type RenderDeclarativeShadowDomResult,
} from "@naos-ui/compiler"
import { createFilter, type FilterPattern, type Plugin } from "vite"

export type NaosVitePluginOptions = {
  /** DOM backend forwarded to each component transform. Defaults to `imperative`. */
  domBackend?: DomBackend
  include?: FilterPattern
  exclude?: FilterPattern
  prerender?: boolean | NaosDeclarativeShadowDomPrerenderOptions
  manifestFile?: string | false
}

export type NaosDeclarativeShadowDomPrerenderOptions = {
  include?: FilterPattern
  exclude?: FilterPattern
}

export type NaosDeclarativeShadowDomManifestEntry = NaosManifestComponent
export type NaosDeclarativeShadowDomManifest = NaosManifest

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
  // The prerender result only feeds the build manifest, so dev skips it.
  let isServe = false

  return {
    name: "naos:transform",
    enforce: "pre",
    configResolved(config) {
      isServe = config.command === "serve"
    },
    async transform(code, id) {
      const filename = stripQuery(id)
      if (!filter(filename) || hasAssetQuery(id)) {
        return null
      }

      try {
        const result = transformComponent({
          domBackend: options.domBackend,
          filename,
          source: code,
        })

        if (!result.hasChanged) {
          return null
        }

        manifest.set(filename, {
          className: result.className,
          exportName: result.exportName,
          filename,
          package: result.package,
          shadow: result.shadow,
          tagName: result.tagName,
          usesDeclarativeShadowDom: false,
        })

        if (!isServe && prerenderFilter?.(filename)) {
          try {
            const inlineStyles = await resolveInlineStyles(this, result.styleImports, filename)
            const prerendered = renderNaosDeclarativeShadowDom({
              filename,
              inlineStyles,
              source: code,
            })
            manifest.set(filename, {
              className: prerendered.className,
              exportName: prerendered.exportName,
              filename,
              package: prerendered.package,
              shadow: prerendered.shadow,
              tagName: prerendered.tagName,
              usesDeclarativeShadowDom: prerendered.usesDeclarativeShadowDom,
            })
          } catch (error) {
            // Prerendering only decides the manifest's DSD flag; the compiled
            // component is still valid, so a failure must not break the build.
            const message = isNaosCompilerError(error)
              ? formatNaosDiagnostics(error.diagnostics, filename)
              : error instanceof Error
                ? error.message
                : String(error)
            this.warn(
              `Naos DSD prerender skipped for ${filename}; it is listed without Declarative Shadow DOM: ${message}`,
            )
          }
        }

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
      if (!filter(stripQuery(context.file))) {
        return
      }

      // Custom element tags cannot be re-registered, so an edited component
      // module can only take effect through a full page reload.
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
      return `${filename}${location} ${diagnostic.severity} ${diagnostic.code}: ${diagnostic.message}${hint}`
    })
    .join("\n")
}

export function renderNaosDeclarativeShadowDom(
  request: RenderDeclarativeShadowDomRequest,
): RenderDeclarativeShadowDomResult {
  return renderDeclarativeShadowDom(request)
}

/** The slice of Vite's transform context that inline style resolution uses. */
type InlineStyleContext = {
  resolve(source: string, importer: string): Promise<{ id: string; external?: unknown } | null>
  addWatchFile(id: string): void
}

async function resolveInlineStyles(
  context: InlineStyleContext,
  styleImports: readonly NativeStyleImport[],
  filename: string,
): Promise<Record<string, string> | undefined> {
  if (styleImports.length === 0) {
    return undefined
  }

  const inlineStyles: Record<string, string> = {}
  for (const styleImport of styleImports) {
    // Resolve through Vite so aliases and package specifiers work exactly as
    // they do for the component's own import.
    const resolved = await context.resolve(styleImport.source, filename)
    if (!resolved || resolved.external) {
      throw new Error(`Cannot resolve inline style import "${styleImport.source}".`)
    }
    const cssPath = stripQuery(resolved.id)
    context.addWatchFile(cssPath)
    inlineStyles[styleImport.localName] = await readFile(cssPath, "utf8")
  }
  return inlineStyles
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
