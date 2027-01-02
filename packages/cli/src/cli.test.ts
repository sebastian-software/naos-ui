import { execFile } from "node:child_process"
import { existsSync } from "node:fs"
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { promisify } from "node:util"

import {
  NaosCompilerError,
  setNativeBindingsForTesting,
  type NativeBindings,
} from "@naos-ui/compiler"
import { afterEach, describe, expect, it } from "vitest"

import { runCli, type CliIo } from "./cli.js"

const nativeMetadata = {
  className: "CounterElement",
  exportName: "Counter",
  packageName: "@example/counter",
  packageVersion: "1.0.0",
  shadow: true,
  tagName: "example-counter-counter",
  tagPrefix: "example-counter",
}

async function createProjectRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "naos-cli-"))
  await writeFile(join(root, "package.json"), '{"name":"@example/counter","version":"1.0.0"}\n')
  return root
}

type NativeTransformResult = ReturnType<NativeBindings["transformComponent"]>

/** Installs mocked native bindings; `transform` can override the transform result. */
function mockNativeBindings(
  transform?: (
    request: Parameters<NativeBindings["transformComponent"]>[0],
  ) => Partial<NativeTransformResult>,
  coreVersion = "1.2.3",
): { transformCalls: () => number } {
  let transformCalls = 0
  setNativeBindingsForTesting({
    getNativeInfo: () => ({ coreVersion }),
    renderDeclarativeShadowDom: () => ({
      ...nativeMetadata,
      html: "<example-counter-counter></example-counter-counter>",
      templateHtml: "",
      usesDeclarativeShadowDom: true,
    }),
    transformComponent: (request) => {
      transformCalls += 1
      return {
        ...nativeMetadata,
        code: "compiled",
        define: true,
        formAssociated: false,
        hasChanged: true,
        styleImports: [],
        props: [],
        events: [],
        ...transform?.(request),
      }
    },
  })
  return { transformCalls: () => transformCalls }
}

async function readPackageVersion(relativePath: string): Promise<string> {
  const packageJson = JSON.parse(
    await readFile(new URL(relativePath, import.meta.url), "utf8"),
  ) as { version: string }
  return packageJson.version
}

function createIo(cwd?: string): CliIo & { stderrText(): string; stdoutText(): string } {
  let stdout = ""
  let stderr = ""
  return {
    cwd,
    stderr: {
      write(chunk: string) {
        stderr += chunk
      },
    },
    stderrText() {
      return stderr
    },
    stdout: {
      write(chunk: string) {
        stdout += chunk
      },
    },
    stdoutText() {
      return stdout
    },
  }
}

describe("@naos-ui/cli", () => {
  afterEach(() => {
    setNativeBindingsForTesting(null)
  })

  it("prints native info", async () => {
    setNativeBindingsForTesting({
      getNativeInfo: () => ({ coreVersion: "1.2.3" }),
      renderDeclarativeShadowDom: () => ({
        ...nativeMetadata,
        className: "CounterElement",
        html: "",
        shadow: true,
        tagName: "example-counter-counter",
        templateHtml: "",
        usesDeclarativeShadowDom: true,
      }),
      transformComponent: () => ({
        ...nativeMetadata,
        code: "",
        define: true,
        formAssociated: false,
        hasChanged: false,
        styleImports: [],
        props: [],
        events: [],
      }),
    })
    const io = createIo()

    await expect(runCli(["info"], io)).resolves.toBe(0)
    expect(JSON.parse(io.stdoutText())).toMatchObject({
      native: { coreVersion: "1.2.3" },
    })
  })

  it("prints compact native info with --json", async () => {
    setNativeBindingsForTesting({
      getNativeInfo: () => ({ coreVersion: "1.2.3" }),
      renderDeclarativeShadowDom: () => ({
        ...nativeMetadata,
        className: "CounterElement",
        html: "",
        shadow: true,
        tagName: "example-counter-counter",
        templateHtml: "",
        usesDeclarativeShadowDom: true,
      }),
      transformComponent: () => ({
        ...nativeMetadata,
        code: "",
        define: true,
        formAssociated: false,
        hasChanged: false,
        styleImports: [],
        props: [],
        events: [],
      }),
    })
    const io = createIo()

    await expect(runCli(["info", "--json"], io)).resolves.toBe(0)
    expect(io.stdoutText()).toBe(
      `${JSON.stringify({
        arch: process.arch,
        native: { coreVersion: "1.2.3" },
        node: process.versions.node,
        platform: process.platform,
      })}\n`,
    )
  })

  it("prints command help", async () => {
    const io = createIo()

    await expect(runCli(["compile", "--help"], io)).resolves.toBe(0)
    const output = io.stdoutText()
    expect(output).toContain("naos compile <input>")
    expect(output).toContain("--json")
    for (const description of [
      "Write JavaScript to a file.",
      "DOM construction backend (default: imperative).",
      "Print JavaScript to stdout. Cannot be combined with -o.",
      "Print a deterministic JSON summary. Requires -o.",
      "Pretty-print JSON output.",
      "Show this help.",
    ]) {
      expect(
        output.indexOf(description) - output.lastIndexOf("\n", output.indexOf(description)),
      ).toBe(31)
    }
    expect(io.stderrText()).toBe("")
  })

  it("compiles to stdout", async () => {
    const root = await createProjectRoot()
    try {
      await writeFile(join(root, "counter.wc.tsx"), "source")
      let domBackend: string | undefined
      let sourcemap: boolean | undefined
      setNativeBindingsForTesting({
        getNativeInfo: () => ({ coreVersion: "1.2.3" }),
        renderDeclarativeShadowDom: () => ({
          ...nativeMetadata,
          className: "CounterElement",
          html: "",
          shadow: true,
          tagName: "example-counter-counter",
          templateHtml: "",
          usesDeclarativeShadowDom: true,
        }),
        transformComponent: (request) => {
          domBackend = request.domBackend
          sourcemap = request.sourcemap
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
      const io = createIo(root)

      await expect(
        runCli(["compile", "counter.wc.tsx", "--dom-backend", "auto"], io),
      ).resolves.toBe(0)
      expect(io.stdoutText()).toBe(`compiled:${join(root, "counter.wc.tsx")}:source\n`)
      expect(domBackend).toBe("auto")
      expect(sourcemap).toBe(false)
    } finally {
      await rm(root, { force: true, recursive: true })
    }
  })

  it("writes compiled code and source maps to files", async () => {
    const root = await createProjectRoot()
    try {
      await writeFile(join(root, "counter.wc.tsx"), "source")
      let sourcemap: boolean | undefined
      setNativeBindingsForTesting({
        getNativeInfo: () => ({ coreVersion: "1.2.3" }),
        renderDeclarativeShadowDom: () => ({
          ...nativeMetadata,
          className: "CounterElement",
          html: "",
          shadow: true,
          tagName: "example-counter-counter",
          templateHtml: "",
          usesDeclarativeShadowDom: true,
        }),
        transformComponent: (request) => {
          sourcemap = request.sourcemap
          return {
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
          }
        },
      })
      const io = createIo(root)

      await expect(runCli(["compile", "counter.wc.tsx", "-o", "counter.js"], io)).resolves.toBe(0)
      expect(sourcemap).toBe(true)
      expect(await readFile(join(root, "counter.js"), "utf8")).toBe(
        "compiled\n//# sourceMappingURL=counter.js.map\n",
      )
      expect(JSON.parse(await readFile(join(root, "counter.js.map"), "utf8"))).toMatchObject({
        mappings: "AAAA",
        sourcesContent: ["source"],
        version: 3,
      })
    } finally {
      await rm(root, { force: true, recursive: true })
    }
  })

  it("writes compile JSON summaries when output is file-backed", async () => {
    const root = await createProjectRoot()
    try {
      await writeFile(join(root, "counter.wc.tsx"), "source")
      setNativeBindingsForTesting({
        getNativeInfo: () => ({ coreVersion: "1.2.3" }),
        renderDeclarativeShadowDom: () => ({
          ...nativeMetadata,
          className: "CounterElement",
          html: "",
          shadow: true,
          tagName: "example-counter-counter",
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
      const io = createIo(root)

      await expect(
        runCli(["compile", "counter.wc.tsx", "-o", "counter.js", "--json"], io),
      ).resolves.toBe(0)
      expect(JSON.parse(io.stdoutText())).toEqual({
        className: "CounterElement",
        command: "compile",
        hasChanged: true,
        input: join(root, "counter.wc.tsx"),
        map: join(root, "counter.js.map"),
        output: join(root, "counter.js"),
        package: {
          name: "@example/counter",
          tagPrefix: "example-counter",
          version: "1.0.0",
        },
        shadow: true,
        tagName: "example-counter-counter",
      })
      expect(io.stderrText()).toBe("")
    } finally {
      await rm(root, { force: true, recursive: true })
    }
  })

  it("prerenders with props and resolved inline styles", async () => {
    const root = await createProjectRoot()
    try {
      await writeFile(
        join(root, "counter.wc.tsx"),
        'import css from "./counter.css?inline";\nexport const options = { styles: [css] }',
      )
      await writeFile(join(root, "counter.css"), ":host { display: block; }\n")
      let propsJson: string | undefined
      let inlineStylesJson: string | undefined

      setNativeBindingsForTesting({
        getNativeInfo: () => ({ coreVersion: "1.2.3" }),
        renderDeclarativeShadowDom: (request) => {
          propsJson = request.propsJson
          inlineStylesJson = request.inlineStylesJson
          return {
            ...nativeMetadata,
            className: "CounterElement",
            html: "<example-counter-counter></example-counter-counter>",
            shadow: true,
            tagName: "example-counter-counter",
            templateHtml: '<template shadowrootmode="open"></template>',
            usesDeclarativeShadowDom: true,
          }
        },
        transformComponent: () => ({
          ...nativeMetadata,
          code: "",
          define: true,
          formAssociated: false,
          hasChanged: false,
          styleImports: [{ localName: "css", source: "./counter.css?inline" }],
          props: [],
          events: [],
        }),
      })
      const io = createIo(root)

      await expect(
        runCli(
          ["prerender", "counter.wc.tsx", "--props", '{"label":"Count"}', "-o", "counter.html"],
          io,
        ),
      ).resolves.toBe(0)
      expect(await readFile(join(root, "counter.html"), "utf8")).toBe(
        "<example-counter-counter></example-counter-counter>\n",
      )
      expect(propsJson).toBe('{"label":"Count"}')
      expect(inlineStylesJson).toBe('{"css":":host { display: block; }\\n"}')
    } finally {
      await rm(root, { force: true, recursive: true })
    }
  })

  it("extracts ?inline styles during prerender without calling transformComponent", async () => {
    const root = await createProjectRoot()
    try {
      await writeFile(
        join(root, "counter.wc.tsx"),
        'import css from "./counter.css?inline"\nexport const options = { styles: [css] }\n',
      )
      await writeFile(join(root, "counter.css"), ":host { color: green; }")
      let transformCalls = 0
      let inlineStylesJson: string | undefined

      setNativeBindingsForTesting({
        getNativeInfo: () => ({ coreVersion: "1.2.3" }),
        renderDeclarativeShadowDom: (request) => {
          inlineStylesJson = request.inlineStylesJson
          return {
            ...nativeMetadata,
            html: "<example-counter-counter></example-counter-counter>",
            templateHtml: '<template shadowrootmode="open"></template>',
            usesDeclarativeShadowDom: true,
          }
        },
        transformComponent: () => {
          transformCalls += 1
          throw new Error("prerender should not run transformComponent")
        },
      })

      const io = createIo(root)
      await expect(runCli(["prerender", "counter.wc.tsx"], io)).resolves.toBe(0)
      expect(transformCalls).toBe(0)
      expect(inlineStylesJson).toBe('{"css":":host { color: green; }"}')
    } finally {
      await rm(root, { force: true, recursive: true })
    }
  })

  it("compiles multiple files in parallel with --out-dir, --dts, and --json", async () => {
    const root = await createProjectRoot()
    try {
      await mkdir(join(root, "src", "nested"), { recursive: true })
      await writeFile(join(root, "src", "alpha.wc.tsx"), "alpha-source")
      await writeFile(join(root, "src", "nested", "beta.wc.tsx"), "beta-source")

      let asyncCalls = 0
      setNativeBindingsForTesting({
        getNativeInfo: () => ({ coreVersion: "1.2.3" }),
        renderDeclarativeShadowDom: () => ({
          ...nativeMetadata,
          html: "",
          templateHtml: "",
          usesDeclarativeShadowDom: true,
        }),
        transformComponent: () => {
          throw new Error("batch compile should use transformComponentAsync")
        },
        transformComponentAsync: async (request) => {
          asyncCalls += 1
          return {
            ...nativeMetadata,
            code: `compiled:${request.source}`,
            events: [],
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
            props: [],
            styleImports: [],
          }
        },
      })

      const io = createIo(root)
      await expect(
        runCli(
          [
            "compile",
            "src/alpha.wc.tsx",
            "src/nested/beta.wc.tsx",
            "--out-dir",
            "dist",
            "--dts",
            "--json",
          ],
          io,
        ),
      ).resolves.toBe(0)

      expect(asyncCalls).toBe(2)
      expect(await readFile(join(root, "dist", "alpha.js"), "utf8")).toBe(
        "compiled:alpha-source\n//# sourceMappingURL=alpha.js.map\n",
      )
      expect(await readFile(join(root, "dist", "nested", "beta.js"), "utf8")).toBe(
        "compiled:beta-source\n//# sourceMappingURL=beta.js.map\n",
      )
      expect(existsSync(join(root, "dist", "alpha.d.ts"))).toBe(true)
      expect(existsSync(join(root, "dist", "nested", "beta.d.ts"))).toBe(true)

      const summary = JSON.parse(io.stdoutText()) as {
        command: string
        outDir: string
        files: Array<{ input: string; output: string; dts: string }>
      }
      expect(summary.command).toBe("compile")
      expect(summary.outDir).toBe(join(root, "dist"))
      expect(summary.files.map((entry) => entry.output)).toEqual([
        join(root, "dist", "alpha.js"),
        join(root, "dist", "nested", "beta.js"),
      ])
    } finally {
      await rm(root, { force: true, recursive: true })
    }
  })

  it("validates batch --out-dir flags and detects output path collisions", async () => {
    const root = await createProjectRoot()
    try {
      await writeFile(join(root, "a.wc.tsx"), "a")
      await writeFile(join(root, "b.wc.tsx"), "b")
      await writeFile(join(root, "a.tsx"), "a-collision")

      const multiWithoutOutDir = createIo(root)
      await expect(runCli(["compile", "a.wc.tsx", "b.wc.tsx"], multiWithoutOutDir)).resolves.toBe(1)
      expect(multiWithoutOutDir.stderrText()).toMatch(/^Multiple input files require --out-dir\n/)

      const bothOutAndOutDir = createIo(root)
      await expect(
        runCli(["compile", "a.wc.tsx", "-o", "a.js", "--out-dir", "dist"], bothOutAndOutDir),
      ).resolves.toBe(1)
      expect(bothOutAndOutDir.stderrText()).toMatch(
        /^naos compile cannot combine -o\/--output with --out-dir\n/,
      )

      const outDirWithStdout = createIo(root)
      await expect(
        runCli(["compile", "a.wc.tsx", "--out-dir", "dist", "--stdout"], outDirWithStdout),
      ).resolves.toBe(1)
      expect(outDirWithStdout.stderrText()).toMatch(
        /^naos compile cannot combine --out-dir with --stdout\n/,
      )

      const collision = createIo(root)
      await expect(
        runCli(["compile", "a.wc.tsx", "a.tsx", "--out-dir", "dist"], collision),
      ).resolves.toBe(1)
      expect(collision.stderrText()).toContain("Output path collision:")
    } finally {
      await rm(root, { force: true, recursive: true })
    }
  })

  it("writes prerender JSON summaries when output is file-backed", async () => {
    const root = await createProjectRoot()
    try {
      await writeFile(join(root, "counter.wc.tsx"), "source")

      setNativeBindingsForTesting({
        getNativeInfo: () => ({ coreVersion: "1.2.3" }),
        renderDeclarativeShadowDom: () => ({
          ...nativeMetadata,
          className: "CounterElement",
          html: "<example-counter-counter></example-counter-counter>",
          shadow: true,
          tagName: "example-counter-counter",
          templateHtml: '<template shadowrootmode="open"></template>',
          usesDeclarativeShadowDom: true,
        }),
        transformComponent: () => ({
          ...nativeMetadata,
          code: "",
          define: true,
          formAssociated: false,
          hasChanged: false,
          styleImports: [],
          props: [],
          events: [],
        }),
      })
      const io = createIo(root)

      await expect(
        runCli(["prerender", "counter.wc.tsx", "-o", "counter.html", "--json", "--pretty"], io),
      ).resolves.toBe(0)
      expect(JSON.parse(io.stdoutText())).toEqual({
        command: "prerender",
        input: join(root, "counter.wc.tsx"),
        output: join(root, "counter.html"),
        shadow: true,
        tagName: "example-counter-counter",
        usesDeclarativeShadowDom: true,
      })
      expect(io.stdoutText()).toContain("\n  ")
    } finally {
      await rm(root, { force: true, recursive: true })
    }
  })

  it("writes element declarations next to the output with --dts", async () => {
    const root = await createProjectRoot()
    try {
      await writeFile(join(root, "counter.wc.tsx"), "source")
      mockNativeBindings(() => ({
        events: [{ detailType: "number", eventName: "change", localName: "change" }],
        props: [
          { attributeName: "label", defaultValue: '"Count"', kind: "string", propName: "label" },
        ],
      }))

      const io = createIo(root)
      await expect(
        runCli(["compile", "counter.wc.tsx", "-o", "out/counter.js", "--dts", "--json"], io),
      ).resolves.toBe(0)
      const declaration = await readFile(join(root, "out", "counter.d.ts"), "utf8")
      expect(declaration).toContain("declare class CounterElement extends HTMLElement {")
      expect(declaration).toContain("  label: string;")
      expect(declaration).toContain('"change": CustomEvent<number>;')
      expect(declaration).toContain('"example-counter-counter": CounterElement;')
      expect(JSON.parse(io.stdoutText())).toMatchObject({ dts: join(root, "out", "counter.d.ts") })

      await expect(
        runCli(["compile", "counter.wc.tsx", "-o", "out/counter.mjs", "--dts"], createIo(root)),
      ).resolves.toBe(0)
      expect(existsSync(join(root, "out", "counter.d.mts"))).toBe(true)

      const withoutOutput = createIo(root)
      await expect(runCli(["compile", "counter.wc.tsx", "--dts"], withoutOutput)).resolves.toBe(1)
      expect(withoutOutput.stderrText()).toMatch(/^naos compile --dts requires -o or --output\n/)

      const prerender = createIo(root)
      await expect(runCli(["prerender", "counter.wc.tsx", "--dts"], prerender)).resolves.toBe(1)
      expect(prerender.stderrText()).toMatch(/^Unsupported option: --dts\n/)
    } finally {
      await rm(root, { force: true, recursive: true })
    }
  })

  it("rejects JSON summaries when stdout carries generated output", async () => {
    const root = await createProjectRoot()
    try {
      await writeFile(join(root, "counter.wc.tsx"), "source")
      setNativeBindingsForTesting({
        getNativeInfo: () => ({ coreVersion: "1.2.3" }),
        renderDeclarativeShadowDom: () => ({
          ...nativeMetadata,
          className: "CounterElement",
          html: "",
          shadow: true,
          tagName: "example-counter-counter",
          templateHtml: "",
          usesDeclarativeShadowDom: true,
        }),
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
      const io = createIo(root)

      await expect(runCli(["compile", "counter.wc.tsx", "--stdout", "--json"], io)).resolves.toBe(1)
      expect(io.stderrText()).toMatch(
        /^naos compile --json cannot be combined with --stdout\n\nUsage:\n {2}naos compile <input>/,
      )
      expect(io.stdoutText()).toBe("")
    } finally {
      await rm(root, { force: true, recursive: true })
    }
  })

  it("renders missing input files as stable CLI errors", async () => {
    const root = await createProjectRoot()
    try {
      const io = createIo(root)

      await expect(runCli(["compile", "missing.wc.tsx"], io)).resolves.toBe(1)
      expect(io.stderrText()).toBe(`Input file not found: ${join(root, "missing.wc.tsx")}\n`)
      expect(io.stdoutText()).toBe("")
    } finally {
      await rm(root, { force: true, recursive: true })
    }
  })

  it("renders structured compiler diagnostics to stderr", async () => {
    const root = await createProjectRoot()
    try {
      await writeFile(join(root, "counter.wc.tsx"), "source")
      setNativeBindingsForTesting({
        getNativeInfo: () => ({ coreVersion: "1.2.3" }),
        renderDeclarativeShadowDom: () => ({
          ...nativeMetadata,
          className: "CounterElement",
          html: "",
          shadow: true,
          tagName: "example-counter-counter",
          templateHtml: "",
          usesDeclarativeShadowDom: true,
        }),
        transformComponent: () => {
          throw new NaosCompilerError("Unsupported JSX", [
            {
              code: "NAOS_UNSUPPORTED_SYNTAX",
              docsUrl: "https://example.test/diagnostics#naos_unsupported_syntax",
              filename: "counter.wc.tsx",
              hint: "Use supported syntax.",
              message: "Unsupported JSX",
              severity: "error",
              span: { end: 12, start: 4 },
            },
          ])
        },
      })
      const io = createIo(root)

      await expect(runCli(["compile", "counter.wc.tsx"], io)).resolves.toBe(1)
      expect(io.stderrText()).toBe(
        "counter.wc.tsx:4-12 error NAOS_UNSUPPORTED_SYNTAX: Unsupported JSX\nhint: Use supported syntax.\ndocs: https://example.test/diagnostics#naos_unsupported_syntax\n",
      )
    } finally {
      await rm(root, { force: true, recursive: true })
    }
  })

  it("creates missing output directories for compile and its source map", async () => {
    const root = await createProjectRoot()
    try {
      await writeFile(join(root, "counter.wc.tsx"), "source")
      setNativeBindingsForTesting({
        getNativeInfo: () => ({ coreVersion: "1.2.3" }),
        renderDeclarativeShadowDom: () => ({
          ...nativeMetadata,
          html: "",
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
      const io = createIo(root)

      await expect(
        runCli(["compile", "counter.wc.tsx", "-o", "dist/nested/counter.js"], io),
      ).resolves.toBe(0)
      expect(io.stderrText()).toBe("")
      expect(await readFile(join(root, "dist", "nested", "counter.js"), "utf8")).toBe(
        "compiled\n//# sourceMappingURL=counter.js.map\n",
      )
      expect(
        JSON.parse(await readFile(join(root, "dist", "nested", "counter.js.map"), "utf8")),
      ).toMatchObject({ mappings: "AAAA" })
    } finally {
      await rm(root, { force: true, recursive: true })
    }
  })

  it("creates missing output directories for prerender", async () => {
    const root = await createProjectRoot()
    try {
      await writeFile(join(root, "counter.wc.tsx"), "source")
      setNativeBindingsForTesting({
        getNativeInfo: () => ({ coreVersion: "1.2.3" }),
        renderDeclarativeShadowDom: () => ({
          ...nativeMetadata,
          html: "<example-counter-counter></example-counter-counter>",
          templateHtml: "",
          usesDeclarativeShadowDom: true,
        }),
        transformComponent: () => ({
          ...nativeMetadata,
          code: "",
          define: true,
          formAssociated: false,
          hasChanged: false,
          styleImports: [],
          props: [],
          events: [],
        }),
      })
      const io = createIo(root)

      await expect(
        runCli(["prerender", "counter.wc.tsx", "-o", "dist/nested/counter.html"], io),
      ).resolves.toBe(0)
      expect(io.stderrText()).toBe("")
      expect(await readFile(join(root, "dist", "nested", "counter.html"), "utf8")).toBe(
        "<example-counter-counter></example-counter-counter>\n",
      )
    } finally {
      await rm(root, { force: true, recursive: true })
    }
  })

  describe("top-level commands", () => {
    it("prints CLI, compiler, and native versions for --version and -v", async () => {
      mockNativeBindings(undefined, "9.9.9")
      const cliVersion = await readPackageVersion("../package.json")
      const compilerVersion = await readPackageVersion("../../compiler/package.json")

      for (const flag of ["--version", "-v"]) {
        const io = createIo()
        await expect(runCli([flag], io)).resolves.toBe(0)
        expect(io.stdoutText()).toBe(
          `@naos-ui/cli ${cliVersion}\n@naos-ui/compiler ${compilerVersion}\nnative compiler 9.9.9\n`,
        )
        expect(io.stderrText()).toBe("")
      }
    })

    it("prints top-level help with command descriptions", async () => {
      for (const argv of [[], ["--help"], ["help"], ["help", "--help"]]) {
        const io = createIo()
        await expect(runCli(argv, io)).resolves.toBe(0)
        const output = io.stdoutText()
        expect(output).toContain("compile <input>     Compile one .wc.tsx module to JavaScript.")
        expect(output).toContain("prerender <input>   Prerender one .wc.tsx module")
        expect(output).toContain("Run `naos <command> --help` for command options.")
        expect(output).toContain("-v, --version")
      }
    })

    it("prints command help for help <command>", async () => {
      for (const command of ["compile", "prerender", "info"]) {
        const viaHelp = createIo()
        const viaFlag = createIo()
        await expect(runCli(["help", command], viaHelp)).resolves.toBe(0)
        await expect(runCli([command, "--help"], viaFlag)).resolves.toBe(0)
        expect(viaHelp.stdoutText()).toBe(viaFlag.stdoutText())
        expect(viaHelp.stdoutText()).toContain(`naos ${command}`)
      }
      // prerender help lists --stdout.
      const prerender = createIo()
      await runCli(["help", "prerender"], prerender)
      expect(prerender.stdoutText()).toContain("--stdout")
    })

    it("rejects unknown commands and help topics with usage", async () => {
      for (const argv of [["--versoin"], ["help", "bogus"], ["bogus"]]) {
        const io = createIo()
        await expect(runCli(argv, io)).resolves.toBe(1)
        expect(io.stderrText()).toMatch(/^Unknown Naos command: \S+\n\nUsage:\n {2}naos <command>/)
        expect(io.stdoutText()).toBe("")
      }
    })
  })

  describe("argument errors", () => {
    it("prints command usage when the input is missing", async () => {
      for (const command of ["compile", "prerender"]) {
        const io = createIo()
        await expect(runCli([command], io)).resolves.toBe(1)
        expect(io.stderrText()).toMatch(
          new RegExp(
            `^naos ${command} requires an input file\\n\\nUsage:\\n {2}naos ${command} <input>`,
          ),
        )
      }
    })

    it("prints command usage for unsupported options and missing option values", async () => {
      const unsupported = createIo()
      await expect(runCli(["compile", "x.wc.tsx", "--bogus"], unsupported)).resolves.toBe(1)
      expect(unsupported.stderrText()).toMatch(
        /^Unsupported option: --bogus\n\nUsage:\n {2}naos compile/,
      )

      const missingValue = createIo()
      await expect(runCli(["prerender", "x.wc.tsx", "--props"], missingValue)).resolves.toBe(1)
      expect(missingValue.stderrText()).toMatch(
        /^Missing value for --props\n\nUsage:\n {2}naos prerender/,
      )
    })

    it("rejects -o together with --stdout instead of silently skipping the file", async () => {
      const root = await createProjectRoot()
      try {
        await writeFile(join(root, "counter.wc.tsx"), "source")
        const native = mockNativeBindings()

        for (const command of ["compile", "prerender"]) {
          const output = `out/counter.${command}`
          const io = createIo(root)
          await expect(
            runCli([command, "counter.wc.tsx", "-o", output, "--stdout"], io),
          ).resolves.toBe(1)
          expect(io.stderrText()).toMatch(
            new RegExp(`^naos ${command} cannot combine -o/--output with --stdout\\n\\nUsage:`),
          )
          expect(io.stdoutText()).toBe("")
          expect(existsSync(join(root, output))).toBe(false)
        }
        expect(native.transformCalls()).toBe(0)
      } finally {
        await rm(root, { force: true, recursive: true })
      }
    })

    it("names --props in JSON parse errors", async () => {
      const root = await createProjectRoot()
      try {
        await writeFile(join(root, "counter.wc.tsx"), "source")
        mockNativeBindings()
        const io = createIo(root)

        await expect(
          runCli(["prerender", "counter.wc.tsx", "--props", "{label:'y'}"], io),
        ).resolves.toBe(1)
        expect(io.stderrText()).toMatch(/^--props is not valid JSON: .+\n$/)
      } finally {
        await rm(root, { force: true, recursive: true })
      }
    })
  })

  describe("output safety", () => {
    it("refuses to overwrite the input module with compile or prerender output", async () => {
      const root = await createProjectRoot()
      try {
        await writeFile(join(root, "counter.wc.tsx"), "source")
        await mkdir(join(root, "sub"))
        const native = mockNativeBindings((request) => ({
          map: {
            file: request.filename,
            mappings: "AAAA",
            names: [],
            sources: [request.filename],
            sourcesContent: [request.source],
            version: 3,
          },
        }))

        for (const [command, output] of [
          ["compile", "counter.wc.tsx"],
          ["compile", "./sub/../counter.wc.tsx"],
          ["prerender", "counter.wc.tsx"],
        ] as const) {
          const io = createIo(root)
          await expect(runCli([command, "counter.wc.tsx", "-o", output], io)).resolves.toBe(1)
          expect(io.stderrText()).toBe(
            `Refusing to overwrite the input file: ${join(root, "counter.wc.tsx")}\n`,
          )
        }
        expect(await readFile(join(root, "counter.wc.tsx"), "utf8")).toBe("source")
        expect(native.transformCalls()).toBe(0)
      } finally {
        await rm(root, { force: true, recursive: true })
      }
    })

    it.skipIf(process.platform === "win32")(
      "refuses to overwrite the input through a symlinked output path",
      async () => {
        const root = await createProjectRoot()
        try {
          await writeFile(join(root, "counter.wc.tsx"), "source")
          await symlink(join(root, "counter.wc.tsx"), join(root, "alias.js"))
          mockNativeBindings()
          const io = createIo(root)

          await expect(runCli(["compile", "counter.wc.tsx", "-o", "alias.js"], io)).resolves.toBe(1)
          expect(io.stderrText()).toContain("Refusing to overwrite the input file")
          expect(await readFile(join(root, "counter.wc.tsx"), "utf8")).toBe("source")
        } finally {
          await rm(root, { force: true, recursive: true })
        }
      },
    )

    it("writes source maps with paths relative to the output file", async () => {
      const root = await createProjectRoot()
      try {
        await writeFile(join(root, "counter.wc.tsx"), "source")
        mockNativeBindings((request) => ({
          map: {
            file: request.filename,
            mappings: "AAAA",
            names: [],
            sources: [request.filename, "virtual:helper"],
            sourcesContent: [request.source, ""],
            version: 3,
          },
        }))
        const io = createIo(root)

        await expect(
          runCli(["compile", "counter.wc.tsx", "-o", "dist/nested/counter.js"], io),
        ).resolves.toBe(0)
        const map = JSON.parse(
          await readFile(join(root, "dist", "nested", "counter.js.map"), "utf8"),
        ) as { file: string; sources: string[] }
        expect(map.file).toBe("counter.js")
        expect(map.sources).toEqual(["../../counter.wc.tsx", "virtual:helper"])
        expect(JSON.stringify(map)).not.toContain(root)
      } finally {
        await rm(root, { force: true, recursive: true })
      }
    })
  })

  describe("compile with the native compiler", () => {
    // The TypeScript in these handler and effect bodies comes from the docs
    // (ADR 0018 and the virtualization guide). The output must be plain
    // JavaScript a browser or Node can load, not TypeScript.
    const samples = {
      "text-field.wc.tsx": `import { formControl, state } from "@naos-ui/core"

export type TextFieldProps = { disabled?: boolean; value?: string }

export function TextField({ disabled = false, value = "" }: TextFieldProps = {}) {
  const currentValue = state(value)
  const field = formControl({
    value: () => currentValue(),
    reset: () => currentValue.set(value),
    disabled,
  })
  void field
  return (
    <input
      value={currentValue()}
      onInput={(event) => {
        const input = event.currentTarget as HTMLInputElement
        currentValue.set(input.value)
      }}
    />
  )
}
`,
      "city-search.wc.tsx": `import { effect, host, state } from "@naos-ui/core"
import type { NaosPopoverElement } from "@naos-ui/primitives/popover"
import { getSearchResource, type CityOption } from "./city-search.resource.ts"

export function CitySearch() {
  const query = state("")
  const items = state<readonly CityOption[]>([])

  effect(() => {
    const box = host().root.querySelector<NaosPopoverElement>("naos-popover")!
    box.open = items().length > 0
    void getSearchResource(query())
  })

  return (
    <naos-popover
      label="Cities"
      onNaosOpenChange={(e: Event) =>
        query.set((e as CustomEvent<{ open: boolean }>).detail.open ? "all" : "")
      }
    />
  )
}
`,
    }

    it.each(Object.keys(samples))("writes plain JavaScript for %s", async (input) => {
      const root = await createProjectRoot()
      try {
        await writeFile(join(root, input), samples[input as keyof typeof samples])
        const output = input.replace(/\.wc\.tsx$/, ".mjs")
        const io = createIo(root)

        await expect(runCli(["compile", input, "-o", output], io)).resolves.toBe(0)
        expect(io.stderrText()).toBe("")
        const code = await readFile(join(root, output), "utf8")
        expect(code).not.toMatch(/ as (HTMLInputElement|CustomEvent)|<NaosPopoverElement>/)
        expect(code).not.toContain("CityOption")
        await expect(
          promisify(execFile)(process.execPath, ["--check", join(root, output)]),
        ).resolves.toBeDefined()
      } finally {
        await rm(root, { force: true, recursive: true })
      }
    })
  })

  describe("prerender inline CSS with the native compiler", () => {
    // These tests use the real native binding, so the compiler's own parser
    // decides which `?inline` imports exist.
    it("ignores commented-out imports and resolves package specifiers from the importer", async () => {
      const root = await createProjectRoot()
      try {
        const themeDirectory = join(root, "node_modules", "@acme", "theme")
        await mkdir(themeDirectory, { recursive: true })
        await writeFile(
          join(themeDirectory, "package.json"),
          JSON.stringify({ name: "@acme/theme", exports: { "./theme.css": "./theme.css" } }),
        )
        await writeFile(join(themeDirectory, "theme.css"), ":host { color: rebeccapurple; }")
        await writeFile(join(root, "local.css"), ":host { display: block; }")
        await writeFile(
          join(root, "box.wc.tsx"),
          [
            '// import old from "./old.css?inline"',
            '/* import older from "./older.css?inline" */',
            'import theme from "@acme/theme/theme.css?inline"',
            'import local from "./local.css?inline"',
            "",
            "export const options = { styles: [theme, local] }",
            "",
            "export function ThemedBox() {",
            '  return <div part="box">x</div>',
            "}",
            "",
          ].join("\n"),
        )
        const io = createIo(root)

        await expect(runCli(["prerender", "box.wc.tsx"], io)).resolves.toBe(0)
        expect(io.stderrText()).toBe("")
        expect(io.stdoutText()).toContain(
          "<style data-naos-style>:host { color: rebeccapurple; }</style>",
        )
        expect(io.stdoutText()).toContain(
          "<style data-naos-style>:host { display: block; }</style>",
        )
      } finally {
        await rm(root, { force: true, recursive: true })
      }
    })

    it("reads styles whose query only contains inline after another parameter", async () => {
      const root = await createProjectRoot()
      try {
        await writeFile(join(root, "style.css"), ":host { color: teal; }")
        await writeFile(
          join(root, "box.wc.tsx"),
          [
            'import css from "./style.css?v=1&inline"',
            "export const options = { styles: [css] }",
            "export function ThemedBox() {",
            "  return <div>x</div>",
            "}",
            "",
          ].join("\n"),
        )
        const io = createIo(root)

        await expect(runCli(["prerender", "box.wc.tsx"], io)).resolves.toBe(0)
        expect(io.stdoutText()).toContain("<style data-naos-style>:host { color: teal; }</style>")
      } finally {
        await rm(root, { force: true, recursive: true })
      }
    })

    it("reports unresolvable package specifiers with the importer", async () => {
      const root = await createProjectRoot()
      try {
        await writeFile(
          join(root, "box.wc.tsx"),
          [
            'import theme from "@acme/missing/theme.css?inline"',
            "export const options = { styles: [theme] }",
            "export function ThemedBox() {",
            "  return <div>x</div>",
            "}",
            "",
          ].join("\n"),
        )
        const io = createIo(root)

        await expect(runCli(["prerender", "box.wc.tsx"], io)).resolves.toBe(1)
        expect(io.stderrText()).toContain(
          `Could not resolve inline CSS import "@acme/missing/theme.css" from ${join(root, "box.wc.tsx")}`,
        )
      } finally {
        await rm(root, { force: true, recursive: true })
      }
    })
  })

  describe("--mode option on compile", () => {
    it("supports --mode development, production, and auto and rejects invalid modes", async () => {
      const root = await createProjectRoot()
      try {
        await writeFile(
          join(root, "list.wc.tsx"),
          [
            'import { For, inspect, state } from "@naos-ui/core"',
            "export function List() {",
            '  const items = state([{ id: 1, label: "a" }])',
            "  inspect(items())",
            "  return <ul><For each={items()}>{(item) => <li key={item.id}>{item.label}</li>}</For></ul>",
            "}",
            "",
          ].join("\n"),
        )

        const prodIo = createIo(root)
        await expect(
          runCli(["compile", "list.wc.tsx", "--mode", "production", "--stdout"], prodIo),
        ).resolves.toBe(0)
        expect(prodIo.stdoutText()).not.toContain("#isDevelopment")
        expect(prodIo.stdoutText()).not.toContain("warnDuplicateKey")
        expect(prodIo.stdoutText()).not.toContain("console.debug")
        expect(prodIo.stdoutText()).toContain("remount: true")

        const devIo = createIo(root)
        await expect(
          runCli(["compile", "list.wc.tsx", "--mode", "development", "--stdout"], devIo),
        ).resolves.toBe(0)
        expect(devIo.stdoutText()).not.toContain("import.meta.env")
        expect(devIo.stdoutText()).toContain("warnDuplicateKey")
        expect(devIo.stdoutText()).toContain("console.debug")

        const autoIo = createIo(root)
        await expect(runCli(["compile", "list.wc.tsx", "--stdout"], autoIo)).resolves.toBe(0)
        expect(autoIo.stdoutText()).toContain("import.meta.env?.DEV ?? true")

        const badIo = createIo(root)
        await expect(
          runCli(["compile", "list.wc.tsx", "--mode", "staging", "--stdout"], badIo),
        ).resolves.toBe(1)
        expect(badIo.stderrText()).toContain("--mode must be development, production, or auto")
      } finally {
        await rm(root, { force: true, recursive: true })
      }
    })
  })
})

describe("naos bin", () => {
  const binPath = resolve(dirname(fileURLToPath(import.meta.url)), "..", "dist", "bin.mjs")

  it("runs --version from the CommonJS entry", async () => {
    const cjsEntry = resolve(dirname(binPath), "cli.cjs")
    if (!existsSync(cjsEntry)) {
      throw new Error(`Missing ${cjsEntry}. Run \`pnpm build\` before the CLI tests.`)
    }
    const { stdout } = await promisify(execFile)(process.execPath, [
      "-e",
      `require(${JSON.stringify(cjsEntry)}).runCli(["--version"]).then((code) => { process.exitCode = code })`,
    ])
    expect(stdout).toMatch(/^@naos-ui\/cli \S+\n@naos-ui\/compiler \S+\nnative compiler /)
  })

  // npm and Yarn link `node_modules/.bin/naos` as a symlink to the bin file, so
  // `process.argv[1]` is the link path, not the real module path (#335).
  // Windows uses command shims instead, and creating file symlinks there
  // needs extra privileges.
  it.skipIf(process.platform === "win32")(
    "runs when started through a node_modules/.bin style symlink",
    async () => {
      if (!existsSync(binPath)) {
        throw new Error(`Missing ${binPath}. Run \`pnpm build\` before the CLI tests.`)
      }
      const root = await mkdtemp(join(tmpdir(), "naos-cli-bin-"))
      try {
        const link = join(root, "naos")
        await symlink(binPath, link)

        const { stdout } = await promisify(execFile)(process.execPath, [link, "--help"])
        expect(stdout).toContain("naos <command> [options]")
      } finally {
        await rm(root, { force: true, recursive: true })
      }
    },
  )
})
