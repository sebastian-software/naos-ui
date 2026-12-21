import assert from "node:assert/strict"
import test from "node:test"

import { checkAgentGuide, fenceLanguage, renderAgentGuide } from "./agent-guide.mjs"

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
