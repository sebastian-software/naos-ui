import { NaosCompilerError, setNativeBindingsForTesting } from "@naos-ui/compiler"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { afterEach, describe, expect, it, vi } from "vitest"

import { naos } from "./vite.js"

const { version: packageVersion } = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8"),
) as { version: string }
const nativeMetadata = {
  className: "CounterElement",
  exportName: "Counter",
  packageName: "@naos-ui/vite",
  packageVersion,
  shadow: true,
  tagName: "naos-ui-vite-counter",
  tagPrefix: "naos-ui-vite",
}
const fixtureFilename = join(process.cwd(), "src/counter.wc.tsx")

describe("naos", () => {
  afterEach(() => {
    setNativeBindingsForTesting(null)
  })

  it("triggers a full reload when a component module changes in dev", () => {
    const plugin = naos()
    const handleHotUpdate = plugin.handleHotUpdate
    if (typeof handleHotUpdate !== "function") {
      throw new Error("Expected handleHotUpdate hook")
    }

    const send = vi.fn()
    const result = handleHotUpdate.call(
      mockPluginContext(),
      mockHotContext(`${fixtureFilename}?raw`, send),
    )

    expect(send).toHaveBeenCalledWith({ type: "full-reload" })
    expect(result).toEqual([])
  })

  it("keeps default hot update handling for other modules", () => {
    const plugin = naos()
    const handleHotUpdate = plugin.handleHotUpdate
    if (typeof handleHotUpdate !== "function") {
      throw new Error("Expected handleHotUpdate hook")
    }

    const send = vi.fn()
    const result = handleHotUpdate.call(mockPluginContext(), mockHotContext("/src/plain.ts", send))

    expect(send).not.toHaveBeenCalled()
    expect(result).toBeUndefined()
  })

  it("passes through files outside the include filter", async () => {
    const plugin = naos()
    const transform = plugin.transform
    if (typeof transform !== "function") {
      throw new Error("Expected transform hook")
    }

    const result = await transform.call(mockPluginContext(), "source", "/src/plain.ts", {} as never)

    expect(result).toBeNull()
  })

  it("transforms wc tsx modules through the native wrapper", async () => {
    let domBackend: string | undefined
    setNativeBindingsForTesting({
      getNativeInfo: () => ({ coreVersion: "test" }),
      renderDeclarativeShadowDom: () => ({
        ...nativeMetadata,
        className: "CounterElement",
        exportName: "Counter",
        html: "",
        shadow: true,
        tagName: "naos-ui-vite-counter",
        templateHtml: "",
        usesDeclarativeShadowDom: true,
      }),
      transformComponent: (request) => {
        domBackend = request.domBackend
        return {
          ...nativeMetadata,
          code: `compiled:${request.filename}:${request.source}`,
          define: true,
          formAssociated: false,
          hasChanged: true,
          styleImports: [],
          props: [],
          events: [],
        }
      },
    })

    const plugin = naos({ domBackend: "auto" })
    const transform = plugin.transform
    if (typeof transform !== "function") {
      throw new Error("Expected transform hook")
    }

    const result = await transform.call(
      mockPluginContext(),
      "source",
      `${fixtureFilename}?v=abc123`,
      {} as never,
    )

    expect(result).toEqual({
      code: `compiled:${fixtureFilename}:source`,
      map: null,
    })
    expect(domBackend).toBe("auto")
  })

  it("passes native source maps through to Vite", async () => {
    setNativeBindingsForTesting({
      getNativeInfo: () => ({ coreVersion: "test" }),
      renderDeclarativeShadowDom: () => ({
        ...nativeMetadata,
        className: "CounterElement",
        html: "",
        shadow: true,
        tagName: "naos-ui-vite-counter",
        templateHtml: "",
        usesDeclarativeShadowDom: true,
      }),
      transformComponent: (request) => ({
        ...nativeMetadata,
        code: "compiled",
        define: true,
        formAssociated: false,
        hasChanged: true,
        map: {
          file: request.filename,
          mappings: "AAAA",
          names: [],
          sources: [request.filename],
          sourcesContent: [request.source],
          version: 3,
        },
        styleImports: [],
        props: [],
        events: [],
      }),
    })

    const plugin = naos()
    const transform = plugin.transform
    if (typeof transform !== "function") {
      throw new Error("Expected transform hook")
    }

    const result = await transform.call(mockPluginContext(), "source", fixtureFilename, {} as never)

    expect(result).toEqual({
      code: "compiled",
      map: {
        file: fixtureFilename,
        mappings: "AAAA",
        names: [],
        sources: [fixtureFilename],
        sourcesContent: ["source"],
        version: 3,
      },
    })
  })

  it("forwards sourcemap from Vite configResolved for serve and build modes", async () => {
    const seen: Array<boolean | undefined> = []
    setNativeBindingsForTesting({
      getNativeInfo: () => ({ coreVersion: "test" }),
      renderDeclarativeShadowDom: () => ({
        ...nativeMetadata,
        html: "",
        templateHtml: "",
        usesDeclarativeShadowDom: true,
      }),
      transformComponent: (request) => {
        seen.push(request.sourcemap)
        return {
          ...nativeMetadata,
          code: "compiled",
          events: [],
          define: true,
          formAssociated: false,
          hasChanged: true,
          ...(request.sourcemap === false
            ? {}
            : {
                map: {
                  file: request.filename,
                  mappings: "AAAA",
                  names: [],
                  sources: [request.filename],
                  sourcesContent: [request.source],
                  version: 3,
                },
              }),
          props: [],
          styleImports: [],
        }
      },
    })

    const runWithConfig = async (
      command: "build" | "serve",
      buildSourcemap: boolean | "inline" | "hidden",
    ) => {
      const plugin = naos({ prerender: false })
      const configResolved = plugin.configResolved
      const transform = plugin.transform
      if (typeof configResolved !== "function" || typeof transform !== "function") {
        throw new Error("Expected configResolved and transform hooks")
      }
      await configResolved.call(mockPluginContext(), {
        build: { sourcemap: buildSourcemap },
        command,
      } as never)
      return transform.call(mockPluginContext(), "source", fixtureFilename, {} as never)
    }

    const buildFalse = await runWithConfig("build", false)
    const buildTrue = await runWithConfig("build", true)
    const buildInline = await runWithConfig("build", "inline")
    const buildHidden = await runWithConfig("build", "hidden")
    const serveFalse = await runWithConfig("serve", false)

    expect(seen).toEqual([false, true, true, true, true])
    expect(buildFalse).toEqual({ code: "compiled", map: null })
    expect((buildTrue as { map: unknown }).map).toBeTruthy()
    expect((buildInline as { map: unknown }).map).toBeTruthy()
    expect((buildHidden as { map: unknown }).map).toBeTruthy()
    expect((serveFalse as { map: unknown }).map).toBeTruthy()
  })

  it("forwards compile mode from Vite configResolved for serve, lib, and app builds", async () => {
    const seen: Array<string | undefined> = []
    setNativeBindingsForTesting({
      getNativeInfo: () => ({ coreVersion: "test" }),
      renderDeclarativeShadowDom: () => ({
        ...nativeMetadata,
        html: "",
        templateHtml: "",
        usesDeclarativeShadowDom: true,
      }),
      transformComponent: (request) => {
        seen.push(request.mode)
        return {
          ...nativeMetadata,
          code: "compiled",
          events: [],
          define: true,
          formAssociated: false,
          hasChanged: true,
          props: [],
          styleImports: [],
        }
      },
    })

    const runWithConfig = async (
      command: "build" | "serve",
      lib: unknown,
      pluginOptions?: Parameters<typeof naos>[0],
    ) => {
      const plugin = naos({ prerender: false, ...pluginOptions })
      const configResolved = plugin.configResolved
      const transform = plugin.transform
      if (typeof configResolved !== "function" || typeof transform !== "function") {
        throw new Error("Expected configResolved and transform hooks")
      }
      await configResolved.call(mockPluginContext(), {
        build: { lib, sourcemap: false },
        command,
      } as never)
      return transform.call(mockPluginContext(), "source", fixtureFilename, {} as never)
    }

    await runWithConfig("serve", false)
    await runWithConfig("build", { entry: "src/index.ts" })
    await runWithConfig("build", false)
    await runWithConfig("build", false, { mode: "development" })

    expect(seen).toEqual(["development", "auto", "production", "development"])
  })

  it("renders structured diagnostics through the Vite error channel", async () => {
    setNativeBindingsForTesting({
      getNativeInfo: () => ({ coreVersion: "test" }),
      renderDeclarativeShadowDom: () => ({
        ...nativeMetadata,
        className: "CounterElement",
        html: "",
        shadow: true,
        tagName: "naos-ui-vite-counter",
        templateHtml: "",
        usesDeclarativeShadowDom: true,
      }),
      transformComponent: () => {
        throw new NaosCompilerError("Unsupported JSX", [
          {
            code: "NAOS_UNSUPPORTED_SYNTAX",
            filename: fixtureFilename,
            hint: "Use supported syntax.",
            message: "Unsupported JSX",
            severity: "error",
            span: { end: 12, start: 4 },
          },
        ])
      },
    })

    const plugin = naos()
    const transform = plugin.transform
    if (typeof transform !== "function") {
      throw new Error("Expected transform hook")
    }

    await expect(
      transform.call(mockPluginContext(), "source", fixtureFilename, {} as never),
    ).rejects.toThrow(
      `${fixtureFilename}:4-12 error NAOS_UNSUPPORTED_SYNTAX: Unsupported JSX\nhint: Use supported syntax.`,
    )
  })

  it("passes structured locations and a code frame to the Vite error channel", async () => {
    setNativeBindingsForTesting({
      getNativeInfo: () => ({ coreVersion: "test" }),
      renderDeclarativeShadowDom: () => ({
        ...nativeMetadata,
        html: "",
        templateHtml: "",
        usesDeclarativeShadowDom: true,
      }),
      transformComponent: () => {
        throw new NaosCompilerError("Unsupported JSX", [
          {
            code: "NAOS_UNSUPPORTED_CONDITIONAL_JSX",
            docsUrl: "https://example.test/diagnostics#naos_unsupported_conditional_jsx",
            filename: fixtureFilename,
            hint: "Use <Show>.",
            loc: { endColumn: 20, endLine: 2, startColumn: 10, startLine: 2 },
            message: "Conditional JSX expressions are not supported.",
            severity: "error",
            span: { end: 30, start: 20 },
          },
        ])
      },
    })

    const plugin = naos()
    const transform = plugin.transform
    if (typeof transform !== "function") {
      throw new Error("Expected transform hook")
    }

    const errors: unknown[] = []
    const context = {
      addWatchFile() {},
      error(error: unknown): never {
        errors.push(error)
        throw new Error("stop")
      },
    } as never

    const source = "const first = 1\nconst second = {oops() ? 1 : 2}\nconst third = 3"
    await expect(transform.call(context, source, fixtureFilename, {} as never)).rejects.toThrow(
      "stop",
    )

    expect(errors[0]).toMatchObject({
      loc: { column: 9, file: fixtureFilename, line: 2 },
      message: `${fixtureFilename}:2:10 error NAOS_UNSUPPORTED_CONDITIONAL_JSX: Conditional JSX expressions are not supported.\nhint: Use <Show>.\ndocs: https://example.test/diagnostics#naos_unsupported_conditional_jsx`,
    })
    const frame = (errors[0] as { frame: string }).frame
    expect(frame).toContain("> 2 | const second = {oops() ? 1 : 2}")
    expect(frame).toContain("^^^^^^^^^^")
  })

  it("emits a DSD manifest by default without running a full DSD render", async () => {
    const emitted: unknown[] = []
    let prerenderCalls = 0
    setNativeBindingsForTesting({
      getNativeInfo: () => ({ coreVersion: "test" }),
      renderDeclarativeShadowDom: () => {
        prerenderCalls += 1
        return {
          ...nativeMetadata,
          className: "CounterElement",
          exportName: "Counter",
          html: "<naos-ui-vite-counter></naos-ui-vite-counter>",
          shadow: true,
          tagName: "naos-ui-vite-counter",
          templateHtml: '<template shadowrootmode="open"></template>',
          usesDeclarativeShadowDom: true,
        }
      },
      transformComponent: () => ({
        ...nativeMetadata,
        code: "compiled",
        define: true,
        formAssociated: false,
        hasChanged: true,
        styleImports: [{ localName: "css", source: "./counter.css?inline" }],
        props: [],
        events: [],
      }),
    })

    const plugin = naos()
    const transform = plugin.transform
    const generateBundle = plugin.generateBundle
    if (typeof transform !== "function" || typeof generateBundle !== "function") {
      throw new Error("Expected transform and generateBundle hooks")
    }

    await transform.call(mockPluginContext(), "source", fixtureFilename, {} as never)
    await generateBundle.call(
      {
        emitFile(file: unknown) {
          emitted.push(file)
          return "asset-id"
        },
      } as never,
      {} as never,
      {} as never,
      false,
    )

    expect(prerenderCalls).toBe(0)
    expect(emitted).toEqual([
      {
        fileName: "naos-manifest.json",
        source: `{\n  "schemaVersion": 1,\n  "package": {\n    "name": "@naos-ui/vite",\n    "version": "${packageVersion}",\n    "tagPrefix": "naos-ui-vite"\n  },\n  "components": [\n    {\n      "className": "CounterElement",\n      "exportName": "Counter",\n      "importPath": "src/counter.wc.tsx",\n      "shadow": true,\n      "tagName": "naos-ui-vite-counter",\n      "usesDeclarativeShadowDom": true\n    }\n  ]\n}\n`,
        type: "asset",
      },
    ])
  })

  it("does not prerender when prerendering is disabled", async () => {
    const emitted: unknown[] = []
    let prerenderCalls = 0
    setNativeBindingsForTesting({
      getNativeInfo: () => ({ coreVersion: "test" }),
      renderDeclarativeShadowDom: () => {
        prerenderCalls += 1
        return {
          ...nativeMetadata,
          className: "CounterElement",
          html: "",
          shadow: true,
          tagName: "naos-ui-vite-counter",
          templateHtml: "",
          usesDeclarativeShadowDom: true,
        }
      },
      transformComponent: () => ({
        ...nativeMetadata,
        code: "compiled",
        define: true,
        formAssociated: false,
        hasChanged: true,
        styleImports: [],
        props: [],
        events: [],
      }),
    })

    const plugin = naos({ prerender: false })
    const transform = plugin.transform
    const generateBundle = plugin.generateBundle
    if (typeof transform !== "function" || typeof generateBundle !== "function") {
      throw new Error("Expected transform and generateBundle hooks")
    }

    await transform.call(mockPluginContext(), "source", fixtureFilename, {} as never)
    await generateBundle.call(
      {
        emitFile(file: unknown) {
          emitted.push(file)
          return "asset-id"
        },
      } as never,
      {} as never,
      {} as never,
      false,
    )

    expect(prerenderCalls).toBe(0)
    expect(emitted).toHaveLength(1)
    expect(emitted[0]).toMatchObject({ fileName: "naos-manifest.json", type: "asset" })
    expect(String((emitted[0] as { source: string }).source)).toContain(
      '"usesDeclarativeShadowDom": false',
    )
  })

  it("records usesDeclarativeShadowDom as false for light-DOM components", async () => {
    const calls = stubNativeBindings([], { shadow: false })
    const plugin = naos()
    const transform = plugin.transform
    if (typeof transform !== "function") throw new Error("Expected transform hook")

    await transform.call(mockPluginContext(), "source", fixtureFilename, {} as never)

    expect(calls.transform).toBe(1)
    expect(calls.prerender).toBe(0)
    const manifest = await emitManifest(plugin)
    expect(manifest).toContain('"shadow": false')
    expect(manifest).toContain('"usesDeclarativeShadowDom": false')
  })

  it("respects prerender include/exclude filters without running DSD rendering", async () => {
    const calls = stubNativeBindings([{ localName: "css", source: "./counter.css?inline" }])
    const plugin = naos({ prerender: { exclude: /counter\.wc\.tsx$/ } })
    const transform = plugin.transform
    if (typeof transform !== "function") throw new Error("Expected transform hook")

    await transform.call(mockPluginContext(), "source", fixtureFilename, {} as never)

    expect(calls.transform).toBe(1)
    expect(calls.prerender).toBe(0)
    expect(await emitManifest(plugin)).toContain('"usesDeclarativeShadowDom": false')
  })

  it.each(["raw", "url", "inline", "worker", "sharedworker", "import&raw", "url&v=1"])(
    "leaves component files imported with ?%s to Vite",
    async (query) => {
      const calls = stubNativeBindings()
      const plugin = naos()
      const transform = plugin.transform
      if (typeof transform !== "function") throw new Error("Expected transform hook")

      const result = await transform.call(
        mockPluginContext(),
        'export default "export function Counter() {}"',
        `${fixtureFilename}?${query}`,
        {} as never,
      )

      expect(result).toBeNull()
      expect(calls.transform).toBe(0)
    },
  )

  it.each(["url=x", "worker=0", "v=raw", "rawish"])(
    "still transforms component files imported with ?%s",
    async (query) => {
      const calls = stubNativeBindings()
      const plugin = naos({ prerender: false })
      const transform = plugin.transform
      if (typeof transform !== "function") throw new Error("Expected transform hook")

      const result = await transform.call(
        mockPluginContext(),
        "source",
        `${fixtureFilename}?${query}`,
        {} as never,
      )

      expect(result).toEqual({ code: "compiled", map: null })
      expect(calls.transform).toBe(1)
    },
  )

  it("uses transformComponentAsync and caches package.json lookups until buildStart or package.json changes", async () => {
    const root = mkdtempSync(join(tmpdir(), "naos-vite-pkg-cache-"))
    try {
      const srcDir = join(root, "src")
      mkdirSync(srcDir, { recursive: true })
      const packageJsonPath = join(root, "package.json")
      writeFileSync(
        packageJsonPath,
        JSON.stringify({ name: "@fixture/cache", naos: { tagPrefix: "first" }, version: "1.0.0" }),
      )

      const seenPrefixes: string[] = []
      setNativeBindingsForTesting({
        getNativeInfo: () => ({ coreVersion: "test" }),
        renderDeclarativeShadowDom: () => ({
          ...nativeMetadata,
          html: "",
          templateHtml: "",
          usesDeclarativeShadowDom: true,
        }),
        transformComponent: () => {
          throw new Error("Vite transform should use transformComponentAsync")
        },
        transformComponentAsync: async (request) => {
          seenPrefixes.push(request.tagPrefix)
          return {
            ...nativeMetadata,
            code: `compiled:${request.tagPrefix}`,
            events: [],
            define: true,
            formAssociated: false,
            hasChanged: true,
            props: [],
            styleImports: [],
            tagPrefix: request.tagPrefix,
          }
        },
      })

      const plugin = naos({ prerender: false })
      const transform = plugin.transform
      const buildStart = plugin.buildStart
      const watchChange = plugin.watchChange
      const handleHotUpdate = plugin.handleHotUpdate
      if (
        typeof transform !== "function" ||
        typeof buildStart !== "function" ||
        typeof watchChange !== "function" ||
        typeof handleHotUpdate !== "function"
      ) {
        throw new Error("Expected transform, buildStart, watchChange, and handleHotUpdate hooks")
      }

      const fileA = join(srcDir, "a.wc.tsx")
      const fileB = join(srcDir, "b.wc.tsx")

      await transform.call(mockPluginContext(), "source", fileA, {} as never)
      // Update package.json without invalidating: cache stays warm.
      writeFileSync(
        packageJsonPath,
        JSON.stringify({ name: "@fixture/cache", naos: { tagPrefix: "second" }, version: "1.0.0" }),
      )
      await transform.call(mockPluginContext(), "source", fileB, {} as never)

      // buildStart invalidates the cache.
      await buildStart.call(mockPluginContext(), {} as never)
      await transform.call(mockPluginContext(), "source", fileA, {} as never)

      // watchChange on package.json invalidates the cache.
      writeFileSync(
        packageJsonPath,
        JSON.stringify({ name: "@fixture/cache", naos: { tagPrefix: "third" }, version: "1.0.0" }),
      )
      await watchChange.call(mockPluginContext(), packageJsonPath, { event: "update" })
      await transform.call(mockPluginContext(), "source", fileA, {} as never)

      // handleHotUpdate on package.json invalidates the cache.
      writeFileSync(
        packageJsonPath,
        JSON.stringify({ name: "@fixture/cache", naos: { tagPrefix: "fourth" }, version: "1.0.0" }),
      )
      await handleHotUpdate.call(mockPluginContext(), mockHotContext(packageJsonPath, vi.fn()))
      await transform.call(mockPluginContext(), "source", fileA, {} as never)

      expect(seenPrefixes).toEqual(["first", "first", "second", "third", "fourth"])
    } finally {
      rmSync(root, { force: true, recursive: true })
    }
  })
})

function mockPluginContext(warnings?: string[]) {
  return {
    addWatchFile() {},
    error(error: string | { message: string }): never {
      throw new Error(typeof error === "string" ? error : error.message)
    },
    resolve: resolveRelative,
    warn(warning: string) {
      if (!warnings) throw new Error(`unexpected warning: ${warning}`)
      warnings.push(warning)
    },
  } as never
}

async function resolveRelative(source: string, importer: string) {
  return source.startsWith(".") ? { id: resolve(dirname(importer), source) } : null
}

function stubNativeBindings(
  styleImports: { localName: string; source: string }[] = [],
  overrides: { shadow?: boolean } = {},
) {
  const calls = { prerender: 0, transform: 0 }
  const shadow = overrides.shadow ?? nativeMetadata.shadow
  setNativeBindingsForTesting({
    getNativeInfo: () => ({ coreVersion: "test" }),
    renderDeclarativeShadowDom: () => {
      calls.prerender += 1
      return {
        ...nativeMetadata,
        shadow,
        html: "<naos-ui-vite-counter></naos-ui-vite-counter>",
        templateHtml: '<template shadowrootmode="open"></template>',
        usesDeclarativeShadowDom: shadow,
      }
    },
    transformComponent: () => {
      calls.transform += 1
      return {
        ...nativeMetadata,
        shadow,
        code: "compiled",
        define: true,
        formAssociated: false,
        hasChanged: true,
        styleImports,
        props: [],
        events: [],
      }
    },
  })
  return calls
}

async function emitManifest(plugin: ReturnType<typeof naos>): Promise<string | undefined> {
  const generateBundle = plugin.generateBundle
  if (typeof generateBundle !== "function") throw new Error("Expected generateBundle hook")
  let source: string | undefined
  await generateBundle.call(
    {
      emitFile(file: { source: string }) {
        source = file.source
        return "asset-id"
      },
    } as never,
    {} as never,
    {} as never,
    false,
  )
  return source
}

function mockHotContext(file: string, send: (payload: unknown) => void) {
  return {
    file,
    modules: [],
    server: { hot: { send } },
  } as never
}
