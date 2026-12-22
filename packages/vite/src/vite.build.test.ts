import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"

import { build, type Rollup } from "vite"
import { afterEach, describe, expect, it, vi } from "vitest"

import { naos } from "./vite.js"

let root: string | null = null

afterEach(async () => {
  vi.unstubAllEnvs()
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

function component(name: string, cssImport: string): string {
  return `import css from "${cssImport}"

export const options = { styles: [css] }

export function ${name}() {
  return <p part="body">${name}</p>
}
`
}

async function buildFixture(
  entry: string,
  options: { sourcemap?: boolean | "inline" | "hidden" } = {},
): Promise<{ assets: Map<string, string>; code: string; warnings: string[] }> {
  if (!root) throw new Error("Missing fixture root.")
  const warnings: string[] = []
  const result = await build({
    build: {
      lib: { entry: join(root, entry), formats: ["es"] },
      minify: false,
      rollupOptions: {
        external: (id) => id.startsWith("@naos-ui/"),
        onwarn(warning) {
          warnings.push(warning.message)
        },
      },
      sourcemap: options.sourcemap,
      write: false,
    },
    configFile: false,
    logLevel: "silent",
    plugins: [naos()],
    resolve: { alias: { "@": join(root, "src") } },
    root,
  })
  const outputs = (Array.isArray(result) ? result : [result]) as Rollup.RollupOutput[]
  const assets = new Map<string, string>()
  let code = ""
  for (const output of outputs.flatMap((entry) => entry.output)) {
    if (output.type === "asset") assets.set(output.fileName, String(output.source))
    else code += output.code
  }
  return { assets, code, warnings }
}

describe("naos in a Vite build", () => {
  it("records DSD metadata for components while bundling ?inline CSS from aliases and packages", async () => {
    root = await mkdtemp(join(tmpdir(), "naos-vite-build-"))
    await writeFiles(root, {
      "package.json": '{"name":"@fixture/cards","version":"1.0.0","type":"module"}\n',
      "node_modules/@fixture/theme/package.json": '{"name":"@fixture/theme","version":"1.0.0"}\n',
      "node_modules/@fixture/theme/panel.css": ":host { --from-package: 1; }\n",
      "src/styles/card.css": ":host { --from-alias: 1; }\n",
      "src/components/x-card.wc.tsx": component("XCard", "@/styles/card.css?inline"),
      "src/components/x-panel.wc.tsx": component("XPanel", "@fixture/theme/panel.css?inline"),
      "src/main.ts":
        'export * from "./components/x-card.wc"\nexport * from "./components/x-panel.wc"\n',
    })

    const { assets, code, warnings } = await buildFixture("src/main.ts")

    expect(warnings.filter((message) => message.includes("Naos"))).toEqual([])
    expect(code).toContain("--from-alias")
    expect(code).toContain("--from-package")
    const manifest = JSON.parse(assets.get("naos-manifest.json") ?? "null") as {
      components: { exportName: string; shadow: boolean; usesDeclarativeShadowDom: boolean }[]
    }
    expect(
      manifest.components.map(({ exportName, shadow, usesDeclarativeShadowDom }) => [
        exportName,
        shadow,
        usesDeclarativeShadowDom,
      ]),
    ).toEqual([
      ["XCard", true, true],
      ["XPanel", true, true],
    ])
  })

  it("leaves ?raw and ?url imports of component files to Vite", async () => {
    root = await mkdtemp(join(tmpdir(), "naos-vite-build-"))
    const source = component("XCard", "./x-card.css?inline")
    await writeFiles(root, {
      "package.json": '{"name":"@fixture/cards","version":"1.0.0","type":"module"}\n',
      "src/x-card.css": ":host { display: block; }\n",
      "src/x-card.wc.tsx": source,
      "src/main.ts":
        'import source from "./x-card.wc.tsx?raw"\nimport href from "./x-card.wc.tsx?url"\nexport { href, source }\n',
    })

    const { code } = await buildFixture("src/main.ts")

    expect(code).toContain(JSON.stringify(source).slice(1, 40))
    expect(code).not.toContain("defineComponent")
  })

  it("emits source maps only when Vite build.sourcemap is enabled", async () => {
    root = await mkdtemp(join(tmpdir(), "naos-vite-sourcemap-"))
    await writeFiles(root, {
      "package.json": '{"name":"@fixture/cards","version":"1.0.0","type":"module"}\n',
      "src/x-card.css": ":host { display: block; }\n",
      "src/x-card.wc.tsx": component("XCard", "./x-card.css?inline"),
      "src/main.ts": 'export * from "./x-card.wc"\n',
    })

    const withoutMap = await buildFixture("src/main.ts", { sourcemap: false })
    expect([...withoutMap.assets.keys()].some((file) => file.endsWith(".map"))).toBe(false)

    const withMap = await buildFixture("src/main.ts", { sourcemap: true })
    const mapAsset = [...withMap.assets.entries()].find(([file]) => file.endsWith(".map"))
    expect(mapAsset).toBeDefined()
    const parsedMap = JSON.parse(mapAsset?.[1] ?? "{}") as { sources?: string[] }
    expect(parsedMap.sources?.some((source) => source.endsWith("x-card.wc.tsx"))).toBe(true)
  })

  it("eliminates dev code and minifies ?inline CSS in production app builds while keeping auto mode for lib builds", async () => {
    root = await mkdtemp(join(tmpdir(), "naos-vite-prod-mode-"))
    await writeFiles(root, {
      "package.json": '{"name":"@fixture/cards","version":"1.0.0","type":"module"}\n',
      "src/list.css":
        "/* card comment */\n:host {\n  display: block;\n  --gap: 1rem;\n}\n::part(item) {\n  color: red;\n}\n",
      "src/list.wc.tsx": `import { For, inspect, state } from "@naos-ui/core"
import css from "./list.css?inline"

export const options = { styles: [css] }

export function ItemList() {
  const items = state([{ id: "a", label: "Alpha" }])
  inspect(items())
  return (
    <ul>
      <For each={items()}>{(item) => <li key={item.id} part="item">{item.label}</li>}</For>
    </ul>
  )
}
`,
      "src/main.ts": 'import "./list.wc"\n',
    })

    // Production app build (not build.lib): mode defaults to "production" and CSS minifies.
    const appResult = await build({
      build: {
        minify: true,
        rollupOptions: {
          external: (id) => id.startsWith("@naos-ui/"),
          input: join(root, "src/main.ts"),
        },
        write: false,
      },
      configFile: false,
      logLevel: "silent",
      plugins: [naos()],
      root,
    })
    const appOutputs = (Array.isArray(appResult) ? appResult : [appResult]) as Rollup.RollupOutput[]
    const appCode = appOutputs
      .flatMap((entry) => entry.output)
      .filter((entry) => entry.type === "chunk")
      .map((entry) => entry.code)
      .join("\n")

    expect(appCode).not.toContain("#isDevelopment")
    expect(appCode).not.toContain("warnDuplicateKey")
    expect(appCode).not.toContain("console.debug")
    expect(appCode).not.toContain("card comment")
    expect(appCode).toContain(":host{")
    expect(appCode).toContain("::part(item)")

    // Library build (build.lib): mode defaults to "auto" so Vite's build mode /
    // consumer define controls whether dev branches survive or tree-shake.
    const libDevResult = await build({
      build: {
        lib: { entry: join(root, "src/main.ts"), formats: ["es"] },
        minify: false,
        rollupOptions: { external: (id) => id.startsWith("@naos-ui/") },
        write: false,
      },
      configFile: false,
      logLevel: "silent",
      mode: "development",
      plugins: [naos()],
      root,
    })
    const libDevCode = (
      (Array.isArray(libDevResult) ? libDevResult : [libDevResult]) as Rollup.RollupOutput[]
    )
      .flatMap((entry) => entry.output)
      .filter((entry) => entry.type === "chunk")
      .map((entry) => entry.code)
      .join("\n")
    expect(libDevCode).not.toContain("#isDevelopment")
    expect(libDevCode).toContain("console.debug")
    expect(libDevCode).toContain("warnDuplicateKey")

    vi.stubEnv("NODE_ENV", "production")
    const libProdResult = await build({
      build: {
        lib: { entry: join(root, "src/main.ts"), formats: ["es"] },
        minify: true,
        rollupOptions: { external: (id) => id.startsWith("@naos-ui/") },
        write: false,
      },
      configFile: false,
      logLevel: "silent",
      mode: "production",
      plugins: [naos()],
      root,
    })
    const libProdCode = (
      (Array.isArray(libProdResult) ? libProdResult : [libProdResult]) as Rollup.RollupOutput[]
    )
      .flatMap((entry) => entry.output)
      .filter((entry) => entry.type === "chunk")
      .map((entry) => entry.code)
      .join("\n")
    expect(libProdCode).not.toContain("#isDevelopment")
    expect(libProdCode).not.toContain("console.debug")
    expect(libProdCode).not.toContain("warnDuplicateKey")
  })
})
