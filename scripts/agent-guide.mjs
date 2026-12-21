// Keeps the agent setup guide (docs/agents.md) in step with the starter project
// (templates/starter). The starter is the source: each guide heading of the form
// ### `path` is followed by a fenced block that holds that starter file, and
// this script rewrites those blocks from the files on disk.
//
// Run: pnpm sync:agent-guide          rewrite the guide's file blocks
//      pnpm sync:agent-guide --check  fail if the guide is out of date

import { readdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join, relative, resolve, sep } from "node:path"
import { fileURLToPath } from "node:url"

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), "..")
export const starterDir = join(rootDir, "templates", "starter")
export const guidePath = join(rootDir, "docs", "agents.md")

// What a local install or build leaves in the starter; never part of the guide.
const ignoredDirectories = new Set(["node_modules", "dist"])

const fenceLanguages = new Map([
  [".css", "css"],
  [".html", "html"],
  [".json", "json"],
  [".ts", "ts"],
  [".tsx", "tsx"],
])

/** Starter files as a Map of POSIX path → contents, in path order. */
export function readStarterFiles(dir = starterDir) {
  const files = new Map()
  const entries = readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(dir, join(entry.parentPath, entry.name)).split(sep).join("/"))
    .filter((path) => !path.split("/").some((segment) => ignoredDirectories.has(segment)))
    .toSorted()
  for (const path of entries) {
    files.set(path, readFileSync(join(dir, path), "utf8").replace(/\r\n/g, "\n"))
  }
  return files
}

/** The fence language for a starter file: the last extension, or none. */
export function fenceLanguage(path) {
  const extension = /\.[^./]+$/.exec(path)?.[0] ?? ""
  return fenceLanguages.get(extension) ?? ""
}

const FILE_HEADING = /^### `([^`]+)`$/
const FENCE_OPEN = /^(`{3,}|~{3,})/

/**
 * Rewrites each file block in `guide` from `files` and reports guide headings
 * without a starter file, starter files without a heading, and headings not
 * followed by a fenced block.
 *
 * @param {string} guide
 * @param {Map<string, string>} files
 * @returns {{ text: string, errors: string[] }}
 */
export function renderAgentGuide(guide, files) {
  const lines = guide.replace(/\r\n/g, "\n").split("\n")
  const output = []
  const errors = []
  const seen = new Set()

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]
    output.push(line)
    const heading = FILE_HEADING.exec(line)
    if (!heading) continue

    const path = heading[1]
    if (seen.has(path)) errors.push(`docs/agents.md shows ${path} more than once`)
    seen.add(path)

    // The block must follow the heading, after blank lines only.
    let open = index + 1
    while (open < lines.length && lines[open].trim() === "") open += 1
    const fence = FENCE_OPEN.exec(lines[open] ?? "")?.[1]
    if (!fence) {
      errors.push(`docs/agents.md: the heading for ${path} is not followed by a code block`)
      continue
    }
    let close = open + 1
    while (close < lines.length && !isClosingFence(lines[close], fence)) close += 1
    if (close >= lines.length) {
      errors.push(`docs/agents.md: the code block for ${path} is never closed`)
      continue
    }

    const contents = files.get(path)
    if (contents === undefined) {
      errors.push(`docs/agents.md shows ${path}, which templates/starter does not have`)
      output.push(...lines.slice(index + 1, close + 1))
    } else {
      const body = contents.replace(/\n$/, "")
      const marker = fence[0].repeat(Math.max(3, longestRun(body, fence[0]) + 1))
      output.push(...lines.slice(index + 1, open))
      output.push(`${marker}${fenceLanguage(path)}`, ...body.split("\n"), marker)
    }
    index = close
  }

  for (const path of files.keys()) {
    if (!seen.has(path)) {
      errors.push(
        `docs/agents.md is missing templates/starter/${path} (add a ### \`${path}\` block)`,
      )
    }
  }
  return { text: output.join("\n"), errors }
}

function isClosingFence(line, fence) {
  const marker = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(line)?.[1]
  return marker !== undefined && marker[0] === fence[0] && marker.length >= fence.length
}

function longestRun(text, char) {
  let longest = 0
  for (const [run] of text.matchAll(new RegExp(`\\${char}+`, "g"))) {
    longest = Math.max(longest, run.length)
  }
  return longest
}

/** Renders docs/agents.md from the starter on disk. */
export function checkAgentGuide({ guide = guidePath, starter = starterDir } = {}) {
  const current = readFileSync(guide, "utf8").replace(/\r\n/g, "\n")
  const { text, errors } = renderAgentGuide(current, readStarterFiles(starter))
  return { current, text, errors, upToDate: errors.length === 0 && text === current }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const check = process.argv.includes("--check")
  const { current, text, errors } = checkAgentGuide()
  for (const error of errors) console.error(error)
  if (errors.length > 0) {
    process.exitCode = 1
  } else if (text === current) {
    console.log("docs/agents.md matches templates/starter")
  } else if (check) {
    console.error("docs/agents.md is out of date with templates/starter; run pnpm sync:agent-guide")
    process.exitCode = 1
  } else {
    writeFileSync(guidePath, text)
    console.log("Updated docs/agents.md from templates/starter")
  }
}
