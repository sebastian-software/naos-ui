import { readFileSync } from "node:fs"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

import { rolldown, watch as rolldownWatch } from "rolldown"
import { rollup, watch as rollupWatch } from "rollup"
import type { VitePlugin } from "unplugin"
import { afterEach, describe, expect, it, vi } from "vitest"

import { naosUnpluginFactory } from "./factory.js"
import { naosPlugin } from "./index.js"
import { minifyCss } from "./minify-css.js"

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..")
const counterEntry = join(repoRoot, "examples", "counter", "src", "counter.wc.tsx")

const WATCH_TIMEOUT = { interval: 50, timeout: 12_000 }

let outDir: string | null = null

afterEach(async () => {
  vi.unstubAllEnvs()
  if (outDir) {
    await rm(outDir, { force: true, recursive: true })
    outDir = null
  }
})

async function writeFiles(base: string, files: Record<string, string>): Promise<void> {
  for (const [path, contents] of Object.entries(files)) {
    const target = join(base, path)
    await mkdir(dirname(target), { recursive: true })
    await writeFile(target, contents)
  }
}

type Bundler = "rolldown" | "rollup"
type PluginOptions = Parameters<typeof naosPlugin.rollup>[0]
/** The hooks these tests use mean the same to both bundlers. */
type HostPlugin = {
  name: string
  resolveId?: (id: string) => string | null
  load?: (id: string) => string | null
}

const bundlers: Bundler[] = ["rolldown", "rollup"]

/** Bundles `input` and returns the entry chunk. */
async function bundle(
  bundler: Bundler,
  input: string,
  options: PluginOptions = {},
  plugins: HostPlugin[] = [],
) {
  const external = (id: string) => id.startsWith("@naos-ui/")
  const build =
    bundler === "rollup"
      ? await rollup({ external, input, plugins: [naosPlugin.rollup(options), ...plugins] })
      : await rolldown({ external, input, plugins: [naosPlugin.rolldown(options), ...plugins] })
  try {
    const { output } = await build.generate({ format: "esm" })
    return output[0]
  } finally {
    await build.close()
  }
}

async function bundleCode(...args: Parameters<typeof bundle>): Promise<string> {
  return (await bundle(...args)).code
}

/** Detects which compile mode produced `output` from hydration codegen. */
function compiledMode(output: string): "development" | "production" | "auto" {
  expect(output).not.toContain("#isDevelopment")
  if (output.includes("import.meta.env")) {
    return "auto"
  }
  return /\bremount: ?(?:true|!0)/.test(output) ? "production" : "development"
}

function assertCompiledCounter(output: string) {
  expect(output).toMatch(/(?:__naos)?[Dd]efineComponent\)?\("demo-counter"/)
  expect(output).toMatch(/(?:__naos)?[Ee]mitter\)?\(/)
  expect(output).toContain("data-count")
  // The ?inline CSS import is inlined as a string for the shared stylesheet.
  expect(output).toContain("--naos-control-border")
}

describe("naosPlugin", () => {
  it("supports Rolldown, Rollup, and Vite", () => {
    expect(Object.keys(naosPlugin).sort()).toEqual(["rolldown", "rollup", "vite"])
  })

  it.each(bundlers)("builds the counter component with %s", async (bundler) => {
    assertCompiledCounter(await bundleCode(bundler, counterEntry))
  })

  it("emits plain JavaScript for TypeScript in handler and effect bodies", async () => {
    outDir = await mkdtemp(join(tmpdir(), "naos-unplugin-typescript-"))
    await writeFiles(outDir, {
      "package.json": '{"name":"app","naos":{"tagPrefix":"app"}}\n',
      "src/field.wc.tsx": `import { effect, host, state } from "@naos-ui/core"

export function Field() {
  const value = state("")
  effect(() => {
    host().root.querySelector<HTMLInputElement>("input")!.focus()
  })
  return (
    <input
      onInput={(event) => value.set((event.currentTarget as HTMLInputElement).value)}
    />
  )
}
`,
    })

    // Rollup parses plain JavaScript only; no TypeScript plugin runs here.
    const code = await bundleCode("rollup", join(outDir, "src", "field.wc.tsx"))
    expect(code).not.toContain("HTMLInputElement")
    // Types are erased in place, so the spacing they leave behind stays.
    expect(code).toMatch(/querySelector\s*\("input"\)\s*\.focus\(\)/)
  })

  it.each(bundlers)("surfaces compiler diagnostics with code frames in %s", async (bundler) => {
    const virtual: HostPlugin = {
      name: "virtual-broken",
      resolveId: (id) => (id === "broken.wc.tsx" ? id : null),
      load: (id) =>
        id === "broken.wc.tsx"
          ? "export function Broken() {\n  return <p>{flag ? <b>yes</b> : <i>no</i>}</p>\n}\n"
          : null,
    }
    await expect(bundle(bundler, "broken.wc.tsx", {}, [virtual])).rejects.toThrow(
      /NAOS_UNSUPPORTED_CONDITIONAL_JSX\] broken\.wc\.tsx:2:14: .* See https:\/\/github\.com\/sebastian-software\/naos-ui\/blob\/main\/docs\/compiler-diagnostics\.md#naos_unsupported_conditional_jsx/,
    )
  })

  it.each(bundlers)(
    "leaves ?raw and ?url imports of component files untouched in %s",
    async (bundler) => {
      const source = await readFile(counterEntry, "utf8")
      const assetIds = new Set(["virtual:counter.wc.tsx?raw", "virtual:counter.wc.tsx?url"])
      const chunk = await bundle(bundler, "entry.js", {}, [
        {
          name: "virtual-asset-queries",
          resolveId: (id) => (id === "entry.js" || assetIds.has(id) ? id : null),
          load: (id) => {
            if (id === "entry.js") {
              return 'import source from "virtual:counter.wc.tsx?raw"\nimport href from "virtual:counter.wc.tsx?url"\nexport { href, source }\n'
            }
            // Mirrors Vite: both queries load the file as a string module.
            return assetIds.has(id) ? `export default ${JSON.stringify(source)}` : null
          },
        },
      ])
      expect(chunk.code).not.toMatch(/[Dd]efineComponent\(/)
      // Both string modules were bundled, not left external.
      expect(chunk.code).toContain("counter.wc.css?inline")
      expect(chunk.imports).toEqual([])
    },
  )

  it("leaves non-component modules untouched", async () => {
    const entry = join(repoRoot, "packages", "unplugin", "src", "fixtures", "plain.ts")
    expect(await bundleCode("rolldown", entry)).toContain("plain module")
  })

  describe("development mode", () => {
    it.each(bundlers)("reads NODE_ENV for each %s build", async (bundler) => {
      vi.stubEnv("NODE_ENV", "production")
      expect(compiledMode(await bundleCode(bundler, counterEntry))).toBe("production")
      vi.stubEnv("NODE_ENV", "development")
      expect(compiledMode(await bundleCode(bundler, counterEntry))).toBe("development")
    })

    it("lets mode and dev options override the environment", async () => {
      vi.stubEnv("NODE_ENV", "production")
      expect(compiledMode(await bundleCode("rollup", counterEntry, { dev: true }))).toBe(
        "development",
      )
      expect(compiledMode(await bundleCode("rollup", counterEntry, { mode: "auto" }))).toBe("auto")
      expect(
        compiledMode(await bundleCode("rollup", counterEntry, { dev: false, mode: "development" })),
      ).toBe("development")
    })

    it("keeps reading import.meta.env under Vite unless mode or dev is set", async () => {
      const viteTransform = async (options?: Parameters<typeof naosPlugin.vite>[0]) => {
        const plugin = naosPlugin.vite(options) as VitePlugin
        const hook = plugin.transform
        const handler = typeof hook === "function" ? hook : hook?.handler
        if (typeof handler !== "function") throw new Error("Expected transform hook")
        const result = await handler.call(
          {} as never,
          readFileSync(counterEntry, "utf8"),
          counterEntry,
          {} as never,
        )
        const code = result && typeof result === "object" ? result.code : undefined
        if (typeof code !== "string") throw new Error("Expected transformed code")
        return code
      }

      const defaultOutput = await viteTransform()
      expect(defaultOutput).not.toContain("#isDevelopment")
      expect(defaultOutput).toContain("import.meta.env?.DEV ?? true")
      expect(compiledMode(await viteTransform({ dev: false }))).toBe("production")
      expect(compiledMode(await viteTransform({ mode: "production" }))).toBe("production")
    })

    it.each(bundlers)(
      "eliminates dev-only code and minifies ?inline CSS in %s production builds",
      async (bundler) => {
        outDir = await mkdtemp(join(tmpdir(), "naos-unplugin-prod-dce-"))
        const root = outDir
        const shadowCss = `/* Shadow DOM component stylesheet */
:host {
  display: block;
  --naos-gap: 1rem;
  padding: calc(var(--naos-gap) - 4px);
}
:host([open]) {
  opacity: 1;
  @starting-style {
    opacity: 0;
  }
}
.card {
  & > ::slotted(span) {
    color: var(--text, red);
  }
  &::part(label) {
    font-weight: 600;
  }
}
`
        await writeFiles(root, {
          "package.json": '{"name":"prod-dce-app","version":"1.0.0","naos":{"tagPrefix":"dce"}}\n',
          "src/list.css": shadowCss,
          "src/list.wc.tsx": `import { For, inspect, state } from "@naos-ui/core"
import css from "./list.css?inline"

export const options = { styles: [css] }

export function List() {
  const items = state([{ id: "1", name: "Alpha" }])
  inspect(items())
  return (
    <ul class="card">
      <For each={items()}>{(item) => <li key={item.id} part="label">{item.name}</li>}</For>
    </ul>
  )
}
`,
        })
        const entry = join(root, "src", "list.wc.tsx")

        vi.stubEnv("NODE_ENV", "production")
        const code = await bundleCode(bundler, entry)
        expect(code).not.toContain("#isDevelopment")
        expect(code).not.toContain("warnDuplicateKey")
        expect(code).not.toContain("console.debug")
        expect(code).not.toContain("import.meta.env")
        expect(code).not.toContain("Shadow DOM component stylesheet")
        expect(code).toContain(":host{")
        expect(code).toContain("::part(label)")
        expect(code).toContain("::slotted(span)")
        expect(code).toContain("@starting-style")
        expect(code).toContain("--naos-gap")
        expect(code).toContain("calc(var(--naos-gap) - 4px)")

        // Explicit minifyCss: false keeps comments/whitespace in production mode
        const unminified = await bundleCode(bundler, entry, { minifyCss: false })
        expect(unminified).toContain("Shadow DOM component stylesheet")
        expect(unminified).not.toContain("warnDuplicateKey")
      },
    )

    it("CSS minifier preserves Shadow DOM selectors, calc(), nesting, strings, and url()", () => {
      const input = `
        /* Leading comment */
        :host([open]) {
          --gap: 1rem;
          content: "a /* not a comment */ b";
          background: url(https://example.test/a.svg?x=1&y=2) no-repeat;
          width: calc(100% - 2rem);
          @starting-style {
            opacity: 0;
          }
        }
        .card :where(a) > ::slotted(span),
        .card::part(label) {
          color: var(--ink, black);
        }
      `
      const minified = minifyCss(input)
      expect(minified).not.toContain("Leading comment")
      expect(minified).toContain('content:"a /* not a comment */ b"')
      expect(minified).toContain("url(https://example.test/a.svg?x=1&y=2)")
      expect(minified).toContain("calc(100% - 2rem)")
      expect(minified).toContain("@starting-style{opacity:0}")
      expect(minified).toContain(".card :where(a)>::slotted(span),.card::part(label)")
      expect(minified).toContain("--gap:1rem")
      expect(minified).not.toContain(";}")
    })
  })

  describe("inline CSS resolution", () => {
    const themedComponent = (cssImport: string) => `import css from "${cssImport}"

export const options = { styles: [css] }

export function Themed() {
  return <p part="body">themed</p>
}
`

    it("resolves package specifiers through Rolldown", async () => {
      outDir = await mkdtemp(join(tmpdir(), "naos-unplugin-pkg-"))
      await writeFiles(outDir, {
        "node_modules/some-theme/package.json": '{"name":"some-theme","version":"1.0.0"}\n',
        "node_modules/some-theme/theme.css": ":host { --from-package: 1; }\n",
        "package.json": '{"name":"themed-app","version":"1.0.0"}\n',
        "src/themed.wc.tsx": themedComponent("some-theme/theme.css?inline"),
      })

      const code = await bundleCode("rolldown", join(outDir, "src", "themed.wc.tsx"))

      expect(code).toContain("--from-package: 1")
    })

    it.each(bundlers)("leaves %s virtual modules to their plugin", async (bundler) => {
      outDir = await mkdtemp(join(tmpdir(), "naos-unplugin-virtual-"))
      await writeFiles(outDir, {
        "package.json": '{"name":"themed-app","version":"1.0.0"}\n',
        "src/themed.wc.tsx": themedComponent("virtual:theme.css?inline"),
      })
      const virtual: HostPlugin = {
        name: "virtual-theme",
        resolveId: (id) => (id.startsWith("virtual:theme.css") ? `\0${id}` : null),
        load: (id) =>
          id.startsWith("\0virtual:theme.css")
            ? `export default ${JSON.stringify(":host { --from-virtual: 1; }")}`
            : null,
      }

      const code = await bundleCode(bundler, join(outDir, "src", "themed.wc.tsx"), {}, [virtual])

      expect(code).toContain("--from-virtual: 1")
    })

    it.each(bundlers)("resolves aliases through the %s resolver", async (bundler) => {
      outDir = await mkdtemp(join(tmpdir(), "naos-unplugin-alias-"))
      const root = outDir
      await writeFiles(root, {
        "package.json": '{"name":"themed-app","version":"1.0.0"}\n',
        "src/styles/theme.css": ":host { --from-alias: 1; }\n",
        "src/themed.wc.tsx": themedComponent("@/styles/theme.css?inline"),
      })
      const alias: HostPlugin = {
        name: "alias",
        resolveId: (id) => (id.startsWith("@/") ? join(root, "src", id.slice(2)) : null),
      }

      const code = await bundleCode(bundler, join(root, "src", "themed.wc.tsx"), {}, [alias])

      expect(code).toContain("--from-alias: 1")
    })

    it.each(bundlers)(
      "rebuilds when an imported CSS file changes in %s",
      async (bundler) => {
        outDir = await mkdtemp(join(tmpdir(), "naos-unplugin-watch-"))
        const root = outDir
        await writeFiles(root, {
          "package.json": '{"name":"themed-app","version":"1.0.0"}\n',
          "src/theme.css": ":host { --before: 1; }\n",
          "src/themed.wc.tsx": themedComponent("./theme.css?inline"),
        })
        const outfile = join(root, "dist", "out.js")
        const options = {
          external: (id: string) => id.startsWith("@naos-ui/"),
          input: join(root, "src", "themed.wc.tsx"),
          output: { file: outfile },
        }
        const watcher =
          bundler === "rollup"
            ? rollupWatch({ ...options, plugins: [naosPlugin.rollup()] })
            : rolldownWatch({ ...options, plugins: [naosPlugin.rolldown()] })
        try {
          const output = () => readFile(outfile, "utf8").catch(() => "")
          await vi.waitFor(
            async () => expect(await output()).toContain("--before: 1"),
            WATCH_TIMEOUT,
          )
          // Written again on each try: a watcher may start after the first build.
          await vi.waitFor(async () => {
            await writeFile(join(root, "src", "theme.css"), ":host { --after: 1; }\n")
            await new Promise((settle) => setTimeout(settle, 250))
            expect(await output()).toContain("--after: 1")
          }, WATCH_TIMEOUT)
        } finally {
          await watcher.close()
        }
      },
      30_000,
    )
  })

  it("writes element declarations next to components when dts is on", async () => {
    outDir = await mkdtemp(join(tmpdir(), "naos-unplugin-dts-"))
    await writeFiles(outDir, {
      "package.json": '{"name":"dts-app","version":"1.0.0","naos":{"tagPrefix":"app"}}\n',
      "src/greeting.wc.tsx": `import { event } from "@naos-ui/core"

export function Greeting({ name = "Naos" }: { name?: string } = {}) {
  const greet = event<string>("greet")
  return <button onClick={() => greet.emit(name)}>{name}</button>
}
`,
    })
    const component = join(outDir, "src", "greeting.wc.tsx")

    await bundle("rollup", component)
    await expect(readFile(`${component}.d.ts`, "utf8")).rejects.toThrow(/ENOENT/)

    await bundle("rollup", component, { dts: true })
    const declaration = await readFile(`${component}.d.ts`, "utf8")
    expect(declaration).toContain('"app-greeting": ')
    expect(declaration).toContain("name: string;")
    expect(declaration).toContain('"greet": CustomEvent<string>;')
  })

  it("caches package.json lookups across transforms and clears on buildStart or package.json watchChange", async () => {
    outDir = await mkdtemp(join(tmpdir(), "naos-unplugin-pkg-cache-"))
    const packageJsonPath = join(outDir, "package.json")
    const componentA = join(outDir, "src", "alpha.wc.tsx")
    const componentB = join(outDir, "src", "beta.wc.tsx")
    await writeFiles(outDir, {
      "package.json": '{"name":"cache-app","version":"1.0.0","naos":{"tagPrefix":"first"}}\n',
      "src/alpha.wc.tsx": "export function Alpha() { return <p>a</p> }\n",
      "src/beta.wc.tsx": "export function Beta() { return <p>b</p> }\n",
    })

    const raw = naosUnpluginFactory({}, { framework: "rollup" } as never)
    const plugin = Array.isArray(raw) ? raw[0] : raw
    const transform =
      typeof plugin?.transform === "function" ? plugin.transform : plugin?.transform?.handler
    const buildStart = plugin?.buildStart
    const watchChange = plugin?.watchChange
    if (
      typeof transform !== "function" ||
      typeof buildStart !== "function" ||
      typeof watchChange !== "function"
    ) {
      throw new Error("Expected transform, buildStart, and watchChange hooks")
    }

    const runTransform = async (file: string) => {
      const result = await transform.call({} as never, await readFile(file, "utf8"), file)
      return result && typeof result === "object" ? result.code : ""
    }

    expect(await runTransform(componentA)).toContain('"first-alpha"')
    // Mutating package.json without invalidating keeps the cached prefix.
    await writeFile(
      packageJsonPath,
      '{"name":"cache-app","version":"1.0.0","naos":{"tagPrefix":"second"}}\n',
    )
    expect(await runTransform(componentB)).toContain('"first-beta"')

    // buildStart clears the cache.
    await buildStart.call({} as never)
    expect(await runTransform(componentB)).toContain('"second-beta"')

    // watchChange on package.json clears the cache.
    await writeFile(
      packageJsonPath,
      '{"name":"cache-app","version":"1.0.0","naos":{"tagPrefix":"third"}}\n',
    )
    await watchChange.call({} as never, packageJsonPath, { event: "update" })
    expect(await runTransform(componentA)).toContain('"third-alpha"')
  })

  it("defaults sourcemap to true and skips source map generation when sourcemap is false", async () => {
    const source = readFileSync(counterEntry, "utf8")
    const runTransform = async (options?: Parameters<typeof naosUnpluginFactory>[0]) => {
      const raw = naosUnpluginFactory(options, { framework: "rollup" } as never)
      const plugin = Array.isArray(raw) ? raw[0] : raw
      const transform =
        typeof plugin?.transform === "function" ? plugin.transform : plugin?.transform?.handler
      if (typeof transform !== "function") throw new Error("Expected transform hook")
      return transform.call({} as never, source, counterEntry)
    }

    const withDefault = await runTransform()
    const withTrue = await runTransform({ sourcemap: true })
    const withFalse = await runTransform({ sourcemap: false })

    expect(withDefault && typeof withDefault === "object" ? withDefault.map : null).toMatchObject({
      version: 3,
    })
    expect(withTrue && typeof withTrue === "object" ? withTrue.map : null).toMatchObject({
      version: 3,
    })
    expect(withFalse && typeof withFalse === "object" ? withFalse.map : undefined).toBeNull()
    expect(withFalse && typeof withFalse === "object" ? withFalse.code : "").toBe(
      withDefault && typeof withDefault === "object" ? withDefault.code : "",
    )
  })
})
