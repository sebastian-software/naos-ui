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
  let pendingComment = false

  // The last output chunk: one character, or a whole escape such as `\:`.
  const lastChar = (): string => (out.length > 0 ? out[out.length - 1]! : "")
  // Emits the space the next token (at `index`) needs, if any. A comment is not
  // whitespace: it only needs a space where its removal would fuse two tokens.
  const separate = () => {
    const prev = lastChar()
    if (
      pendingSpace
        ? needsSpaceBefore(prev, css[index]!, parenDepth)
        : pendingComment && (isEmptyValue(prev, css[index]!) || wouldFuse(prev, css, index))
    ) {
      out.push(" ")
    }
    pendingSpace = false
    pendingComment = false
  }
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
      pendingComment = true
      continue
    }

    // Keep an escape in one piece, so `\:` or `\{` never reads as a delimiter.
    // Whitespace that ends a hex escape belongs to it.
    if (ch === "\\") {
      separate()
      const escape = /^\\(?:[0-9a-f]{1,6}(?:\r\n|\s)?|[^])/i.exec(css.slice(index, index + 9))
      const chunk = escape ? escape[0] : ch
      out.push(chunk)
      index += chunk.length
      continue
    }

    // Preserve quoted strings verbatim.
    if (ch === '"' || ch === "'") {
      separate()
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
      separate()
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
      separate()
      while (lastChar() === ";") {
        out.pop()
      }
      out.push("}")
      index += 1
      continue
    }

    if (ch === "(") {
      separate()
      parenDepth += 1
      out.push("(")
      index += 1
      continue
    }

    if (ch === ")") {
      separate()
      parenDepth = Math.max(0, parenDepth - 1)
      out.push(")")
      index += 1
      continue
    }

    separate()
    out.push(ch)
    index += 1
  }

  return out.join("").trim()
}

function isWhitespace(ch: string): boolean {
  return ch === " " || ch === "\t" || ch === "\n" || ch === "\r" || ch === "\f"
}

/**
 * Whether a declaration ends right after its `:`. An empty custom property
 * value needs its whitespace: `--x: ;` is valid, `--x:;` is not everywhere.
 */
function isEmptyValue(prev: string, next: string): boolean {
  return prev === ":" && (next === ";" || next === "}" || next === ")" || next === "!")
}

/** Matches an output chunk or character that can be part of a name or number. */
const namePart = /^[\w\\\u0080-\uffff-]/

/**
 * Whether the token at `index` would merge with the one ending in `prev` when
 * nothing separates them, following the serialization table of CSS Syntax 3.
 */
function wouldFuse(prev: string, css: string, index: number): boolean {
  if (!prev) {
    return false
  }
  const next = css[index]!
  // `1px|solid`, `a|b`, and `and|(`, which would become a function.
  if (namePart.test(prev) && (namePart.test(next) || next === "(")) {
    return true
  }
  // `#|id` and `@|media`.
  if ((prev === "#" || prev === "@") && namePart.test(next)) {
    return true
  }
  // `+|1`, `.|5`, `1|.5`, `1|%`.
  if ((prev === "+" || prev === ".") && /\d/.test(next)) {
    return true
  }
  if (/^[\d+-]$/.test(prev) && next === "." && /\d/.test(css[index + 1] ?? "")) {
    return true
  }
  if (/^\d$/.test(prev) && next === "%") {
    return true
  }
  // `/|*` would open a comment.
  return prev === "/" && next === "*"
}

function needsSpaceBefore(prev: string, next: string, parenDepth: number): boolean {
  if (!prev) {
    return false
  }
  if (isEmptyValue(prev, next)) {
    return true
  }
  if (next === "{" || next === "}" || next === ";" || next === "," || next === ")") {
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
  if (parenDepth === 0 && (prev === ">" || prev === "+" || prev === "~")) {
    return false
  }
  if (parenDepth === 0 && (next === ">" || next === "+" || next === "~")) {
    return false
  }
  // Inside declarations, space after `:` is optional (`--x: 1` is `--x:1`)
  // except for an empty custom property value, which returned above.
  if (prev === ":" && next !== ":" && next !== "(") {
    return false
  }
  return true
}
