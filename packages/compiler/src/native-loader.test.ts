import { readFileSync } from "node:fs"
import { resolve } from "node:path"

import { describe, expect, it } from "vitest"

import type { NativeBindings } from "./generated/naos-node-types.js"
import {
  detectLinuxLibc,
  loadNativeBindingsWithContext,
  localNativeBindingPath,
  NATIVE_BINDING_ENV,
  NATIVE_TARGETS,
  resolveNativeTarget,
  WASM_FALLBACK_PACKAGE,
} from "./native-loader.js"

const { version: compilerPackageVersion } = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8"),
) as { version: string }

function createBindings(coreVersion = compilerPackageVersion): NativeBindings {
  const renderDeclarativeShadowDom: NativeBindings["renderDeclarativeShadowDom"] = () => ({
    className: "CounterElement",
    html: "",
    packageName: "@naos-ui/test",
    shadow: true,
    tagName: "x-counter",
    tagPrefix: "x",
    templateHtml: "",
    usesDeclarativeShadowDom: true,
  })
  const transformComponent: NativeBindings["transformComponent"] = () => ({
    className: "CounterElement",
    code: "",
    define: true,
    formAssociated: false,
    hasChanged: false,
    packageName: "@naos-ui/test",
    shadow: true,
    styleImports: [],
    props: [],
    events: [],
    tagName: "x-counter",
    tagPrefix: "x",
  })
  return {
    getNativeInfo: () => ({ coreVersion }),
    renderDeclarativeShadowDom,
    renderDeclarativeShadowDomAsync: async (request) => renderDeclarativeShadowDom(request),
    transformComponent,
    transformComponentAsync: async (request) => transformComponent(request),
  }
}

describe("native compiler loader", () => {
  it("maps the full tier-one target matrix to native package names", () => {
    expect(NATIVE_TARGETS.map((target) => [target.rustTarget, target.packageName])).toEqual([
      ["aarch64-apple-darwin", "@naos-ui/compiler-darwin-arm64"],
      ["x86_64-apple-darwin", "@naos-ui/compiler-darwin-x64"],
      ["aarch64-unknown-linux-gnu", "@naos-ui/compiler-linux-arm64-gnu"],
      ["aarch64-unknown-linux-musl", "@naos-ui/compiler-linux-arm64-musl"],
      ["x86_64-unknown-linux-gnu", "@naos-ui/compiler-linux-x64-gnu"],
      ["x86_64-unknown-linux-musl", "@naos-ui/compiler-linux-x64-musl"],
      ["aarch64-pc-windows-msvc", "@naos-ui/compiler-win32-arm64-msvc"],
      ["x86_64-pc-windows-msvc", "@naos-ui/compiler-win32-x64-msvc"],
    ])
  })

  it("detects Linux libc from the Node process report", () => {
    expect(detectLinuxLibc({ header: { glibcVersionRuntime: "2.39" } })).toBe("gnu")
    expect(
      detectLinuxLibc({ header: {}, sharedObjects: ["/lib/ld-musl-x86_64.so.1", "/usr/bin/node"] }),
    ).toBe("musl")
    // Without a glibc version or a musl loader, the libc is unknown rather than musl.
    expect(detectLinuxLibc({ header: {} })).toBeUndefined()
    expect(detectLinuxLibc({ header: {}, sharedObjects: ["/usr/bin/node"] })).toBeUndefined()
  })

  it("tries the glibc package before the musl package when the libc is unknown", () => {
    const bindings = createBindings()
    const attempts: string[] = []

    const loaded = loadNativeBindingsWithContext({
      arch: "x64",
      platform: "linux",
      report: { header: {} },
      requireBinding: (specifier) => {
        attempts.push(specifier)
        if (specifier === "@naos-ui/compiler-linux-x64-musl") {
          return bindings
        }
        throw new Error("optional package not installed")
      },
    })

    expect(loaded).toBe(bindings)
    expect(attempts).toEqual([
      "@naos-ui/compiler-linux-x64-gnu",
      "@naos-ui/compiler-linux-x64-musl",
    ])
  })

  it("loads the musl package directly when the report shows a musl loader", () => {
    const attempts: string[] = []

    loadNativeBindingsWithContext({
      arch: "arm64",
      platform: "linux",
      report: { header: {}, sharedObjects: ["/lib/ld-musl-aarch64.so.1"] },
      requireBinding: (specifier) => {
        attempts.push(specifier)
        return createBindings()
      },
    })

    expect(attempts).toEqual(["@naos-ui/compiler-linux-arm64-musl"])
  })

  it("does not build a process report outside Linux", () => {
    const original = process.report.getReport
    let reportCalls = 0
    process.report.getReport = ((...args: Parameters<typeof original>) => {
      reportCalls += 1
      return original.apply(process.report, args)
    }) as typeof original
    try {
      for (const platform of ["darwin", "win32"]) {
        loadNativeBindingsWithContext({
          arch: "x64",
          platform,
          requireBinding: () => createBindings(),
        })
      }
    } finally {
      process.report.getReport = original
    }

    expect(reportCalls).toBe(0)
  })

  it("skips process.report.getReport() on Linux when one optional package resolves", () => {
    const original = process.report.getReport
    let reportCalls = 0
    process.report.getReport = ((...args: Parameters<typeof original>) => {
      reportCalls += 1
      return original.apply(process.report, args)
    }) as typeof original

    const attempts: string[] = []
    try {
      const bindings = createBindings()
      const loaded = loadNativeBindingsWithContext({
        arch: "x64",
        platform: "linux",
        requireBinding: (specifier) => {
          attempts.push(specifier)
          return bindings
        },
        resolveBinding: (specifier) => {
          if (specifier === "@naos-ui/compiler-linux-x64-musl") {
            return "/node_modules/@naos-ui/compiler-linux-x64-musl/index.js"
          }
          throw new Error("MODULE_NOT_FOUND")
        },
      })

      expect(loaded).toBe(bindings)
      expect(attempts).toEqual(["@naos-ui/compiler-linux-x64-musl"])
    } finally {
      process.report.getReport = original
    }

    expect(reportCalls).toBe(0)
  })

  it("skips process.report.getReport() on Linux when /proc/self/maps identifies libc", () => {
    const original = process.report.getReport
    let reportCalls = 0
    process.report.getReport = ((...args: Parameters<typeof original>) => {
      reportCalls += 1
      return original.apply(process.report, args)
    }) as typeof original

    const attempts: string[] = []
    try {
      loadNativeBindingsWithContext({
        arch: "x64",
        platform: "linux",
        readProcMaps: () =>
          "7f0000000000-7f0000100000 r-xp 00000000 08:01 123 /lib/x86_64-linux-gnu/libc.so.6\n",
        requireBinding: (specifier) => {
          attempts.push(specifier)
          return createBindings()
        },
      })
      loadNativeBindingsWithContext({
        arch: "arm64",
        platform: "linux",
        readProcMaps: () =>
          "7f0000000000-7f0000100000 r-xp 00000000 08:01 123 /lib/ld-musl-aarch64.so.1\n",
        requireBinding: (specifier) => {
          attempts.push(specifier)
          return createBindings()
        },
      })
    } finally {
      process.report.getReport = original
    }

    expect(attempts).toEqual([
      "@naos-ui/compiler-linux-x64-gnu",
      "@naos-ui/compiler-linux-arm64-musl",
    ])
    expect(reportCalls).toBe(0)
  })

  it("falls back to process.report.getReport() on Linux when cheaper probes are inconclusive", () => {
    const original = process.report.getReport
    let reportCalls = 0
    process.report.getReport = (() => {
      reportCalls += 1
      return { header: { glibcVersionRuntime: "2.39" } }
    }) as unknown as typeof original

    const attempts: string[] = []
    try {
      loadNativeBindingsWithContext({
        arch: "x64",
        platform: "linux",
        readProcMaps: () => undefined,
        requireBinding: (specifier) => {
          attempts.push(specifier)
          return createBindings()
        },
        resolveBinding: () => {
          throw new Error("MODULE_NOT_FOUND")
        },
      })
    } finally {
      process.report.getReport = original
    }

    expect(attempts).toEqual(["@naos-ui/compiler-linux-x64-gnu"])
    expect(reportCalls).toBe(1)
  })

  it("resolves Linux package names with libc as part of the target", () => {
    expect(
      resolveNativeTarget({
        arch: "x64",
        libc: "gnu",
        platform: "linux",
      })?.packageName,
    ).toBe("@naos-ui/compiler-linux-x64-gnu")
    expect(
      resolveNativeTarget({
        arch: "x64",
        libc: "musl",
        platform: "linux",
      })?.packageName,
    ).toBe("@naos-ui/compiler-linux-x64-musl")
  })

  it("uses an explicit native binding path before package resolution", () => {
    const bindings = createBindings()
    const loaded = loadNativeBindingsWithContext({
      env: { [NATIVE_BINDING_ENV]: "/tmp/custom-naos.node" },
      requireBinding: (specifier) => {
        expect(specifier).toBe("/tmp/custom-naos.node")
        return bindings
      },
    })

    expect(loaded).toBe(bindings)
  })

  it("resolves a relative explicit native binding path against the working directory", () => {
    const attempts: string[] = []

    loadNativeBindingsWithContext({
      cwd: "/work/project",
      env: { [NATIVE_BINDING_ENV]: "target/debug/naos.node" },
      requireBinding: (specifier) => {
        attempts.push(specifier)
        return createBindings()
      },
    })

    expect(attempts).toEqual([resolve("/work/project", "target/debug/naos.node")])
  })

  it("loads the selected optional package when it is available", () => {
    const bindings = createBindings()
    const attempts: string[] = []

    const loaded = loadNativeBindingsWithContext({
      arch: "arm64",
      platform: "darwin",
      requireBinding: (specifier) => {
        attempts.push(specifier)
        return bindings
      },
    })

    expect(loaded).toBe(bindings)
    expect(attempts).toEqual(["@naos-ui/compiler-darwin-arm64"])
  })

  it("falls back to the workspace local binding after an optional package miss", () => {
    const bindings = createBindings()
    const attempts: string[] = []
    const importMetaUrl = "file:///repo/packages/compiler/src/native-loader.ts"
    const localBinding = localNativeBindingPath(importMetaUrl)

    const loaded = loadNativeBindingsWithContext({
      arch: "x64",
      bindingExists: (path) => path === localBinding,
      importMetaUrl,
      platform: "darwin",
      requireBinding: (specifier) => {
        attempts.push(specifier)
        if (specifier === localBinding) {
          return bindings
        }
        throw new Error("optional package not installed")
      },
    })

    expect(loaded).toBe(bindings)
    expect(attempts).toEqual(["@naos-ui/compiler-darwin-x64", localBinding])
  })

  it("loads the WebAssembly fallback on unsupported platforms", () => {
    const bindings = createBindings()
    const attempts: string[] = []

    const loaded = loadNativeBindingsWithContext({
      arch: "x64",
      platform: "freebsd",
      requireBinding: (specifier) => {
        attempts.push(specifier)
        return bindings
      },
    })

    expect(loaded).toBe(bindings)
    expect(attempts).toEqual([WASM_FALLBACK_PACKAGE])
  })

  it("falls back to the WebAssembly package after native package and workspace misses", () => {
    const bindings = createBindings()
    const attempts: string[] = []

    const loaded = loadNativeBindingsWithContext({
      arch: "arm64",
      bindingExists: () => false,
      platform: "darwin",
      requireBinding: (specifier) => {
        attempts.push(specifier)
        if (specifier === WASM_FALLBACK_PACKAGE) {
          return bindings
        }
        throw new Error("optional package not installed")
      },
    })

    expect(loaded).toBe(bindings)
    expect(attempts).toEqual(["@naos-ui/compiler-darwin-arm64", WASM_FALLBACK_PACKAGE])
  })

  it("reports unsupported platforms with the supported list and wasm fallback hint", () => {
    expect(() =>
      loadNativeBindingsWithContext({
        arch: "x64",
        platform: "freebsd",
        requireBinding: () => {
          throw new Error("Cannot find module")
        },
      }),
    ).toThrow(
      /No Naos native compiler package is available for freebsd\/x64.*@naos-ui\/compiler-darwin-arm64.*npm install @naos-ui\/compiler-wasm/s,
    )
  })

  it("reports missing optional packages with target, wasm, and source-build guidance", () => {
    expect(() =>
      loadNativeBindingsWithContext({
        arch: "x64",
        bindingExists: () => false,
        platform: "linux",
        report: { header: { glibcVersionRuntime: "2.39" } },
        requireBinding: () => {
          throw new Error("Cannot find module")
        },
      }),
    ).toThrow(
      /x86_64-unknown-linux-gnu.*@naos-ui\/compiler-linux-x64-gnu.*npm install @naos-ui\/compiler-wasm.*pnpm -w build:native/s,
    )
  })

  it("reports both Linux packages when the libc is unknown and neither loads", () => {
    expect(() =>
      loadNativeBindingsWithContext({
        arch: "x64",
        bindingExists: () => false,
        platform: "linux",
        report: { header: {} },
        requireBinding: () => {
          throw new Error("Cannot find module")
        },
      }),
    ).toThrow(
      /x86_64-unknown-linux-gnu or x86_64-unknown-linux-musl.*@naos-ui\/compiler-linux-x64-gnu, @naos-ui\/compiler-linux-x64-musl/s,
    )
  })

  it("warns when the loaded binding version differs from @naos-ui/compiler", () => {
    const warnings: string[] = []

    loadNativeBindingsWithContext({
      arch: "arm64",
      expectedVersion: "1.2.1",
      platform: "darwin",
      requireBinding: () => createBindings("1.1.0"),
      warn: (message) => warnings.push(message),
    })

    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain("@naos-ui/compiler-darwin-arm64")
    expect(warnings[0]).toContain("1.1.0")
    expect(warnings[0]).toContain("1.2.1")
  })

  it("does not warn when the loaded binding version matches @naos-ui/compiler", () => {
    const warnings: string[] = []

    loadNativeBindingsWithContext({
      arch: "arm64",
      expectedVersion: "1.2.1",
      platform: "darwin",
      requireBinding: () => createBindings("1.2.1"),
      warn: (message) => warnings.push(message),
    })

    expect(warnings).toEqual([])
  })
})
