import { execFile } from "node:child_process"
import { existsSync } from "node:fs"
import { mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { promisify } from "node:util"

import { NaosCompilerError, setNativeBindingsForTesting } from "@naos-ui/compiler"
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
      "Print JavaScript to stdout instead of writing files.",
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
          return {
            ...nativeMetadata,
            code: `compiled:${request.filename}:${request.source}`,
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
    } finally {
      await rm(root, { force: true, recursive: true })
    }
  })

  it("writes compiled code and source maps to files", async () => {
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

      await expect(runCli(["compile", "counter.wc.tsx", "-o", "counter.js"], io)).resolves.toBe(0)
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
          formAssociated: false,
          hasChanged: false,
          styleImports: [],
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
          formAssociated: false,
          hasChanged: true,
          styleImports: [],
          props: [],
          events: [],
        }),
      })
      const io = createIo(root)

      await expect(runCli(["compile", "counter.wc.tsx", "--stdout", "--json"], io)).resolves.toBe(1)
      expect(io.stderrText()).toBe("naos compile --json cannot be combined with --stdout\n")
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
        "counter.wc.tsx:4-12 error NAOS_UNSUPPORTED_SYNTAX: Unsupported JSX\nhint: Use supported syntax.\n",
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
})

describe("naos bin", () => {
  const binPath = resolve(dirname(fileURLToPath(import.meta.url)), "..", "dist", "bin.mjs")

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
        expect(stdout).toContain("naos compile <input>")
      } finally {
        await rm(root, { force: true, recursive: true })
      }
    },
  )
})
