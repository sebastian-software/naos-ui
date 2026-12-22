import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import test from "node:test"
import { fileURLToPath } from "node:url"

import { commitTypes, conventionalTitleError } from "./check-pr-title.mjs"

const script = fileURLToPath(new URL("check-pr-title.mjs", import.meta.url))

function run(env) {
  return spawnSync(process.execPath, [script], {
    encoding: "utf8",
    env: { ...process.env, PR_TITLE: "", COMMIT_TITLE: "", ...env },
  })
}

test("accepts every Conventional Commits header form for every type", () => {
  for (const type of commitTypes) {
    for (const prefix of [type, `${type}!`, `${type}(scope)`, `${type}(scope)!`]) {
      assert.equal(conventionalTitleError(`${prefix}: describe it`), undefined, prefix)
    }
  }
})

test("accepts titles this repository uses", () => {
  for (const title of [
    "feat(compiler)!: require explicit options.reflect",
    "perf(compiler,vite,unplugin): add compile mode",
    "chore(main): release naos-ui 2.0.0",
    "fix(deps): update dependency @ui-sdk/core to ^1.2.3",
    "docs: explain a: b (and c)!",
  ]) {
    assert.equal(conventionalTitleError(title), undefined, title)
  }
})

test("rejects a breaking-change marker before the scope and shows the fix", () => {
  const error = conventionalTitleError("feat!(compiler): require explicit options.reflect")
  assert.match(error, /feat\(compiler\)!:/)
})

test("rejects other malformed titles", () => {
  for (const title of [
    "",
    "Refresh compatible packages",
    "feature(compiler): unknown type",
    "Feat(compiler): uppercase type",
    "feat (compiler): space before the scope",
    "feat(compiler) !: space before the marker",
    "feat(compiler)!!: two markers",
    "feat(): empty scope",
    "feat( ): blank scope",
    "feat(compiler):missing space",
    "feat(compiler): ",
    "feat(compiler) missing colon",
    " feat: leading space",
    "feat: first line\nsecond line",
  ]) {
    assert.ok(conventionalTitleError(title), JSON.stringify(title))
  }
})

test("the command fails on a malformed PR title or only commit", () => {
  assert.equal(run({ PR_TITLE: "feat(compiler)!: ok" }).status, 0)
  assert.equal(run({ PR_TITLE: "feat(a): ok", COMMIT_TITLE: "fix(a): ok" }).status, 0)
  assert.equal(run({}).status, 1)
  assert.equal(run({ PR_TITLE: "feat!(compiler): no" }).status, 1)
  const commit = run({ PR_TITLE: "feat(compiler)!: ok", COMMIT_TITLE: "feat!(compiler): no" })
  assert.equal(commit.status, 1)
  assert.match(commit.stderr, /only commit/)
})
