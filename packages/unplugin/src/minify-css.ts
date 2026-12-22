export type CssTransformFn = (
  input: string,
  options: { loader: "css"; minify: boolean },
) => Promise<{ code: string }>

let cachedEsbuildTransform: Promise<CssTransformFn | null> | null = null

async function loadOptionalEsbuildTransform(): Promise<CssTransformFn | null> {
  if (!cachedEsbuildTransform) {
    cachedEsbuildTransform = import("esbuild")
      .then((mod) => (typeof mod.transform === "function" ? mod.transform : null))
      .catch(() => null)
  }
  return cachedEsbuildTransform
}

/**
 * Minifies `?inline` Shadow DOM CSS for production bundles.
 *
 * Uses esbuild's CSS minifier when available (via the active esbuild host or
 * an optional workspace `esbuild` install), and falls back to a zero-dependency
 * tokenizer that preserves Shadow DOM selectors (`:host`, `::part()`,
 * `::slotted()`), `@starting-style`, CSS nesting, `calc()`, and custom
 * properties.
 */
export async function minifyInlineCss(css: string, transformCss?: CssTransformFn): Promise<string> {
  const transform = transformCss ?? (await loadOptionalEsbuildTransform())
  if (transform) {
    const result = await transform(css, { loader: "css", minify: true })
    return result.code.trimEnd()
  }
  return minifyCssFallback(css)
}

/**
 * Zero-dependency CSS minifier used when `esbuild` is not installed.
 * Strips comments and collapses insignificant whitespace while keeping
 * strings, `url(...)`, `calc(...)` math operators, custom properties,
 * Shadow DOM selectors, `@starting-style`, and nesting intact.
 */
export function minifyCssFallback(css: string): string {
  const out: string[] = []
  let index = 0
  let parenDepth = 0
  let pendingSpace = false

  const lastChar = (): string => (out.length > 0 ? out[out.length - 1]! : "")
  const push = (chunk: string) => {
    for (let j = 0; j < chunk.length; j += 1) {
      out.push(chunk[j]!)
    }
  }

  while (index < css.length) {
    const ch = css[index]!

    // Strip /* ... */ comments outside strings and url().
    if (ch === "/" && css[index + 1] === "*") {
      const end = css.indexOf("*/", index + 2)
      index = end === -1 ? css.length : end + 2
      if (out.length > 0) {
        pendingSpace = true
      }
      continue
    }

    // Preserve quoted strings verbatim.
    if (ch === '"' || ch === "'") {
      if (pendingSpace && needsSpaceBefore(lastChar(), ch, parenDepth)) {
        out.push(" ")
      }
      pendingSpace = false
      const quote = ch
      out.push(quote)
      index += 1
      while (index < css.length) {
        const inner = css[index]!
        out.push(inner)
        index += 1
        if (inner === "\\" && index < css.length) {
          out.push(css[index]!)
          index += 1
          continue
        }
        if (inner === quote) {
          break
        }
      }
      continue
    }

    // Preserve url(...) contents verbatim.
    if (
      (ch === "u" || ch === "U") &&
      css.slice(index, index + 4).toLowerCase() === "url(" &&
      (index === 0 || !/[A-Za-z0-9_-]/.test(css[index - 1]!))
    ) {
      if (pendingSpace && needsSpaceBefore(lastChar(), ch, parenDepth)) {
        out.push(" ")
      }
      pendingSpace = false
      push(css.slice(index, index + 4))
      index += 4
      let urlQuote: string | null = null
      while (index < css.length) {
        const inner = css[index]!
        out.push(inner)
        index += 1
        if (inner === "\\" && index < css.length) {
          out.push(css[index]!)
          index += 1
          continue
        }
        if (urlQuote) {
          if (inner === urlQuote) {
            urlQuote = null
          }
        } else if (inner === '"' || inner === "'") {
          urlQuote = inner
        } else if (inner === ")") {
          break
        }
      }
      continue
    }

    // Collapse whitespace runs.
    if (isWhitespace(ch)) {
      while (index < css.length && isWhitespace(css[index]!)) {
        index += 1
      }
      if (out.length > 0) {
        pendingSpace = true
      }
      continue
    }

    // Drop trailing semicolon directly before a closing brace.
    if (ch === "}") {
      while (out.length > 0 && (lastChar() === " " || lastChar() === ";")) {
        out.pop()
      }
      pendingSpace = false
      out.push("}")
      index += 1
      continue
    }

    if (ch === "(") {
      if (pendingSpace && needsSpaceBefore(lastChar(), ch, parenDepth)) {
        out.push(" ")
      }
      pendingSpace = false
      parenDepth += 1
      out.push("(")
      index += 1
      continue
    }

    if (ch === ")") {
      pendingSpace = false
      parenDepth = Math.max(0, parenDepth - 1)
      out.push(")")
      index += 1
      continue
    }

    if (pendingSpace && needsSpaceBefore(lastChar(), ch, parenDepth)) {
      out.push(" ")
    }
    pendingSpace = false
    out.push(ch)
    index += 1
  }

  return out.join("").trim()
}

function isWhitespace(ch: string): boolean {
  return ch === " " || ch === "\t" || ch === "\n" || ch === "\r" || ch === "\f"
}

function needsSpaceBefore(prev: string, next: string, parenDepth: number): boolean {
  if (!prev) {
    return false
  }
  // Never drop spaces around math operators inside calc()/min()/max()/clamp().
  if (parenDepth > 0 && (prev === "+" || prev === "-" || next === "+" || next === "-")) {
    return true
  }
  // Safe delimiters whose adjacent whitespace is never semantically required
  // (note `:` is intentionally excluded for `next` so descendant pseudo
  // selectors like `.card :where(a)` keep their combinator space).
  if (prev === "{" || prev === "}" || prev === ";" || prev === "," || prev === "(") {
    return false
  }
  if (next === "{" || next === "}" || next === ";" || next === "," || next === ")") {
    return false
  }
  if (parenDepth === 0 && (prev === ">" || prev === "+" || prev === "~")) {
    return false
  }
  if (parenDepth === 0 && (next === ">" || next === "+" || next === "~")) {
    return false
  }
  // Inside declarations, space after `:` is optional except when a custom
  // property has an empty value (`--x: ;`, handled by keeping space before `;`
  // only if needed — `next === ";"` is already false above; for `--x: 1`,
  // stripping space after `:` yields `--x:1`, valid in CSS).
  if (prev === ":" && next !== ":" && next !== "(") {
    return false
  }
  return true
}
