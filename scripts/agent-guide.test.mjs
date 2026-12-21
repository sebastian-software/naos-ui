import assert from "node:assert/strict"
import test from "node:test"

import { checkAgentGuide, fenceLanguage, isStarterPath, renderAgentGuide } from "./agent-guide.mjs"

test("docs/agents.md shows every templates/starter file exactly as it is", () => {
  const { errors, upToDate } = checkAgentGuide()
  assert.deepEqual(errors, [])
  assert.ok(
    upToDate,
    "docs/agents.md is out of date with templates/starter; run pnpm sync:agent-guide",
  )
})

test("renderAgentGuide rewrites each file block from the starter", () => {
  const guide = [
    "# Guide",
    "",
    "### `a.json`",
    "",
    "```json",
    '{ "old": true }',
    "```",
    "",
    "### `src/b.ts`",
    "```ts",
    "```",
    "",
  ].join("\n")
  const files = new Map([
    ["a.json", '{ "new": true }\n'],
    ["src/b.ts", "export const b = 1\n"],
  ])
  const { text, errors } = renderAgentGuide(guide, files)
  assert.deepEqual(errors, [])
  assert.equal(
    text,
    [
      "# Guide",
      "",
      "### `a.json`",
      "",
      "```json",
      '{ "new": true }',
      "```",
      "",
      "### `src/b.ts`",
      "```ts",
      "export const b = 1",
      "```",
      "",
    ].join("\n"),
  )
})

test("renderAgentGuide reports missing, extra, duplicate and unfenced files", () => {
  const guide = [
    "### `gone.ts`",
    "```ts",
    "```",
    "### `kept.ts`",
    "```ts",
    "```",
    "### `kept.ts`",
    "```ts",
    "```",
    "### `bare.ts`",
    "Some prose instead of a block.",
  ].join("\n")
  const files = new Map([
    ["kept.ts", "export {}\n"],
    ["bare.ts", "export {}\n"],
    ["new.ts", "export {}\n"],
  ])
  const { errors } = renderAgentGuide(guide, files)
  assert.deepEqual(errors, [
    "docs/agents.md shows gone.ts, which templates/starter does not have",
    "docs/agents.md shows kept.ts more than once",
    "docs/agents.md: the heading for bare.ts is not followed by a code block",
    "docs/agents.md is missing templates/starter/new.ts (add a ### `new.ts` block)",
  ])
})

test("renderAgentGuide widens the fence when a file contains one", () => {
  const files = new Map([["notes.md", "```sh\nls\n```\n"]])
  const { text } = renderAgentGuide("### `notes.md`\n```\n```", files)
  assert.equal(text, "### `notes.md`\n````\n```sh\nls\n```\n````")
})

test("fenceLanguage names the language from the last extension", () => {
  assert.equal(fenceLanguage("src/app-counter.wc.tsx"), "tsx")
  assert.equal(fenceLanguage("src/app-counter.wc.tsx.d.ts"), "ts")
  assert.equal(fenceLanguage(".gitignore"), "")
})

test("renderAgentGuide ignores file headings inside other code blocks", () => {
  const guide = ["````md", "### `a.ts`", "```ts", "```", "````", "### `a.ts`", "```ts", "```"].join(
    "\n",
  )
  const { text, errors } = renderAgentGuide(guide, new Map([["a.ts", "export {}\n"]]))
  assert.deepEqual(errors, [])
  assert.equal(
    text,
    [
      "````md",
      "### `a.ts`",
      "```ts",
      "```",
      "````",
      "### `a.ts`",
      "```ts",
      "export {}",
      "```",
    ].join("\n"),
  )
})

test("renderAgentGuide does not take an inline code span for a fence", () => {
  const guide = ["### `bare.ts`", "```inline``` prose", "### `kept.ts`", "```ts", "```"].join("\n")
  const files = new Map([
    ["bare.ts", "export {}\n"],
    ["kept.ts", "export {}\n"],
  ])
  const { errors } = renderAgentGuide(guide, files)
  assert.deepEqual(errors, [
    "docs/agents.md: the heading for bare.ts is not followed by a code block",
  ])
})

test("renderAgentGuide stops at an unclosed block and keeps the rest", () => {
  const guide = ["### `a.ts`", "```ts", "### `b.ts`", "```ts"].join("\n")
  const files = new Map([["a.ts", "export {}\n"]])
  const { text, errors } = renderAgentGuide(guide, files)
  assert.deepEqual(errors, ["docs/agents.md: the code block for a.ts is never closed"])
  assert.equal(text, guide)
})

test("renderAgentGuide renders empty and CRLF files", () => {
  const files = new Map([
    ["empty.txt", ""],
    ["crlf.ts", "const x = 1\r\nconst y = 2\r\n"],
  ])
  const { text } = renderAgentGuide("### `empty.txt`\n```\n```\n### `crlf.ts`\n```\n```", files)
  assert.equal(
    text,
    "### `empty.txt`\n```\n```\n### `crlf.ts`\n```ts\nconst x = 1\nconst y = 2\n```",
  )
})

test("isStarterPath leaves out install, build and file-browser leftovers", () => {
  assert.ok(isStarterPath("src/main.ts"))
  assert.ok(isStarterPath(".gitignore"))
  for (const path of [
    "node_modules/vite/package.json",
    "dist/index.html",
    ".DS_Store",
    "src/.DS_Store",
    "pnpm-lock.yaml",
    "package-lock.json",
  ]) {
    assert.ok(!isStarterPath(path), path)
  }
})
