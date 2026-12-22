import { readFileSync } from "node:fs"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

import { rspack } from "@rspack/core"
import { build as esbuildBuild, context as esbuildContext } from "esbuild"
import { rollup } from "rollup"
import { afterEach, describe, expect, it, vi } from "vitest"
import webpack from "webpack"

import { naosPlugin, naosUnpluginFactory } from "./index.js"
import { minifyCssFallback } from "./minify-css.js"

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..")
const counterEntry = join(repoRoot, "examples", "counter", "src", "counter.wc.tsx")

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

async function rollupCode(
  input: string,
  options: Parameters<typeof naosPlugin.rollup>[0] = {},
  plugins: import("rollup").Plugin[] = [],
): Promise<string> {
  const bundle = await rollup({
    external: (id) => id.startsWith("@naos-ui/"),
    input,
    plugins: [naosPlugin.rollup(options), ...plugins],
  })
  try {
    const { output } = await bundle.generate({ format: "esm" })
    const chunk = output.find((entry) => entry.type === "chunk")
    if (chunk?.type !== "chunk") throw new Error("Rollup produced no chunk output.")
    return chunk.code
  } finally {
    await bundle.close()
  }
}

async function webpackCode(
  entry: string,
  options: Parameters<typeof naosPlugin.webpack>[0] = {},
  mode: "development" | "production" | "none" = "development",
): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "naos-unplugin-webpack-"))
  try {
    const compiler = webpack({
      devtool: false,
      entry,
      experiments: { outputModule: true },
      externals: [/^@naos-ui\//],
      externalsType: "module",
      mode,
      optimization: { minimize: false },
      output: { filename: "out.mjs", module: true, path: dir },
      plugins: [naosPlugin.webpack(options)],
    })
    const stats = await new Promise<import("webpack").Stats>((resolvePromise, reject) => {
      compiler.run((error, result) => {
        compiler.close((closeError) => {
          if (error || closeError) {
            reject(error ?? closeError)
            return
          }
          if (!result) {
            reject(new Error("webpack returned no stats."))
            return
          }
          resolvePromise(result)
        })
      })
    })
    if (stats.hasErrors()) {
      throw new Error(stats.toString({ all: false, errors: true }))
    }
    return await readFile(join(dir, "out.mjs"), "utf8")
  } finally {
    await rm(dir, { force: true, recursive: true })
  }
}

async function rspackCode(
  entry: string,
  options: Parameters<typeof naosPlugin.rspack>[0] = {},
  mode: "development" | "production" | "none" = "development",
): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "naos-unplugin-rspack-"))
  try {
    const compiler = rspack({
      devtool: false,
      entry,
      externals: [/^@naos-ui\//],
      externalsType: "module",
      mode,
      optimization: { minimize: false },
      output: { filename: "out.mjs", module: true, path: dir },
      plugins: [naosPlugin.rspack(options)],
    })
    const stats = await new Promise<import("@rspack/core").Stats>((resolvePromise, reject) => {
      compiler.run((error, result) => {
        compiler.close((closeError) => {
          if (error || closeError) {
            reject(error ?? closeError)
            return
          }
          if (!result) {
            reject(new Error("Rspack returned no stats."))
            return
          }
          resolvePromise(result)
        })
      })
    })
    if (stats.hasErrors()) {
      throw new Error(stats.toString({ all: false, errors: true }))
    }
    return await readFile(join(dir, "out.mjs"), "utf8")
  } finally {
    await rm(dir, { force: true, recursive: true })
  }
}

/** Detects which compile mode produced `output` from hydration codegen. */
function compiledMode(output: string): "development" | "production" | "auto" {
  expect(output).not.toContain("#isDevelopment")
  if (output.includes("import.meta.env")) {
    return "auto"
  }
  return output.includes("#remount()") ? "production" : "development"
}

function assertCompiledCounter(output: string) {
  expect(output).toMatch(/(?:__naos)?[Dd]efineComponent\)?\("demo-counter"/)
  expect(output).toMatch(/(?:__naos)?[Ee]mitter\)?\(/)
  expect(output).toContain("data-count")
  // The ?inline CSS import is inlined as a string for the shared stylesheet.
  expect(output).toContain("--naos-control-border")
}

describe("naosPlugin", () => {
  it("builds the counter component with esbuild", async () => {
    outDir = await mkdtemp(join(tmpdir(), "naos-unplugin-esbuild-"))
    const outfile = join(outDir, "counter.js")

    await esbuildBuild({
      bundle: true,
      entryPoints: [counterEntry],
      external: ["@naos-ui/*"],
      format: "esm",
      outfile,
      plugins: [naosPlugin.esbuild()],
    })

    assertCompiledCounter(await readFile(outfile, "utf8"))
  })

  it("builds the counter component with Rollup", async () => {
    outDir = await mkdtemp(join(tmpdir(), "naos-unplugin-rollup-"))

    const bundle = await rollup({
      external: (id) => id.startsWith("@naos-ui/"),
      input: counterEntry,
      plugins: [naosPlugin.rollup()],
    })
    try {
      const { output } = await bundle.generate({ format: "esm" })
      const chunk = output.find((entry) => entry.type === "chunk")
      if (chunk?.type !== "chunk") {
        throw new Error("Rollup produced no chunk output.")
      }
      assertCompiledCounter(chunk.code)
    } finally {
      await bundle.close()
    }
  })

  it("builds the counter component with webpack", async () => {
    assertCompiledCounter(await webpackCode(counterEntry))
  })

  it("builds the counter component with Rspack", async () => {
    assertCompiledCounter(await rspackCode(counterEntry))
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
    const code = await rollupCode(join(outDir, "src", "field.wc.tsx"))
    expect(code).not.toContain("HTMLInputElement")
    // Types are erased in place, so the spacing they leave behind stays.
    expect(code).toMatch(/querySelector\s*\("input"\)\s*\.focus\(\)/)
  })

  it("surfaces compiler diagnostics with code frames", async () => {
    await expect(
      rollup({
        input: "broken.wc.tsx",
        plugins: [
          {
            name: "virtual-broken",
            resolveId: (id) => (id === "broken.wc.tsx" ? id : null),
            load: (id) =>
              id === "broken.wc.tsx"
                ? "export function Broken() {\n  return <p>{flag ? <b>yes</b> : <i>no</i>}</p>\n}\n"
                : null,
          },
          naosPlugin.rollup(),
        ],
      }),
    ).rejects.toThrow(
      /NAOS_UNSUPPORTED_CONDITIONAL_JSX\] broken\.wc\.tsx:2:14: .* See https:\/\/github\.com\/sebastian-software\/naos-ui\/blob\/main\/docs\/compiler-diagnostics\.md#naos_unsupported_conditional_jsx/,
    )
  })

  it("leaves ?raw and ?url imports of component files untouched", async () => {
    const source = await readFile(counterEntry, "utf8")
    const assetIds = new Set(["virtual:counter.wc.tsx?raw", "virtual:counter.wc.tsx?url"])
    const bundle = await rollup({
      input: "entry.js",
      plugins: [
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
        naosPlugin.rollup(),
      ],
    })
    try {
      const { output } = await bundle.generate({ format: "esm" })
      const chunk = output.find((entry) => entry.type === "chunk")
      if (chunk?.type !== "chunk") throw new Error("Rollup produced no chunk output.")
      expect(chunk.code).not.toMatch(/[Dd]efineComponent\(/)
      // Both string modules were bundled, not left external.
      expect(chunk.code).toContain("counter.wc.css?inline")
      expect(chunk.imports).toEqual([])
    } finally {
      await bundle.close()
    }
  })

  it("lets a later esbuild loader handle ?raw imports of component files", async () => {
    outDir = await mkdtemp(join(tmpdir(), "naos-unplugin-esbuild-raw-"))
    const entry = join(outDir, "entry.js")
    const outfile = join(outDir, "out.js")
    const source = await readFile(counterEntry, "utf8")
    await writeFile(
      entry,
      `import source from ${JSON.stringify(`${counterEntry}?raw`)}\nexport { source }\n`,
    )

    await esbuildBuild({
      bundle: true,
      entryPoints: [entry],
      format: "esm",
      outfile,
      plugins: [
        naosPlugin.esbuild(),
        {
          name: "raw-loader",
          setup(build) {
            build.onResolve({ filter: /\?raw$/ }, (args) => ({
              path: args.path.slice(0, -"?raw".length),
              suffix: "?raw",
            }))
            build.onLoad({ filter: /\.wc\.tsx$/ }, (args) =>
              args.suffix === "?raw"
                ? { contents: `export default ${JSON.stringify(source)}`, loader: "js" }
                : undefined,
            )
          },
        },
      ],
    })

    const output = await readFile(outfile, "utf8")
    expect(output).toContain("counter.wc.css?inline")
    expect(output).not.toMatch(/[Dd]efineComponent\(/)
  })

  it("leaves non-component modules untouched", async () => {
    outDir = await mkdtemp(join(tmpdir(), "naos-unplugin-plain-"))
    const outfile = join(outDir, "plain.js")

    await esbuildBuild({
      bundle: true,
      entryPoints: [join(repoRoot, "packages", "unplugin", "src", "fixtures", "plain.ts")],
      format: "esm",
      outfile,
      plugins: [naosPlugin.esbuild()],
    })

    expect(await readFile(outfile, "utf8")).toContain("plain module")
  })

  describe("development mode", () => {
    it("builds production code without #isDevelopment when esbuild minifies", async () => {
      outDir = await mkdtemp(join(tmpdir(), "naos-unplugin-esbuild-prod-"))
      const outfile = join(outDir, "counter.js")

      await esbuildBuild({
        bundle: true,
        entryPoints: [counterEntry],
        external: ["@naos-ui/*"],
        format: "esm",
        minify: true,
        outfile,
        plugins: [naosPlugin.esbuild()],
      })

      const output = await readFile(outfile, "utf8")
      expect(output).not.toContain("import.meta.env")
      expect(output).not.toContain("#isDevelopment")
      // Production hydration catches and remounts directly without a dev throw branch.
      expect(output).toMatch(/catch\{this\.#\w+\(\)\}/)
      expect(output).not.toMatch(/catch\(\w+\)\{if\(/)
    })

    it("follows esbuild's process.env.NODE_ENV define", async () => {
      outDir = await mkdtemp(join(tmpdir(), "naos-unplugin-esbuild-define-"))
      const outfile = join(outDir, "counter.js")

      await esbuildBuild({
        bundle: true,
        define: { "process.env.NODE_ENV": '"production"' },
        entryPoints: [counterEntry],
        external: ["@naos-ui/*"],
        format: "esm",
        outfile,
        plugins: [naosPlugin.esbuild()],
      })

      expect(compiledMode(await readFile(outfile, "utf8"))).toBe("production")
    })

    it("accepts any quoting of esbuild's NODE_ENV define", async () => {
      outDir = await mkdtemp(join(tmpdir(), "naos-unplugin-esbuild-quote-"))
      const outfile = join(outDir, "counter.js")

      await esbuildBuild({
        bundle: true,
        define: { "process.env.NODE_ENV": "'production'" },
        entryPoints: [counterEntry],
        external: ["@naos-ui/*"],
        format: "esm",
        outfile,
        plugins: [naosPlugin.esbuild()],
      })

      expect(compiledMode(await readFile(outfile, "utf8"))).toBe("production")
    })

    it("follows each esbuild build when one plugin instance serves several", async () => {
      outDir = await mkdtemp(join(tmpdir(), "naos-unplugin-esbuild-shared-"))
      vi.stubEnv("NODE_ENV", "production")
      const plugin = naosPlugin.esbuild()
      const common = {
        bundle: true,
        entryPoints: [counterEntry],
        external: ["@naos-ui/*"],
        format: "esm" as const,
        plugins: [plugin],
        write: false,
      }
      const production = await esbuildContext({
        ...common,
        minifyIdentifiers: true,
        minifySyntax: true,
        minifyWhitespace: true,
      })
      // Unminified esbuild builds define NODE_ENV as development, whatever
      // the build script's own environment says.
      const development = await esbuildContext(common)
      try {
        const [productionResult, developmentResult] = [
          await production.rebuild(),
          await development.rebuild(),
        ]
        const prodOutput = productionResult.outputFiles?.[0]?.text ?? ""
        expect(prodOutput).toMatch(/catch\{this\.#\w+\(\)\}/)
        expect(prodOutput).not.toContain("import.meta.env")
        expect(compiledMode(developmentResult.outputFiles?.[0]?.text ?? "")).toBe("development")
      } finally {
        await production.dispose()
        await development.dispose()
      }
    })

    it("leaves non-browser esbuild builds to NODE_ENV", async () => {
      outDir = await mkdtemp(join(tmpdir(), "naos-unplugin-esbuild-neutral-"))
      vi.stubEnv("NODE_ENV", "production")
      const build = async (platform: "neutral" | "node") => {
        const result = await esbuildBuild({
          bundle: true,
          entryPoints: [counterEntry],
          external: ["@naos-ui/*"],
          format: "esm",
          platform,
          plugins: [naosPlugin.esbuild()],
          write: false,
        })
        return compiledMode(result.outputFiles[0]?.text ?? "")
      }

      expect(await build("neutral")).toBe("production")
      expect(await build("node")).toBe("production")
    })

    it("treats webpack's unset mode as production", async () => {
      vi.stubEnv("NODE_ENV", "development")
      const plugin = naosUnpluginFactory(undefined, { framework: "webpack" } as never)
      const transform = (Array.isArray(plugin) ? plugin[0] : plugin)?.transform
      const handler = typeof transform === "function" ? transform : transform?.handler
      if (typeof handler !== "function") throw new Error("Expected transform hook")
      const transformWithMode = async (mode: string | undefined) => {
        const context = {
          getNativeBuildContext: () => ({ compiler: { options: { mode } }, framework: "webpack" }),
        }
        const result = await handler.call(
          context as never,
          readFileSync(counterEntry, "utf8"),
          counterEntry,
        )
        const code = result && typeof result === "object" ? result.code : undefined
        if (typeof code !== "string") throw new Error("Expected transformed code")
        return compiledMode(code)
      }

      expect(await transformWithMode(undefined)).toBe("production")
      expect(await transformWithMode("production")).toBe("production")
      expect(await transformWithMode("development")).toBe("development")
      // `none` leaves the decision to NODE_ENV.
      expect(await transformWithMode("none")).toBe("development")
    })

    it("follows webpack and Rspack build modes", async () => {
      vi.stubEnv("NODE_ENV", "development")
      expect(compiledMode(await webpackCode(counterEntry, {}, "production"))).toBe("production")
      expect(compiledMode(await webpackCode(counterEntry, {}, "development"))).toBe("development")
      expect(compiledMode(await rspackCode(counterEntry, {}, "production"))).toBe("production")
      expect(compiledMode(await rspackCode(counterEntry, {}, "development"))).toBe("development")
    })

    it("reads NODE_ENV for Rollup", async () => {
      vi.stubEnv("NODE_ENV", "production")
      expect(compiledMode(await rollupCode(counterEntry))).toBe("production")
      vi.stubEnv("NODE_ENV", "development")
      expect(compiledMode(await rollupCode(counterEntry))).toBe("development")
    })

    it("lets mode and dev options override the environment", async () => {
      vi.stubEnv("NODE_ENV", "production")
      expect(compiledMode(await rollupCode(counterEntry, { dev: true }))).toBe("development")
      expect(compiledMode(await rollupCode(counterEntry, { mode: "auto" }))).toBe("auto")
      expect(
        compiledMode(await rollupCode(counterEntry, { dev: false, mode: "development" })),
      ).toBe("development")
    })

    it("keeps reading import.meta.env under Vite unless mode or dev is set", async () => {
      const viteTransform = async (options?: Parameters<typeof naosPlugin.vite>[0]) => {
        const plugin = naosPlugin.vite(options)
        const hook = (Array.isArray(plugin) ? plugin[0] : plugin)?.transform
        const handler = typeof hook === "function" ? hook : hook?.handler
        if (typeof handler !== "function") throw new Error("Expected transform hook")
        const result = await handler.call(
          {} as never,
          readFileSync(counterEntry, "utf8"),
          counterEntry,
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

    it("eliminates warnDuplicateKey, inspect, and #isDevelopment and minifies ?inline CSS across production bundlers", async () => {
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

      const assertProdDceAndMinifiedCss = (bundleCode: string, label: string) => {
        expect(bundleCode, `${label}: #isDevelopment`).not.toContain("#isDevelopment")
        expect(bundleCode, `${label}: warnDuplicateKey`).not.toContain("warnDuplicateKey")
        expect(bundleCode, `${label}: console.debug`).not.toContain("console.debug")
        expect(bundleCode, `${label}: import.meta.env`).not.toContain("import.meta.env")
        expect(bundleCode, `${label}: CSS comment stripped`).not.toContain(
          "Shadow DOM component stylesheet",
        )
        expect(bundleCode, `${label}: :host minified`).toContain(":host{")
        expect(bundleCode, `${label}: ::part preserved`).toContain("::part(label)")
        expect(bundleCode, `${label}: ::slotted preserved`).toContain("::slotted(span)")
        expect(bundleCode, `${label}: @starting-style preserved`).toContain("@starting-style")
        expect(bundleCode, `${label}: custom prop preserved`).toContain("--naos-gap")
        expect(bundleCode, `${label}: calc preserved`).toContain("calc(var(--naos-gap) - 4px)")
      }

      // esbuild (minified production build)
      const esbResult = await esbuildBuild({
        bundle: true,
        entryPoints: [entry],
        external: ["@naos-ui/*"],
        format: "esm",
        minify: true,
        plugins: [naosPlugin.esbuild()],
        write: false,
      })
      assertProdDceAndMinifiedCss(esbResult.outputFiles[0]?.text ?? "", "esbuild")

      // Rollup (production via NODE_ENV)
      vi.stubEnv("NODE_ENV", "production")
      assertProdDceAndMinifiedCss(await rollupCode(entry), "rollup")

      // webpack (production mode)
      vi.stubEnv("NODE_ENV", "development")
      assertProdDceAndMinifiedCss(await webpackCode(entry, {}, "production"), "webpack")

      // Rspack (production mode)
      assertProdDceAndMinifiedCss(await rspackCode(entry, {}, "production"), "rspack")

      // Explicit minifyCss: false keeps comments/whitespace in production mode
      const unminified = await rollupCode(entry, { minifyCss: false, mode: "production" })
      expect(unminified).toContain("Shadow DOM component stylesheet")
      expect(unminified).not.toContain("warnDuplicateKey")
    })

    it("fallback CSS minifier preserves Shadow DOM selectors, calc(), nesting, strings, and url()", () => {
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
      const minified = minifyCssFallback(input)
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

    it("resolves package specifiers through esbuild", async () => {
      outDir = await mkdtemp(join(tmpdir(), "naos-unplugin-esbuild-pkg-"))
      await writeFiles(outDir, {
        "node_modules/some-theme/package.json": '{"name":"some-theme","version":"1.0.0"}\n',
        "node_modules/some-theme/theme.css": ":host { --from-package: 1; }\n",
        "package.json": '{"name":"themed-app","version":"1.0.0"}\n',
        "src/themed.wc.tsx": themedComponent("some-theme/theme.css?inline"),
      })
      const outfile = join(outDir, "out.js")

      await esbuildBuild({
        bundle: true,
        entryPoints: [join(outDir, "src", "themed.wc.tsx")],
        external: ["@naos-ui/*"],
        format: "esm",
        outfile,
        plugins: [naosPlugin.esbuild()],
      })

      expect(await readFile(outfile, "utf8")).toContain("--from-package: 1")
    })

    it("leaves CSS from an esbuild plugin namespace to that plugin", async () => {
      outDir = await mkdtemp(join(tmpdir(), "naos-unplugin-esbuild-namespace-"))
      await writeFiles(outDir, {
        "package.json": '{"name":"themed-app","version":"1.0.0"}\n',
        "src/themed.wc.tsx": themedComponent("colors/theme.css?inline"),
      })
      const outfile = join(outDir, "out.js")

      await esbuildBuild({
        bundle: true,
        entryPoints: [join(outDir, "src", "themed.wc.tsx")],
        external: ["@naos-ui/*"],
        format: "esm",
        outfile,
        plugins: [
          naosPlugin.esbuild(),
          {
            name: "virtual-colors",
            setup(build) {
              build.onResolve({ filter: /^colors\/theme\.css(\?inline)?$/ }, (args) => ({
                namespace: "colors",
                path: args.path,
              }))
              build.onLoad({ filter: /.*/, namespace: "colors" }, () => ({
                contents: `export default ${JSON.stringify(":host { --from-namespace: 1; }")}`,
                loader: "js",
              }))
            },
          },
        ],
      })

      expect(await readFile(outfile, "utf8")).toContain("--from-namespace: 1")
    })

    it("leaves absolute paths in an esbuild plugin namespace to that plugin", async () => {
      outDir = await mkdtemp(join(tmpdir(), "naos-unplugin-esbuild-virtual-abs-"))
      await writeFiles(outDir, {
        "package.json": '{"name":"themed-app","version":"1.0.0"}\n',
        "src/themed.wc.tsx": themedComponent("colors/theme.css?inline"),
      })
      const outfile = join(outDir, "out.js")

      await esbuildBuild({
        bundle: true,
        entryPoints: [join(outDir, "src", "themed.wc.tsx")],
        external: ["@naos-ui/*"],
        format: "esm",
        outfile,
        plugins: [
          naosPlugin.esbuild(),
          {
            name: "virtual-colors",
            setup(build) {
              build.onResolve({ filter: /^colors\/theme\.css(\?inline)?$/ }, () => ({
                namespace: "colors",
                path: "/virtual/colors/theme.css",
                suffix: "?inline",
              }))
              build.onLoad({ filter: /.*/, namespace: "colors" }, () => ({
                contents: `export default ${JSON.stringify(":host { --from-virtual-abs: 1; }")}`,
                loader: "js",
              }))
            },
          },
        ],
      })

      expect(await readFile(outfile, "utf8")).toContain("--from-virtual-abs: 1")
    })

    it("leaves existing files in an esbuild plugin namespace to that plugin", async () => {
      outDir = await mkdtemp(join(tmpdir(), "naos-unplugin-esbuild-owned-file-"))
      const root = outDir
      await writeFiles(root, {
        "package.json": '{"name":"themed-app","version":"1.0.0"}\n',
        "src/styles/theme.css": ":host { --from-disk: 1; }\n",
        "src/themed.wc.tsx": themedComponent("colors/theme.css?inline"),
      })
      const outfile = join(root, "out.js")
      let ownerLoads = 0

      await esbuildBuild({
        bundle: true,
        entryPoints: [join(root, "src", "themed.wc.tsx")],
        external: ["@naos-ui/*"],
        format: "esm",
        outfile,
        plugins: [
          naosPlugin.esbuild(),
          {
            name: "themed-colors",
            setup(build) {
              build.onResolve({ filter: /^colors\/theme\.css(\?inline)?$/ }, () => ({
                namespace: "colors",
                path: join(root, "src", "styles", "theme.css"),
                suffix: "?inline",
              }))
              build.onLoad({ filter: /.*/, namespace: "colors" }, () => {
                ownerLoads += 1
                return {
                  contents: `export default ${JSON.stringify(":host { --from-owner: 1; }")}`,
                  loader: "js",
                }
              })
            },
          },
        ],
      })

      const output = await readFile(outfile, "utf8")
      expect(ownerLoads).toBe(1)
      expect(output).toContain("--from-owner: 1")
      expect(output).not.toContain("--from-disk")
    })

    it.each([
      ["keeps ?inline in the path", (path: string) => ({ path: `${path}?inline` })],
      ["splits ?inline into the suffix", (path: string) => ({ path, suffix: "?inline" })],
    ])(
      "loads CSS an earlier esbuild resolver puts in the file namespace (%s)",
      async (_label, result) => {
        outDir = await mkdtemp(join(tmpdir(), "naos-unplugin-esbuild-file-load-"))
        const root = outDir
        await writeFiles(root, {
          "package.json": '{"name":"themed-app","version":"1.0.0"}\n',
          "src/styles/theme.css": ":host { --from-earlier-resolver: 1; }\n",
          "src/themed.wc.tsx": themedComponent("@/styles/theme.css?inline"),
        })
        const outfile = join(root, "out.js")

        await esbuildBuild({
          bundle: true,
          entryPoints: [join(root, "src", "themed.wc.tsx")],
          external: ["@naos-ui/*"],
          format: "esm",
          outfile,
          plugins: [
            {
              name: "at-alias",
              setup(build) {
                build.onResolve({ filter: /^@\/.*\.css\?inline$/ }, (args) =>
                  result(join(root, "src", args.path.slice(2, -"?inline".length))),
                )
              },
            },
            naosPlugin.esbuild(),
          ],
        })

        expect(await readFile(outfile, "utf8")).toContain("--from-earlier-resolver: 1")
      },
    )

    it("resolves through esbuild resolvers that only handle file importers", async () => {
      outDir = await mkdtemp(join(tmpdir(), "naos-unplugin-esbuild-file-ns-"))
      const root = outDir
      await writeFiles(root, {
        "package.json": '{"name":"themed-app","version":"1.0.0"}\n',
        "src/styles/theme.css": ":host { --from-file-resolver: 1; }\n",
        "src/themed.wc.tsx": themedComponent("colors/theme.css?inline"),
      })
      const outfile = join(root, "out.js")

      await esbuildBuild({
        bundle: true,
        entryPoints: [join(root, "src", "themed.wc.tsx")],
        external: ["@naos-ui/*"],
        format: "esm",
        outfile,
        plugins: [
          naosPlugin.esbuild(),
          {
            name: "colors-alias",
            setup(build) {
              build.onResolve({ filter: /^colors\/theme\.css$/, namespace: "file" }, () => ({
                path: join(root, "src", "styles", "theme.css"),
              }))
            },
          },
        ],
      })

      expect(await readFile(outfile, "utf8")).toContain("--from-file-resolver: 1")
    })

    it("leaves Rollup virtual modules to their plugin", async () => {
      outDir = await mkdtemp(join(tmpdir(), "naos-unplugin-rollup-virtual-"))
      await writeFiles(outDir, {
        "package.json": '{"name":"themed-app","version":"1.0.0"}\n',
        "src/themed.wc.tsx": themedComponent("virtual:theme.css?inline"),
      })
      const virtual: import("rollup").Plugin = {
        name: "virtual-theme",
        resolveId: (id) => (id.startsWith("virtual:theme.css") ? `\0${id}` : null),
        load: (id) =>
          id.startsWith("\0virtual:theme.css")
            ? `export default ${JSON.stringify(":host { --from-virtual: 1; }")}`
            : null,
      }

      const code = await rollupCode(join(outDir, "src", "themed.wc.tsx"), {}, [virtual])

      expect(code).toContain("--from-virtual: 1")
    })

    it("resolves aliases through Rollup's resolver", async () => {
      outDir = await mkdtemp(join(tmpdir(), "naos-unplugin-rollup-alias-"))
      const root = outDir
      await writeFiles(root, {
        "package.json": '{"name":"themed-app","version":"1.0.0"}\n',
        "src/styles/theme.css": ":host { --from-alias: 1; }\n",
        "src/themed.wc.tsx": themedComponent("@/styles/theme.css?inline"),
      })
      const alias: import("rollup").Plugin = {
        name: "alias",
        resolveId: (id) => (id.startsWith("@/") ? join(root, "src", id.slice(2)) : null),
      }

      const code = await rollupCode(join(root, "src", "themed.wc.tsx"), {}, [alias])

      expect(code).toContain("--from-alias: 1")
    })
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

    await rollupCode(component)
    await expect(readFile(`${component}.d.ts`, "utf8")).rejects.toThrow(/ENOENT/)

    await rollupCode(component, { dts: true })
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
