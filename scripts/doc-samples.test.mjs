import assert from "node:assert/strict"
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"

import {
  compileTsxSample,
  extractFencedBlocks,
  extractHeadingAnchors,
  extractMarkdownLinks,
  findUndeclaredIdentifiersInModules,
  runDocSamplesCheck,
  slugifyHeading,
  typeCheckSamples,
  validateMarkdownLinks,
} from "./check-doc-samples.mjs"

test("extractFencedBlocks parses languages, opt-out markers, and line numbers", () => {
  const md = [
    "# Title",
    "",
    "```tsx",
    "export function A() { return <div /> }",
    "```",
    "",
    "~~~ts snippet",
    "const x = 1",
    "~~~",
    "",
    "```tsx ignore",
    "broken(",
    "```",
  ].join("\n")

  const blocks = extractFencedBlocks(md)
  assert.equal(blocks.length, 3)
  assert.deepEqual(
    blocks.map(({ lang, meta, startLine }) => ({ lang, meta, startLine })),
    [
      { lang: "tsx", meta: [], startLine: 3 },
      { lang: "ts", meta: ["snippet"], startLine: 7 },
      { lang: "tsx", meta: ["ignore"], startLine: 11 },
    ],
  )
})

test("extractHeadingAnchors handles GitHub slugs, duplicates, HTML anchors, and fences", () => {
  const md = [
    "---",
    "title: Test",
    "---",
    "# Hello, World!",
    "## `state()` & `computed()`",
    "## Notes",
    "## Notes",
    '| `NAOS_FOO` <a name="naos_foo"></a> | desc |',
    "```md",
    "# Not A Heading",
    "```",
  ].join("\n")

  const anchors = extractHeadingAnchors(md)
  assert.equal(slugifyHeading("Hello, World!"), "hello-world")
  assert.ok(anchors.has("hello-world"))
  assert.ok(anchors.has("state--computed"))
  assert.ok(anchors.has("notes"))
  assert.ok(anchors.has("notes-1"))
  assert.ok(anchors.has("naos_foo"))
  assert.ok(!anchors.has("not-a-heading"))
})

test("extractMarkdownLinks ignores code spans and fenced code blocks", () => {
  const md = [
    "See [guide](guide.md#intro) and `[ignored](missing.md)`.",
    "",
    "```md",
    "[also-ignored](missing-2.md)",
    "```",
    "",
    "[ref-link]: other.md#section",
  ].join("\n")

  assert.deepEqual(extractMarkdownLinks(md), [
    { line: 1, target: "guide.md#intro" },
    { line: 7, target: "other.md#section" },
  ])
})

test("validateMarkdownLinks detects missing files and broken anchors", () => {
  const tempRoot = mkdtempSync(join(tmpdir(), "naos-doc-links-"))
  try {
    mkdirSync(join(tempRoot, "docs"), { recursive: true })
    writeFileSync(
      join(tempRoot, "docs", "a.md"),
      [
        "# Page A",
        "",
        "Valid local: [Page A](#page-a)",
        "Valid cross: [Page B](b.md#section-one)",
        "Broken file: [Missing](missing.md)",
        "Broken anchor: [Bad](b.md#does-not-exist)",
        "External: [Example](https://example.com/nope)",
      ].join("\n"),
    )
    writeFileSync(join(tempRoot, "docs", "b.md"), "# Page B\n\n## Section One\n")

    const errors = validateMarkdownLinks(["docs/a.md", "docs/b.md"], { rootDir: tempRoot })
    assert.deepEqual(
      errors.map(({ file, kind, target }) => ({ file, kind, target })),
      [
        { file: "docs/a.md", kind: "broken-link", target: "missing.md" },
        { file: "docs/a.md", kind: "broken-anchor", target: "b.md#does-not-exist" },
      ],
    )
  } finally {
    rmSync(tempRoot, { force: true, recursive: true })
  }
})

test("compileTsxSample compiles valid Naos components and rejects invalid syntax", () => {
  const valid = compileTsxSample({
    code: [
      'import { state } from "@naos-ui/core"',
      "export function MiniCounter() {",
      "  const count = state(0)",
      "  return <button onClick={() => count.set(count() + 1)}>{count()}</button>",
      "}",
    ].join("\n"),
    file: "fixture.md",
    hintFilename: null,
    lang: "tsx",
    startLine: 1,
  })
  assert.equal(valid.ok, true)
  assert.deepEqual(
    findUndeclaredIdentifiersInModules([
      { code: valid.result.code, file: "fixture.md", startLine: 1 },
    ]),
    [],
  )

  const invalid = compileTsxSample({
    code: [
      'import { on } from "@naos-ui/core"',
      "export function BadListener() {",
      '  return <button onClick={on("click", () => {})} />',
      "}",
    ].join("\n"),
    file: "fixture.md",
    hintFilename: null,
    lang: "tsx",
    startLine: 1,
  })
  assert.equal(invalid.ok, false)
  assert.match(invalid.message, /NAOS_UNSUPPORTED_EVENT_HANDLER/)
})

test("findUndeclaredIdentifiersInModules catches unbound identifiers in compiled JS", () => {
  const errors = findUndeclaredIdentifiersInModules([
    {
      code: [
        'import { createKernel } from "@naos-ui/runtime/internal"',
        "export class DemoEl extends HTMLElement {",
        "  connectedCallback() {",
        "    void createKernel",
        "    return droppedModuleResource.loadMore()",
        "  }",
        "}",
      ].join("\n"),
      file: "fixture.md",
      startLine: 10,
    },
  ])
  assert.equal(errors.length, 1)
  assert.equal(errors[0].kind, "undeclared-identifier")
  assert.match(errors[0].message, /droppedModuleResource/)
})

test("typeCheckSamples validates samples against workspace packages and catches API errors", () => {
  const okErrors = typeCheckSamples([
    {
      code: [
        'import { defineConfig } from "vite"',
        'import { naos } from "@naos-ui/vite"',
        "export default defineConfig({ plugins: [naos({ manifestFile: false })] })",
      ].join("\n"),
      file: "ok.md",
      hintFilename: null,
      lang: "ts",
      startLine: 1,
    },
  ])
  assert.deepEqual(okErrors, [])

  const badErrors = typeCheckSamples([
    {
      code: ['import { formAction } from "@naos-ui/core"', "void formAction"].join("\n"),
      file: "bad.md",
      hintFilename: null,
      lang: "ts",
      startLine: 1,
    },
  ])
  assert.equal(badErrors.length, 1)
  assert.equal(badErrors[0].kind, "type-error")
  assert.match(badErrors[0].message, /TS2305.*formAction/)
})

test("repository documentation samples and relative Markdown links pass", () => {
  const { errors, stats } = runDocSamplesCheck()
  assert.ok(stats.compiledTsx >= 10, "expected to compile repository tsx samples")
  assert.ok(stats.typeChecked >= 20, "expected to type-check repository ts/tsx samples")
  assert.ok(stats.markdownFiles >= 50, "expected to scan tracked Markdown/MDX files")
  assert.deepEqual(errors, [])
})
