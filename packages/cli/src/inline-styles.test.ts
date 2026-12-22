import { describe, expect, it } from "vitest"

import { extractInlineStyleImports } from "./inline-styles.js"

describe("extractInlineStyleImports", () => {
  it("extracts default ?inline CSS imports including multi-parameter queries", () => {
    const source = [
      'import css from "./counter.css?inline"',
      "import theme from '@acme/theme/theme.css?v=1&inline'",
      'import base, { helper } from "./base.css?inline&foo=bar"',
      'import ignored from "./plain.css"',
      'import raw from "./snippet.txt?inline"',
      'import "./side-effect.css?inline"',
      'import { named } from "./named.css?inline"',
      'import * as ns from "./ns.css?inline"',
      'import type TypeOnly from "./typed.css?inline"',
      'import type from "./literal-type-name.css?inline"',
      "",
      "export function Counter() { return <div /> }",
    ].join("\n")

    expect(extractInlineStyleImports(source)).toEqual([
      { localName: "css", source: "./counter.css?inline" },
      { localName: "theme", source: "@acme/theme/theme.css?v=1&inline" },
      { localName: "base", source: "./base.css?inline&foo=bar" },
      { localName: "type", source: "./literal-type-name.css?inline" },
    ])
  })

  it("ignores imports inside comments, strings, templates, regexes, and nested blocks", () => {
    const source = [
      '// import fake1 from "./fake1.css?inline"',
      '/* import fake2 from "./fake2.css?inline" */',
      'const str = "import fake3 from \\"./fake3.css?inline\\""',
      "const tpl = `prefix ${1 + 2}\nimport fake4 from './fake4.css?inline'`",
      'const re = /import fake5 from "./fake5.css?inline"/',
      'import /* leading */ real /* trailing */ from "./real.css?inline"',
      "export function Demo() {",
      '  const x = import("./dynamic.css?inline")',
      "  const meta = import.meta.url",
      "  return <div>{String(x) + meta + str + tpl + re.source}</div>",
      "}",
    ].join("\n")

    expect(extractInlineStyleImports(source)).toEqual([
      { localName: "real", source: "./real.css?inline" },
    ])
  })
})
