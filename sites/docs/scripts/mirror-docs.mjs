// Publishes repository Markdown guides on the docs site. The Markdown files
// stay the single source; this script copies them into app/routes before each
// docs build (the copies are gitignored) and rewrites their relative links:
// links to another mirrored page or to a site route stay on the site, and
// every other repository link points at GitHub.
import { existsSync, statSync } from "node:fs"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { dirname, posix, relative, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const siteRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const repoRoot = resolve(siteRoot, "../..")
const routesRoot = resolve(siteRoot, "app/routes")
const github = "https://github.com/sebastian-software/naos-ui"

/** Mirrored pages. `route` is the URL path below the site root. */
export const mirroredPages = [
  {
    // Ardo also publishes this page's Markdown at /agents.md and lists it in
    // /llms.txt, the URL the quickstart tells people to give their agent.
    source: "docs/agents.md",
    route: "agents",
    title: "Create a Naos Project",
    description:
      "Step-by-step setup guide for coding agents: every file, command and check for a new Naos + Vite project.",
    order: 0,
  },
  {
    source: "packages/router/README.md",
    route: "guide/router",
    title: "Router",
    description:
      "Routes, loaders, actions, prefetch, server rendering and current limits of @naos-ui/router.",
    order: 7,
  },
  {
    source: "docs/data.md",
    route: "guide/data",
    title: "Data Resources",
    description: "Fetch, paginated, paged-window and subscription resources from @naos-ui/data.",
    order: 8,
  },
  {
    source: "docs/actions.md",
    route: "guide/actions",
    title: "Actions",
    description: "Form actions, pending state and optimistic updates with @naos-ui/actions.",
    order: 9,
  },
  {
    source: "docs/accessibility.md",
    route: "guide/accessibility",
    title: "Accessibility",
    description:
      "What the primitives and the router do for accessibility today, and the known gaps.",
    order: 10,
  },
  {
    source: "docs/migration-2.md",
    route: "guide/migration-2",
    title: "Migrating from 1.x to 2.0",
    description: "Opt-in attribute reflection and the update behavior to check when you upgrade.",
    order: 11,
  },
  {
    source: "docs/cli.md",
    route: "reference/cli",
    title: "CLI",
    description: "The naos compile, prerender and info commands.",
    order: 4,
  },
  {
    source: "docs/troubleshooting.md",
    route: "reference/troubleshooting",
    title: "Troubleshooting",
    description: "Runtime, loader and build error messages with their causes and fixes.",
    order: 5,
  },
  {
    source: "docs/compiler-diagnostics.md",
    route: "reference/compiler-diagnostics",
    title: "Compiler Diagnostics",
    description: "Every NAOS_* diagnostic code the compiler emits.",
    order: 6,
  },
  {
    source: "docs/compiler-limitations.md",
    route: "reference/compiler-limitations",
    title: "Compiler Limitations",
    description: "The TSX subset the Naos compiler accepts and what it rejects.",
    order: 7,
  },
  {
    source: "docs/platform-support.md",
    route: "reference/platform-support",
    title: "Platform Support",
    description: "Node versions, compiler platforms and the browser features Naos relies on.",
    order: 8,
  },
  {
    source: "docs/security.md",
    route: "reference/security",
    title: "Security",
    description:
      "How Naos handles untrusted values in bindings, prerendered HTML and router snapshots.",
    order: 9,
  },
]

const routeBySource = new Map([
  ...mirroredPages.map((page) => [page.source, page.route]),
  // Repository pages whose content the site already covers in its own page.
  ["docs/testing.md", "guide/testing"],
])

/** The site route for a repository path, if the site publishes it. */
function siteRouteFor(repoPath) {
  const mirrored = routeBySource.get(repoPath)
  if (mirrored) return mirrored
  const routesPrefix = "sites/docs/app/routes/"
  if (repoPath.startsWith(routesPrefix) && /\.mdx?$/.test(repoPath)) {
    return repoPath.slice(routesPrefix.length).replace(/\.mdx?$/, "")
  }
  return undefined
}

function rewriteTarget(target, page) {
  if (/^(?:[a-z][a-z0-9+.-]*:|#|\/\/)/i.test(target)) return target
  const hashIndex = target.indexOf("#")
  const path = hashIndex === -1 ? target : target.slice(0, hashIndex)
  const hash = hashIndex === -1 ? "" : target.slice(hashIndex)
  if (!path) return target

  const repoPath = posix.normalize(posix.join(posix.dirname(page.source), path))
  if (repoPath.startsWith("..")) {
    throw new Error(`${page.source}: link ${target} leaves the repository`)
  }
  const absolute = resolve(repoRoot, repoPath)
  if (!existsSync(absolute)) {
    throw new Error(`${page.source}: link ${target} points at a missing file`)
  }

  const route = siteRouteFor(repoPath)
  if (route) {
    // Root-relative, like the hand-written pages; Ardo applies the site base.
    return `/${route}/${hash}`
  }
  const kind = statSync(absolute).isDirectory() ? "tree" : "blob"
  return `${github}/${kind}/main/${repoPath.replace(/\/$/, "")}${hash}`
}

/** Rewrites inline links in prose: never inside code spans or fenced code blocks. */
export function rewriteMarkdown(markdown, page) {
  // The open fence ("```" or "~~~", three or more), closed only by a line
  // with at least as many of the same character and nothing else.
  let fence = null
  const blocks = []
  for (const line of markdown.split("\n")) {
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line)
    let code = fence !== null
    if (fence) {
      if (marker && marker[1][0] === fence[0] && marker[1].length >= fence.length) {
        if (marker[2].trim() === "") fence = null
      }
      // A backtick fence's info string can't contain backticks.
    } else if (marker && !(marker[1][0] === "`" && marker[2].includes("`"))) {
      fence = marker[1]
      code = true
    }
    const last = blocks.at(-1)
    if (last?.code === code) last.lines.push(line)
    else blocks.push({ code, lines: [line] })
  }
  return blocks
    .map(({ code, lines }) => (code ? lines.join("\n") : rewriteProse(lines.join("\n"), page)))
    .join("\n")
}

/**
 * Rewrites the links in a run of prose lines. Code spans are set aside first,
 * so link-like text inside them stays as written, while link text that
 * contains a code span or wraps onto the next line is still rewritten.
 * Paragraphs are handled one at a time, since a code span can't cross a
 * blank line.
 */
function rewriteProse(prose, page) {
  return prose
    .split(/(\n[ \t]*\n)/)
    .map((part, index) => (index % 2 ? part : rewriteParagraph(part, page)))
    .join("")
}

function rewriteParagraph(paragraph, page) {
  const spans = []
  const masked = maskCodeSpans(paragraph, (span) => {
    spans.push(span)
    return `\uE000${spans.length - 1}\uE000`
  })
  return (
    masked
      // The site renders Markdown without raw HTML; the GitHub anchors these
      // tags add aren't needed there.
      .replace(/[ \t]*<a name="[^"]*"><\/a>/g, "")
      .replace(
        /(\[[^\]]*\])\(([^)\s]+)((?:\s+"[^"]*")?)\)/g,
        (_, text, target, title) => `${text}(${rewriteTarget(target, page)}${title})`,
      )
      .replace(/\uE000(\d+)\uE000/g, (_, index) => spans[Number(index)])
  )
}

/**
 * Replaces each code span with `replace(span)`, following CommonMark: a run
 * of N backticks opens a span that the next run of exactly N backticks
 * closes. A run without a closing partner is plain text, and a
 * backslash-escaped backtick outside a span doesn't open one.
 */
function maskCodeSpans(text, replace) {
  let output = ""
  let index = 0
  while (index < text.length) {
    const char = text[index]
    if (char === "\\" && text[index + 1] === "`") {
      output += "\\`"
      index += 2
      continue
    }
    if (char !== "`") {
      output += char
      index += 1
      continue
    }
    const run = /^`+/.exec(text.slice(index))[0]
    const closing = new RegExp(`(?<!\`)${run}(?!\`)`, "g")
    closing.lastIndex = index + run.length
    const match = closing.exec(text)
    if (match) {
      output += replace(text.slice(index, match.index + run.length))
      index = match.index + run.length
    } else {
      output += run
      index += run.length
    }
  }
  return output
}

function frontmatter(page) {
  const quote = (value) => JSON.stringify(value)
  return [
    "---",
    `title: ${quote(page.title)}`,
    `description: ${quote(page.description)}`,
    `order: ${page.order}`,
    "---",
    "",
  ].join("\n")
}

async function mirror() {
  for (const page of mirroredPages) {
    const source = await readFile(resolve(repoRoot, page.source), "utf8")
    // The frontmatter title names the page; drop the source's own H1 so the
    // site shows one heading with the site's title.
    const body = source.replace(/^# .*\n+/, "")
    const output = resolve(routesRoot, `${page.route}.md`)
    await mkdir(dirname(output), { recursive: true })
    await writeFile(output, `${frontmatter(page)}# ${page.title}\n\n${rewriteMarkdown(body, page)}`)
  }
  console.log(`Mirrored ${mirroredPages.length} pages into ${relative(siteRoot, routesRoot)}`)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await mirror()
}
