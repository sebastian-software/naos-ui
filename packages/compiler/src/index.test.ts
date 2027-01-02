import { readFileSync } from "node:fs"
import { afterEach, describe, expect, it } from "vitest"

import {
  getNativeInfo,
  NaosCompilerError,
  renderDeclarativeShadowDom,
  renderDeclarativeShadowDomAsync,
  setNativeBindingsForTesting,
  transformComponent,
  transformComponentAsync,
} from "./index.js"

const nativeMetadata = {
  className: "CounterElement",
  exportName: "Counter",
  packageName: "@naos-ui/compiler",
  shadow: true,
  tagName: "naos-ui-compiler-counter",
  tagPrefix: "naos-ui-compiler",
}
const { version: packageVersion } = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8"),
) as { version: string }

describe("@naos-ui/compiler wrapper", () => {
  afterEach(() => {
    setNativeBindingsForTesting(null)
  })

  it("forwards native info requests to the binding", () => {
    setNativeBindingsForTesting({
      getNativeInfo: () => ({ coreVersion: "1.2.3" }),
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
      renderDeclarativeShadowDom: () => ({
        ...nativeMetadata,
        html: "",
        templateHtml: "",
        usesDeclarativeShadowDom: true,
      }),
    })

    expect(getNativeInfo()).toEqual({ coreVersion: "1.2.3" })
  })

  it("forwards transform requests to the binding", () => {
    let domBackend: string | undefined
    setNativeBindingsForTesting({
      getNativeInfo: () => ({ coreVersion: "1.2.3" }),
      transformComponent: (request) => {
        domBackend = request.domBackend
        return {
          ...nativeMetadata,
          code: `compiled:${request.filename}:${request.source.length}`,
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
      renderDeclarativeShadowDom: () => ({
        ...nativeMetadata,
        html: "",
        templateHtml: "",
        usesDeclarativeShadowDom: true,
      }),
    })

    expect(
      transformComponent({
        domBackend: "template",
        filename: "counter.wc.tsx",
        source: "source",
      }),
    ).toEqual({
      className: "CounterElement",
      code: "compiled:counter.wc.tsx:6",
      exportName: "Counter",
      define: true,
      formAssociated: false,
      hasChanged: true,
      map: {
        file: "counter.wc.tsx",
        mappings: "AAAA",
        names: [],
        sources: ["counter.wc.tsx"],
        sourcesContent: ["source"],
        version: 3,
      },
      package: {
        name: "@naos-ui/compiler",
        packageJsonPath: `${process.cwd()}/package.json`,
        tagPrefix: "naos-ui-compiler",
        version: packageVersion,
      },
      shadow: true,
      styleImports: [],
      props: [],
      events: [],
      tagName: "naos-ui-compiler-counter",
    })
    expect(domBackend).toBe("template")
  })

  it("throws structured compiler errors from native diagnostic payloads", () => {
    setNativeBindingsForTesting({
      getNativeInfo: () => ({ coreVersion: "1.2.3" }),
      transformComponent: () => {
        throw new Error(
          'NAOS_COMPILER_DIAGNOSTICS:{"message":"Unsupported JSX","diagnostics":[{"code":"NAOS_UNSUPPORTED_SYNTAX","severity":"error","message":"Unsupported JSX","filename":"counter.wc.tsx","span":null,"hint":"Use supported syntax."}]}',
        )
      },
      renderDeclarativeShadowDom: () => ({
        ...nativeMetadata,
        html: "",
        templateHtml: "",
        usesDeclarativeShadowDom: true,
      }),
    })

    expect(() =>
      transformComponent({
        filename: "counter.wc.tsx",
        source: "source",
      }),
    ).toThrow(NaosCompilerError)

    try {
      transformComponent({
        filename: "counter.wc.tsx",
        source: "source",
      })
    } catch (error) {
      expect(error).toBeInstanceOf(NaosCompilerError)
      expect((error as NaosCompilerError).diagnostics).toEqual([
        {
          code: "NAOS_UNSUPPORTED_SYNTAX",
          filename: "counter.wc.tsx",
          hint: "Use supported syntax.",
          message: "Unsupported JSX",
          severity: "error",
          span: null,
        },
      ])
    }
  })

  it("serializes prerender props and inline styles before forwarding DSD requests", () => {
    setNativeBindingsForTesting({
      getNativeInfo: () => ({ coreVersion: "1.2.3" }),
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
      renderDeclarativeShadowDom: (request) => ({
        ...nativeMetadata,
        html: `props:${request.propsJson};styles:${request.inlineStylesJson}`,
        templateHtml: '<template shadowrootmode="open"></template>',
        usesDeclarativeShadowDom: true,
      }),
    })

    expect(
      renderDeclarativeShadowDom({
        filename: "counter.wc.tsx",
        inlineStyles: { css: ":host { display: block; }" },
        props: { label: "Count" },
        source: "source",
      }),
    ).toEqual({
      className: "CounterElement",
      exportName: "Counter",
      html: 'props:{"label":"Count"};styles:{"css":":host { display: block; }"}',
      package: {
        name: "@naos-ui/compiler",
        packageJsonPath: `${process.cwd()}/package.json`,
        tagPrefix: "naos-ui-compiler",
        version: packageVersion,
      },
      shadow: true,
      tagName: "naos-ui-compiler-counter",
      templateHtml: '<template shadowrootmode="open"></template>',
      usesDeclarativeShadowDom: true,
    })
  })

  it("forwards async transform and DSD requests and normalizes rejected diagnostics", async () => {
    let asyncTransformCalls = 0
    let asyncDsdCalls = 0
    setNativeBindingsForTesting({
      getNativeInfo: () => ({ coreVersion: "1.2.3" }),
      transformComponent: () => {
        throw new Error("sync transform should not be called")
      },
      transformComponentAsync: async (request) => {
        asyncTransformCalls += 1
        if (request.filename === "broken.wc.tsx") {
          throw new Error(
            'NAOS_COMPILER_DIAGNOSTICS:{"message":"Unsupported JSX","diagnostics":[{"code":"NAOS_UNSUPPORTED_SYNTAX","severity":"error","message":"Unsupported JSX","filename":"broken.wc.tsx","span":null,"hint":"Use supported syntax."}]}',
          )
        }
        return {
          ...nativeMetadata,
          code: `async:${request.filename}:${request.packageName}:${request.tagPrefix}`,
          define: true,
          formAssociated: false,
          hasChanged: true,
          styleImports: [],
          props: [],
          events: [],
        }
      },
      renderDeclarativeShadowDom: () => {
        throw new Error("sync dsd should not be called")
      },
      renderDeclarativeShadowDomAsync: async (request) => {
        asyncDsdCalls += 1
        return {
          ...nativeMetadata,
          html: `async:${request.packageName}:${request.tagPrefix}`,
          templateHtml: '<template shadowrootmode="open"></template>',
          usesDeclarativeShadowDom: true,
        }
      },
    })

    const cachedContext = {
      name: "@cached/pkg",
      packageJsonPath: "/nonexistent/package.json",
      tagPrefix: "cached",
      version: "9.0.0",
    }

    const transformed = await transformComponentAsync({
      filename: "/nonexistent/dir/counter.wc.tsx",
      packageContext: cachedContext,
      source: "source",
    })
    expect(transformed.code).toBe("async:/nonexistent/dir/counter.wc.tsx:@cached/pkg:cached")
    expect(transformed.package).toEqual(cachedContext)

    const prerendered = await renderDeclarativeShadowDomAsync({
      filename: "/nonexistent/dir/counter.wc.tsx",
      packageContext: cachedContext,
      source: "source",
    })
    expect(prerendered.html).toBe("async:@cached/pkg:cached")
    expect(prerendered.package).toEqual(cachedContext)

    await expect(
      transformComponentAsync({
        filename: "broken.wc.tsx",
        packageContext: cachedContext,
        source: "source",
      }),
    ).rejects.toBeInstanceOf(NaosCompilerError)

    expect(asyncTransformCalls).toBe(2)
    expect(asyncDsdCalls).toBe(1)
  })

  it("runs concurrent async compiles on the real native worker pool", async () => {
    const packageContext = {
      name: "@naos-ui/compiler",
      packageJsonPath: `${process.cwd()}/package.json`,
      tagPrefix: "naos-test",
      version: packageVersion,
    }
    const source = (index: number) =>
      `export function Item${index}() { return <div>item ${index}</div> }\n`

    const results = await Promise.all(
      Array.from({ length: 12 }, (_, index) =>
        transformComponentAsync({
          filename: `item-${index}.wc.tsx`,
          packageContext,
          source: source(index),
        }),
      ),
    )

    expect(results.map((entry) => entry.tagName)).toEqual(
      Array.from({ length: 12 }, (_, index) => `naos-test-item${index}`),
    )

    const dsd = await renderDeclarativeShadowDomAsync({
      filename: "item-0.wc.tsx",
      packageContext,
      source: source(0),
    })
    expect(dsd.usesDeclarativeShadowDom).toBe(true)
    expect(dsd.html).toContain("<naos-test-item0")
  })

  it("forwards sourcemap option and omits map when sourcemap is false", async () => {
    const seen: Array<boolean | undefined> = []
    setNativeBindingsForTesting({
      getNativeInfo: () => ({ coreVersion: "1.2.3" }),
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

    const syncDisabled = transformComponent({
      filename: "counter.wc.tsx",
      source: "source",
      sourcemap: false,
    })
    const asyncDisabled = await transformComponentAsync({
      filename: "counter.wc.tsx",
      source: "source",
      sourcemap: false,
    })
    const syncEnabled = transformComponent({
      filename: "counter.wc.tsx",
      source: "source",
      sourcemap: true,
    })
    const defaultEnabled = transformComponent({
      filename: "counter.wc.tsx",
      source: "source",
    })

    expect(seen).toEqual([false, false, true, undefined])
    expect(syncDisabled.map).toBeUndefined()
    expect(asyncDisabled.map).toBeUndefined()
    expect(syncEnabled.map?.mappings).toBe("AAAA")
    expect(defaultEnabled.map?.mappings).toBe("AAAA")
  })

  it("skips source map generation in the real native compiler when sourcemap is false", async () => {
    const packageContext = {
      name: "@naos-ui/compiler",
      packageJsonPath: `${process.cwd()}/package.json`,
      tagPrefix: "naos-test",
      version: packageVersion,
    }
    const source = `export function Counter() { return <button>Click</button> }\n`

    const withDefault = transformComponent({
      filename: "counter.wc.tsx",
      packageContext,
      source,
    })
    const withTrue = transformComponent({
      filename: "counter.wc.tsx",
      packageContext,
      source,
      sourcemap: true,
    })
    const withFalse = transformComponent({
      filename: "counter.wc.tsx",
      packageContext,
      source,
      sourcemap: false,
    })
    const asyncWithFalse = await transformComponentAsync({
      filename: "counter.wc.tsx",
      packageContext,
      source,
      sourcemap: false,
    })

    expect(withDefault.map?.mappings.length).toBeGreaterThan(0)
    expect(withTrue.map).toEqual(withDefault.map)
    expect(withFalse.map).toBeUndefined()
    expect(asyncWithFalse.map).toBeUndefined()
    expect(withFalse.code).toBe(withDefault.code)
    expect(asyncWithFalse.code).toBe(withDefault.code)
  })

  it("forwards compile mode and emits distinct development, production, and auto outputs", async () => {
    const packageContext = {
      name: "@naos-ui/compiler",
      packageJsonPath: `${process.cwd()}/package.json`,
      tagPrefix: "naos-test",
      version: packageVersion,
    }
    const source = `import { For, inspect, state } from "@naos-ui/core"
export function List() {
  const items = state([{ id: 1, label: "One" }])
  inspect(items())
  return <ul><For each={items()}>{(item) => <li key={item.id}>{item.label}</li>}</For></ul>
}
`

    const prod = transformComponent({
      filename: "list.wc.tsx",
      mode: "production",
      packageContext,
      source,
    })
    const prodAsync = await transformComponentAsync({
      filename: "list.wc.tsx",
      mode: "production",
      packageContext,
      source,
    })
    const dev = transformComponent({
      filename: "list.wc.tsx",
      mode: "development",
      packageContext,
      source,
    })
    const auto = transformComponent({
      filename: "list.wc.tsx",
      mode: "auto",
      packageContext,
      source,
    })

    expect(prodAsync.code).toBe(prod.code)
    expect(prod.code).not.toContain("#isDevelopment")
    expect(prod.code).not.toContain("import.meta.env")
    expect(prod.code).not.toContain("warnDuplicateKey")
    expect(prod.code).not.toContain("console.debug")
    expect(prod.code).toContain("remount: true")

    expect(dev.code).not.toContain("#isDevelopment")
    expect(dev.code).not.toContain("import.meta.env")
    expect(dev.code).toContain("warnDuplicateKey")
    expect(dev.code).toContain("console.debug")
    expect(dev.code).not.toContain("remount:")

    expect(auto.code).not.toContain("#isDevelopment")
    expect(auto.code).toContain("import.meta.env?.DEV ?? true")
    expect(auto.code).toContain("warnDuplicateKey")
    expect(auto.code).toContain("console.debug")
  })
})
