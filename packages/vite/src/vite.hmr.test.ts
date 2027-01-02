import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"

import { setNativeBindingsForTesting } from "@naos-ui/compiler"
import { createServer, type ViteDevServer } from "vite"
import { afterEach, describe, expect, it, vi } from "vitest"

import { naos } from "./vite.js"

let root: string | null = null
let server: ViteDevServer | null = null

afterEach(async () => {
  setNativeBindingsForTesting(null)
  await server?.close()
  server = null
  if (root) {
    await rm(root, { force: true, recursive: true })
    root = null
  }
})

async function writeFiles(base: string, files: Record<string, string>): Promise<void> {
  for (const [path, contents] of Object.entries(files)) {
    const target = join(base, path)
    await mkdir(dirname(target), { recursive: true })
    await writeFile(target, contents)
  }
}

/** Native bindings that keep the module source, so Vite sees its real imports. */
function stubPassThroughBindings(): void {
  setNativeBindingsForTesting({
    getNativeInfo: () => ({ coreVersion: "test" }),
    renderDeclarativeShadowDom: () => {
      throw new Error("not used")
    },
    transformComponent: (request) => ({
      className: "AppCounterElement",
      code: request.source,
      events: [{ detailType: "number", eventName: "change", localName: "change" }],
      exportName: "AppCounter",
      define: true,
      formAssociated: false,
      hasChanged: true,
      packageName: "naos-hmr-fixture",
      packageVersion: "1.0.0",
      props: [
        { attributeName: "label", defaultValue: '"Naos"', kind: "string", propName: "label" },
      ],
      shadow: true,
      styleImports: [],
      tagName: "app-counter",
      tagPrefix: "app",
    }),
  })
}

describe("naos dev server", () => {
  it("reloads the page when a component dependency changes", async () => {
    stubPassThroughBindings()
    // Vite keys modules by real path; macOS puts tmpdir() behind a symlink.
    root = await realpath(await mkdtemp(join(tmpdir(), "naos-vite-hmr-")))
    await writeFiles(root, {
      "package.json": '{"name":"naos-hmr-fixture","version":"1.0.0"}\n',
      "src/main.ts":
        'import "./app-counter.wc.tsx"\nimport "./page.css"\nif (import.meta.hot) import.meta.hot.accept()\n',
      "src/page.css": "body { margin: 0; }\n",
      "src/app-counter.wc.tsx":
        'import css from "./app-counter.wc.css?inline"\nimport { label } from "./label.ts"\nimport "./shared.css"\nexport const AppCounter = css + label\n',
      "src/app-counter.wc.css": ":host { color: red; }\n",
      "src/label.ts": 'export const label = "count"\n',
      "src/shared.css": ":root { color: blue; }\n",
    })
    const plugin = naos({ prerender: false })
    server = await createServer({
      appType: "custom",
      configFile: false,
      logLevel: "silent",
      optimizeDeps: { noDiscovery: true },
      plugins: [plugin],
      root,
      server: { middlewareMode: true, ws: false },
    })
    for (const url of [
      "/src/main.ts",
      "/src/page.css",
      "/src/app-counter.wc.tsx",
      "/src/app-counter.wc.css?inline",
      "/src/label.ts",
      "/src/shared.css",
    ]) {
      await server.transformRequest(url)
    }

    const sentFor = hotUpdateSender(plugin, server, root)

    const fullReload = [[{ type: "full-reload" }]]
    // Vite would otherwise hand these to main.ts's accept() and re-run the
    // component module, which keeps the first registered element class.
    expect(await sentFor("src/app-counter.wc.css")).toEqual(fullReload)
    expect(await sentFor("src/label.ts")).toEqual(fullReload)
    expect(await sentFor("src/app-counter.wc.tsx")).toEqual(fullReload)
    // Self-accepting modules stop propagation before the component.
    expect(await sentFor("src/shared.css")).toEqual([])
    expect(await sentFor("src/page.css")).toEqual([])
    expect(await sentFor("src/main.ts")).toEqual([])
  })
})

describe("naos dev server with partial accepts", () => {
  it("leaves updates to exports the helper accepts itself", async () => {
    stubPassThroughBindings()
    root = await realpath(await mkdtemp(join(tmpdir(), "naos-vite-partial-")))
    await writeFiles(root, {
      "package.json": '{"name":"naos-hmr-fixture","version":"1.0.0"}\n',
      "src/main.ts":
        'import "./app-counter.wc.tsx"\nif (import.meta.hot) import.meta.hot.accept()\n',
      "src/app-counter.wc.tsx":
        'import { label } from "./label.ts"\nimport { count } from "./count.ts"\nexport const AppCounter = label + count\n',
      "src/label.ts":
        'export const label = "count"\nexport const unused = 0\nif (import.meta.hot) import.meta.hot.acceptExports(["label"])\n',
      "src/count.ts":
        'export const count = 1\nexport const other = 2\nif (import.meta.hot) import.meta.hot.acceptExports(["other"])\n',
    })
    const plugin = naos({ prerender: false })
    server = await createServer({
      appType: "custom",
      configFile: false,
      experimental: { hmrPartialAccept: true },
      logLevel: "silent",
      optimizeDeps: { noDiscovery: true },
      plugins: [plugin],
      root,
      server: { middlewareMode: true, ws: false },
    })
    for (const url of [
      "/src/main.ts",
      "/src/app-counter.wc.tsx",
      "/src/label.ts",
      "/src/count.ts",
    ]) {
      await server.transformRequest(url)
    }

    const sentFor = hotUpdateSender(plugin, server, root)
    expect(await sentFor("src/label.ts")).toEqual([])
    expect(await sentFor("src/count.ts")).toEqual([[{ type: "full-reload" }]])
  })
})

function hotUpdateSender(plugin: ReturnType<typeof naos>, devServer: ViteDevServer, base: string) {
  const handleHotUpdate = plugin.handleHotUpdate
  if (typeof handleHotUpdate !== "function") throw new Error("Expected handleHotUpdate hook")
  return async (path: string) => {
    const file = join(base, path)
    const send = vi.fn()
    await handleHotUpdate.call(
      {} as never,
      {
        file,
        modules: [...(devServer.moduleGraph.getModulesByFile(file) ?? [])],
        read: () => readFile(file, "utf8"),
        server: { ...devServer, hot: { ...devServer.hot, send } },
        timestamp: Date.now(),
      } as never,
    )
    return send.mock.calls
  }
}

describe("naos dts", () => {
  it("writes element declarations next to components only when enabled", async () => {
    stubPassThroughBindings()
    root = await mkdtemp(join(tmpdir(), "naos-vite-dts-"))
    const filename = join(root, "src", "app-counter.wc.tsx")
    await writeFiles(root, {
      "package.json": '{"name":"naos-hmr-fixture","version":"1.0.0"}\n',
      "src/app-counter.wc.tsx": "export const AppCounter = 1\n",
    })
    const transformWith = async (options: Parameters<typeof naos>[0]) => {
      const plugin = naos({ prerender: false, ...options })
      const transform = plugin.transform
      if (typeof transform !== "function") throw new Error("Expected transform hook")
      const context = {
        error(error: unknown): never {
          throw error
        },
      }
      await transform.call(context as never, "export const AppCounter = 1\n", filename, {} as never)
    }

    await transformWith({})
    await expect(readFile(`${filename}.d.ts`, "utf8")).rejects.toThrow(/ENOENT/)

    await transformWith({ dts: true })
    const declaration = await readFile(`${filename}.d.ts`, "utf8")
    expect(declaration).toContain("declare class AppCounterElement extends HTMLElement")
    expect(declaration).toContain("  label: string;")
    expect(declaration).toContain('"change": CustomEvent<number>;')
    expect(declaration).toContain('"app-counter": AppCounterElement;')
  })
})
