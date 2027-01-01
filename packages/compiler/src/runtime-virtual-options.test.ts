// @vitest-environment happy-dom
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest"

import { renderDeclarativeShadowDom, transformComponent } from "./index.js"

// `<For virtual>` options that read module constants, and the containers a
// virtual list accepts, compiled and run against a real DOM. happy-dom has no
// layout, so a list mounts its first `overscan * 2` rows and one spacer.

const sourceDirectory = dirname(fileURLToPath(import.meta.url))
const runtimeEntry = resolve(sourceDirectory, "../../runtime/src/internal.ts")
const virtualEntry = resolve(sourceDirectory, "../../virtual/src/index.ts")
const packageJsonPath = resolve(sourceDirectory, "../package.json")

let directory = ""
const fileUrl = (path: string) => pathToFileURL(path).href

type ListSource = {
  prelude?: string
  props?: string
  options: string
  open?: string
  row?: string
  close?: string
}

/** A component `name` with ten virtual rows. */
function listSource(
  name: string,
  {
    prelude = "",
    props = "",
    options,
    open = "<ul>",
    row = "<li key={id}>{id}</li>",
    close = "</ul>",
  }: ListSource,
): string {
  return `
import { For } from "@naos-ui/core"
${prelude}
const items = Array.from({ length: 10 }, (_, index) => index)

export function ${name}(${props}) {
  return (
    ${open}
      <For each={items} virtual={{ ${options} }}>{(id) => ${row}}</For>
    ${close}
  )
}
`
}

/** `entry` is the module that loads the component, by default its own. */
async function mount(
  name: string,
  list: ListSource,
  mode?: "development" | "production",
  entry = `${name}.gen.js`,
) {
  const { code, tagName } = transformComponent({
    filename: join(sourceDirectory, `${name}.wc.tsx`),
    ...(mode ? { mode } : {}),
    packageJsonPath,
    source: listSource(name, list),
  })
  writeFileSync(
    join(directory, `${name}.gen.js`),
    code
      .replaceAll('"@naos-ui/runtime/internal"', JSON.stringify(fileUrl(runtimeEntry)))
      .replaceAll('"@naos-ui/virtual"', JSON.stringify(fileUrl(virtualEntry)))
      .replaceAll(/"\.\/(\w+\.js)"/gu, (_, file: string) =>
        JSON.stringify(fileUrl(join(directory, file))),
      ),
  )
  await import(/* @vite-ignore */ fileUrl(join(directory, entry)))
  const element = document.createElement(tagName)
  document.body.append(element)
  await new Promise((done) => setTimeout(done, 0))
  return element.shadowRoot!
}

/** The errors a component reports while it connects. */
async function mountErrors(...parameters: Parameters<typeof mount>): Promise<string[]> {
  const errors: string[] = []
  vi.stubGlobal("reportError", (error: unknown) => errors.push(String(error)))
  await mount(...parameters)
  return errors
}

const spacers = (root: ShadowRoot) => [
  ...root.querySelectorAll<HTMLElement>("[data-naos-virtual-spacer]"),
]

beforeAll(() => {
  // Vite transforms modules inside the workspace (outside node_modules), so
  // the generated modules go to the package's git-ignored build folder.
  const buildDirectory = resolve(sourceDirectory, "../build")
  mkdirSync(buildDirectory, { recursive: true })
  directory = mkdtempSync(join(buildDirectory, "runtime-virtual-options-"))
  writeFileSync(
    join(directory, "sizes.js"),
    `export const GAP = 4
export const OVERSCAN = 2
export const text = "36"
export const nothing = undefined
`,
  )
})

afterEach(() => {
  vi.unstubAllGlobals()
  document.body.replaceChildren()
})

afterAll(() => {
  if (directory) rmSync(directory, { force: true, recursive: true })
})

describe("virtual options from module constants", () => {
  it("lays rows out with a constant and an import", async () => {
    const root = await mount("ConstantSize", {
      prelude: `import { GAP, OVERSCAN } from "./sizes.js"\nexport const ROW = 36`,
      options: "size: (ROW + GAP) * 2, overscan: OVERSCAN + 1",
    })
    expect(root.querySelectorAll("li:not([data-naos-virtual-spacer])")).toHaveLength(6)
    expect(spacers(root).map((spacer) => spacer.style.blockSize)).toEqual(["320px"])
  })

  it("counts header rows from an imported namespace", async () => {
    const root = await mount("ConstantHeaderRows", {
      // `dirty` is also the name of a parameter in the generated update code.
      prelude: `import * as sizes from "./sizes.js"\nconst dirty = 1`,
      options: "estimate: 40, headerRows: sizes.OVERSCAN + dirty",
      open: "<table><slot name='header' /><tbody>",
      row: "<tr key={id}><td>{id}</td></tr>",
      close: "</tbody></table>",
    })
    expect(root.querySelector("table")!.getAttribute("aria-rowcount")).toBe("13")
    const rows = [...root.querySelectorAll("tr:not([data-naos-virtual-spacer])")]
    expect(rows.slice(0, 2).map((row) => row.getAttribute("aria-rowindex"))).toEqual(["4", "5"])
  })

  it("keeps the numbers of an element that reconnects", async () => {
    writeFileSync(
      join(directory, "live.js"),
      "export let HEAD = 2\nexport const setHead = (rows) => (HEAD = rows)\n",
    )
    const root = await mount("LiveHeaderRows", {
      prelude: `import { HEAD } from "./live.js"`,
      options: "size: 40, headerRows: HEAD",
      open: "<table><slot name='header' /><tbody>",
      row: "<tr key={id}><td>{id}</td></tr>",
      close: "</tbody></table>",
    })
    const live = await import(/* @vite-ignore */ fileUrl(join(directory, "live.js")))
    const positions = () => [
      root.querySelector("table")!.getAttribute("aria-rowcount"),
      ...[...root.querySelectorAll("tr[aria-rowindex]")].map((row) =>
        row.getAttribute("aria-rowindex"),
      ),
    ]
    const before = positions()
    expect(before.slice(0, 3)).toEqual(["12", "3", "4"])

    root.host.remove()
    live.setHead(4)
    document.body.append(root.host)
    await new Promise((done) => setTimeout(done, 0))
    expect(positions()).toEqual(before)
  })

  it("reads a constant from a module that exports the component", async () => {
    // The component runs before `ROW` has a value.
    writeFileSync(
      join(directory, "cycle.js"),
      `export { CycleList } from ${JSON.stringify(fileUrl(join(directory, "CycleList.gen.js")))}
export const ROW = 36
`,
    )
    const list = { prelude: `import { ROW } from "./cycle.js"`, options: "size: ROW, overscan: 1" }
    const root = await mount("CycleList", list, undefined, "cycle.js")
    expect(spacers(root).map((spacer) => spacer.style.blockSize)).toEqual(["288px"])
  })

  it.each([
    ["size: text", '`size` is "36". It must be a positive number.'],
    ["estimate: nothing", "`estimate` is undefined. It must be a positive number."],
    ["size: GAP - 4", "`size` is 0. It must be a positive number."],
    ["size: 36, overscan: GAP / 8", "`overscan` is 0.5. It must be a non-negative integer."],
    ["size: 36, scaled: { maxSize: -GAP }", "`maxSize` is -4. It must be a positive number."],
  ])("explains the wrong constant in `%s` in development", async (options, message) => {
    const name = `Wrong${options.replaceAll(/\W/gu, "")}`
    const prelude = `import { GAP, nothing, text } from "./sizes.js"`
    expect(await mountErrors(name, { options, prelude })).toEqual([
      expect.stringContaining(message),
    ])
  })

  it("leaves the check out of production builds", async () => {
    const list = { options: "size: nothing", prelude: `import { nothing } from "./sizes.js"` }
    expect(await mountErrors("WrongInProduction", list, "production")).toEqual([
      "RangeError: Invalid size",
    ])
  })

  it("prerenders a component whose list reads a constant", async () => {
    const result = await renderDeclarativeShadowDom({
      filename: join(sourceDirectory, "prerendered-list.wc.tsx"),
      packageJsonPath,
      source: listSource("PrerenderedList", {
        prelude: "const ROW = 36",
        options: "size: ROW, scroller: 'self'",
      }),
    })
    expect(result.html).toContain("<ul")
  })
})

describe("virtual list containers", () => {
  it("numbers the articles of a feed", async () => {
    const root = await mount("NewsFeed", {
      open: `<div role="feed">`,
      options: "size: 80, overscan: 1",
      row: "<article key={id}>{id}</article>",
      close: "</div>",
    })
    const articles = [...root.querySelectorAll("article")]
    expect(articles.map((article) => article.getAttribute("aria-posinset"))).toEqual(["1", "2"])
    expect(articles.map((article) => article.getAttribute("aria-setsize"))).toEqual(["10", "10"])
    expect(spacers(root).map((spacer) => spacer.getAttribute("aria-hidden"))).toEqual(["true"])
  })

  it("keeps an authored `aria-setsize` for a feed with an unknown total", async () => {
    const root = await mount("EndlessFeed", {
      open: `<div role="feed">`,
      options: "size: 80, overscan: 1",
      row: `<article key={id} aria-setsize="-1">{id}</article>`,
      close: "</div>",
    })
    const articles = [...root.querySelectorAll("article")]
    expect(articles.map((article) => article.getAttribute("aria-setsize"))).toEqual(["-1", "-1"])
    expect(articles.map((article) => article.getAttribute("aria-posinset"))).toEqual(["1", "2"])
  })

  it("fills a `<menu>` with list items only", async () => {
    const root = await mount("CommandMenu", {
      open: "<menu>",
      options: "size: 30, overscan: 1",
      close: "</menu>",
    })
    const children = [...root.querySelector("menu")!.children]
    expect(children.map((child) => child.localName)).toEqual(["li", "li", "li"])
    expect(children[0]!.getAttribute("aria-posinset")).toBe("1")
  })

  it("orients the menu around a horizontal list, unless a spread could change it", async () => {
    const vertical = { "aria-orientation": "vertical" }
    // The orientation after each value of the spread.
    for (const [name, menu, expected] of [
      ["PlainStrip", `<ul role="menu">`, ["horizontal", "horizontal", "horizontal", "horizontal"]],
      ["SpreadStrip", `<ul role="menu" {...attrs}>`, [null, "vertical", null, null]],
      [
        "OrientedStrip",
        `<ul role="menu" {...attrs} aria-orientation="horizontal">`,
        ["horizontal", "horizontal", "horizontal", "horizontal"],
      ],
    ] as const) {
      const root = await mount(name, {
        props: "{ attrs = {} }: { attrs?: Record<string, string> }",
        open: menu,
        options: "size: 30, overscan: 1, axis: 'horizontal'",
      })
      const orientations = []
      for (const attrs of [{}, vertical, {}, { role: "list" }]) {
        Object.assign(root.host, { attrs })
        await new Promise((done) => setTimeout(done, 0))
        orientations.push(root.querySelector("ul")!.getAttribute("aria-orientation"))
      }
      expect(orientations, name).toEqual(expected)
    }
  })
})
