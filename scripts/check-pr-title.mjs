// Checks that a pull request title is a Conventional Commits 1.0.0 header.
// PRs are squash-merged, so the header lands on main, where release-please
// derives the version and the changelog from it. It skips a header it can't
// parse: `feat!(compiler): …` once dropped a breaking change (#574).
//
// Run: PR_TITLE="feat(scope)!: …" node scripts/check-pr-title.mjs
//
// COMMIT_TITLE is optional. GitHub takes the squash title of a PR with exactly
// one commit from that commit instead of the PR title, so CI passes it then.

import { fileURLToPath } from "node:url"

export const commitTypes = Object.freeze([
  "feat",
  "fix",
  "chore",
  "docs",
  "refactor",
  "perf",
  "test",
  "build",
  "ci",
  "style",
  "revert",
])

const HEADER = new RegExp(
  `^(?:${commitTypes.join("|")})(?:\\([^()\\s](?:[^()\\r\\n]*[^()\\s])?\\))?!?: \\S.*$`,
)
const MISPLACED_BANG = /^([a-z]+)!(\([^()]*\)):/i

/** Returns why `title` is not a valid header, or undefined when it is one. */
export function conventionalTitleError(title) {
  if (HEADER.test(title)) return undefined
  const misplaced = MISPLACED_BANG.exec(title)
  if (misplaced) {
    return `put the breaking-change "!" after the scope: "${misplaced[1]}${misplaced[2]}!:"`
  }
  return `use "type(scope)!: description" (scope and "!" optional) with one of these types: ${commitTypes.join(", ")}`
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const titles = [["Pull request title", process.env.PR_TITLE ?? ""]]
  if (process.env.COMMIT_TITLE) titles.push(["Title of the only commit", process.env.COMMIT_TITLE])
  for (const [label, title] of titles) {
    const error = conventionalTitleError(title)
    // JSON quoting keeps a crafted title from starting a workflow command line.
    if (error) {
      console.error(
        `${label} ${JSON.stringify(title)} is not a Conventional Commits header: ${error}`,
      )
      process.exitCode = 1
    } else {
      console.log(`${label} ok: ${JSON.stringify(title)}`)
    }
  }
}
