// Ardo generates the /core-api/ pages from TSDoc but writes no `description`
// into their frontmatter, so every page fell back to the site description.
// This Vite plugin fills it in as the Markdown is loaded: the summary paragraph
// under the page heading, or `fallback` for the index, which has none.

const MAX_LENGTH = 160

/** Plain text of one Markdown paragraph: links, code spans and emphasis unwrapped. */
function plainText(markdown) {
  return markdown
    .replace(/\[([^\]]*)\]\([^)]*\)/gu, "$1")
    .replace(/`([^`]*)`/gu, "$1")
    .replace(/(\*\*|__|\*)(\S(?:[^*_]*\S)?)\1/gu, "$2")
    .replace(/\s+/gu, " ")
    .trim()
}

/** Shortens text to the last full sentence, or word, that fits search snippets. */
function shorten(text) {
  if (text.length <= MAX_LENGTH) return text
  const head = text.slice(0, MAX_LENGTH)
  const sentenceEnd = [...text.slice(0, MAX_LENGTH + 1).matchAll(/[.!?](?=\s)/gu)].at(-1)?.index
  if (sentenceEnd != null && sentenceEnd >= 40) return head.slice(0, sentenceEnd + 1)
  return `${head.slice(0, head.lastIndexOf(" ")).replace(/[\s,;:]+$/u, "")}…`
}

/**
 * The summary of a generated API page: the first prose paragraph after its
 * `# Title`, as plain text. Undefined when the heading is followed by code,
 * a list, a table or another heading instead.
 *
 * @param {string} body Markdown without frontmatter.
 * @returns {string | undefined}
 */
export function apiSummary(body) {
  const lines = body.split(/\r?\n/u)
  const heading = lines.findIndex((line) => line.startsWith("# "))
  if (heading === -1) return undefined
  const blocks = lines
    .slice(heading + 1)
    .join("\n")
    .split(/\n\s*\n/u)
  for (const block of blocks) {
    const trimmed = block.trim()
    if (trimmed === "") continue
    // A deprecation note comes first when present; the summary follows it.
    if (trimmed.startsWith(">")) continue
    if (/^(?:#|```|~~~|[-*+] |\d+\. |\||<)/u.test(trimmed)) return undefined
    const text = plainText(trimmed)
    return text === "" ? undefined : shorten(text)
  }
  return undefined
}

/**
 * Adds a `description` to a generated page's frontmatter. Pages that already
 * have one, or have no frontmatter, come back unchanged.
 *
 * @param {string} source
 * @param {string} fallback Used when the page has no summary paragraph.
 * @returns {string}
 */
export function withApiDescription(source, fallback) {
  const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u.exec(source)
  if (frontmatter == null) return source
  if (/^description\s*:/mu.test(frontmatter[1])) return source
  const description = apiSummary(source.slice(frontmatter[0].length)) ?? fallback
  const openingEnd = source.indexOf("\n") + 1
  return `${source.slice(0, openingEnd)}description: ${JSON.stringify(description)}\n${source.slice(openingEnd)}`
}

/**
 * @param {{ dir: string, fallback: string }} options `dir` is the absolute
 *   directory Ardo writes the API pages to.
 */
export function apiDescriptions({ dir, fallback }) {
  // Vite module ids use forward slashes on every platform.
  const prefix = dir.replaceAll("\\", "/").replace(/\/?$/u, "/")
  return {
    name: "naos-docs:api-descriptions",
    // Before Ardo compiles the Markdown, so its meta tags see the description.
    enforce: "pre",
    transform(source, id) {
      const file = id.split("?", 1)[0].replaceAll("\\", "/")
      if (!file.endsWith(".md") || !file.startsWith(prefix)) return undefined
      const code = withApiDescription(source, fallback)
      return code === source ? undefined : { code, map: null }
    },
  }
}
