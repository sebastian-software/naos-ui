import assert from "node:assert/strict"
import test from "node:test"

import { apiDescriptions, apiSummary, withApiDescription } from "./api-descriptions.mjs"

const FALLBACK = "Reference for @naos-ui/core."

function page(body, frontmatter = 'title: "effect"\neditLink: false') {
  return `---\n${frontmatter}\n---\n\n${body}`
}

test("apiSummary takes the first paragraph after the heading as plain text", () => {
  const body = [
    "# onConnected",
    "",
    "Run `callback` each time the host connects. Use it with",
    "[onDisconnected](/core-api/functions/ondisconnected) for **connection** work.",
    "",
    "```ts",
    "onConnected(callback: () => void): void",
    "```",
  ].join("\n")
  assert.equal(
    apiSummary(body),
    "Run callback each time the host connects. Use it with onDisconnected for connection work.",
  )
})

test("apiSummary skips a deprecation note and stops at code or headings", () => {
  assert.equal(
    apiSummary("# old\n\n> **Deprecated** Use new.\n\nDoes the old thing."),
    "Does the old thing.",
  )
  assert.equal(
    apiSummary("# formControlKey\n\n```ts\nconst formControlKey: unique symbol\n```"),
    undefined,
  )
  assert.equal(apiSummary("# Core authoring API\n\n## `@naos-ui/core`\n\n- [a](/a)"), undefined)
  assert.equal(apiSummary("No heading at all."), undefined)
})

test("apiSummary shortens long summaries at a sentence or word", () => {
  const sentence = "Return the lifecycle handle of the current element and its render root."
  const second = "Then one long sentence follows here and runs on well past the length limit."
  assert.equal(apiSummary(`# host\n\n${sentence} ${second} ${second}`), `${sentence} ${second}`)
  assert.equal(apiSummary(`# host\n\n${sentence} ${second.repeat(2)}`), sentence)

  const words = `Return ${"handle, ".repeat(40)}done.`
  const short = apiSummary(`# host\n\n${words}`)
  assert.ok(short.length <= 161, short)
  assert.match(short, /handle…$/u)
})

test("withApiDescription adds the summary or the fallback to the frontmatter", () => {
  const withSummary = withApiDescription(page("# effect\n\nRun a side effect."), FALLBACK)
  assert.equal(
    withSummary,
    page(
      "# effect\n\nRun a side effect.",
      'description: "Run a side effect."\ntitle: "effect"\neditLink: false',
    ),
  )

  const index = withApiDescription(page("# Core authoring API\n\n## Types"), FALLBACK)
  assert.match(index, /^---\ndescription: "Reference for @naos-ui\/core\."\n/u)
})

test("withApiDescription keeps an existing description and pages without frontmatter", () => {
  const described = page("# effect\n\nRun a side effect.", 'title: "effect"\ndescription: "Mine."')
  assert.equal(withApiDescription(described, FALLBACK), described)
  assert.equal(withApiDescription("# effect\n\nRun.", FALLBACK), "# effect\n\nRun.")
})

test("withApiDescription writes quotes as a valid YAML string", () => {
  const source = withApiDescription(page('# For\n\nUse `motion="flip"` here.'), FALLBACK)
  assert.match(source, /^description: "Use motion=\\"flip\\" here\."$/mu)
})

test("the plugin only touches Markdown in the API directory", () => {
  const plugin = apiDescriptions({ dir: "/site/app/routes/core-api", fallback: FALLBACK })
  const source = page("# effect\n\nRun a side effect.")
  const transform = (id) => plugin.transform(source, id)?.code
  assert.match(transform("/site/app/routes/core-api/functions/effect.md"), /description:/u)
  assert.match(transform("/site/app/routes/core-api/index.md?import"), /description:/u)
  assert.equal(transform("/site/app/routes/guide/intro.md"), undefined)
  assert.equal(transform("/site/app/routes/core-api-other/page.md"), undefined)
  assert.equal(transform("/site/app/routes/core-api/functions/effect.tsx"), undefined)
})

test("the plugin matches Vite ids against a Windows directory", () => {
  const plugin = apiDescriptions({ dir: "C:\\site\\app\\routes\\core-api\\", fallback: FALLBACK })
  const source = page("# effect\n\nRun a side effect.")
  assert.match(
    plugin.transform(source, "C:/site/app/routes/core-api/effect.md").code,
    /description:/u,
  )
})
