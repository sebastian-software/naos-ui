import type { NativeStyleImport } from "@naos-ui/compiler"

/**
 * Cheaply extracts top-level default `?inline` CSS imports from a `.wc.tsx`
 * module without running a full compiler transform. Mirrors `naos-core`'s
 * `capture_style_imports`: only top-level `import <ident> ... from "<spec>"`
 * declarations whose specifier targets a `.css` path with an `inline` query
 * flag are returned; comments, strings, template literals, and regex literals
 * are skipped so lookalikes are never picked up.
 */
export function extractInlineStyleImports(source: string): NativeStyleImport[] {
  if (!source.includes(".css?")) {
    return []
  }

  const imports: NativeStyleImport[] = []
  const length = source.length
  let index = 0
  let braceDepth = 0
  let parenDepth = 0
  let bracketDepth = 0
  // Tracks nested `${...}` brace depths inside template literals.
  const templateBraceStack: number[] = []
  // Whether `/` at the current position begins a regex literal rather than division.
  let regexAllowed = true
  // Whether a top-level `import` keyword can start a statement here.
  let statementStart = true

  while (index < length) {
    const ch = source.charCodeAt(index)

    // Whitespace
    if (
      ch === 32 ||
      ch === 9 ||
      ch === 11 ||
      ch === 12 ||
      ch === 13 ||
      ch === 10 ||
      ch === 0xfeff
    ) {
      index += 1
      continue
    }

    // Comments
    if (ch === 47 /* / */ && index + 1 < length) {
      const next = source.charCodeAt(index + 1)
      if (next === 47 /* / */) {
        index = skipLineComment(source, index + 2)
        continue
      }
      if (next === 42 /* * */) {
        index = skipBlockComment(source, index + 2)
        continue
      }
      if (regexAllowed) {
        index = skipRegexLiteral(source, index + 1)
        regexAllowed = false
        statementStart = false
        continue
      }
    }

    // String literals
    if (ch === 34 /* " */ || ch === 39 /* ' */) {
      index = skipStringLiteral(source, index)
      regexAllowed = false
      statementStart = false
      continue
    }

    // Template literals
    if (ch === 96 /* ` */) {
      index = skipTemplateChunk(source, index + 1, braceDepth, templateBraceStack)
      regexAllowed = false
      statementStart = false
      continue
    }

    // Punctuation tracking
    if (ch === 123 /* { */) {
      braceDepth += 1
      index += 1
      regexAllowed = true
      statementStart = false
      continue
    }
    if (ch === 125 /* } */) {
      if (
        templateBraceStack.length > 0 &&
        templateBraceStack[templateBraceStack.length - 1] === braceDepth
      ) {
        templateBraceStack.pop()
        index = skipTemplateChunk(source, index + 1, braceDepth, templateBraceStack)
        regexAllowed = false
        statementStart = false
        continue
      }
      braceDepth = Math.max(0, braceDepth - 1)
      index += 1
      regexAllowed = true
      statementStart = braceDepth === 0 && parenDepth === 0 && bracketDepth === 0
      continue
    }
    if (ch === 40 /* ( */) {
      parenDepth += 1
      index += 1
      regexAllowed = true
      statementStart = false
      continue
    }
    if (ch === 41 /* ) */) {
      parenDepth = Math.max(0, parenDepth - 1)
      index += 1
      regexAllowed = false
      statementStart = false
      continue
    }
    if (ch === 91 /* [ */) {
      bracketDepth += 1
      index += 1
      regexAllowed = true
      statementStart = false
      continue
    }
    if (ch === 93 /* ] */) {
      bracketDepth = Math.max(0, bracketDepth - 1)
      index += 1
      regexAllowed = false
      statementStart = false
      continue
    }
    if (ch === 59 /* ; */) {
      index += 1
      regexAllowed = true
      statementStart = braceDepth === 0 && parenDepth === 0 && bracketDepth === 0
      continue
    }

    // Identifiers and keywords
    if (isIdentifierStart(ch)) {
      const start = index
      index += 1
      while (index < length && isIdentifierPart(source.charCodeAt(index))) {
        index += 1
      }
      const word = source.slice(start, index)

      if (
        word === "import" &&
        braceDepth === 0 &&
        parenDepth === 0 &&
        bracketDepth === 0 &&
        (statementStart || isAfterNewline(source, start))
      ) {
        const parsed = parseImportDeclaration(source, index)
        if (parsed) {
          if (parsed.styleImport) {
            imports.push(parsed.styleImport)
          }
          index = parsed.nextIndex
          regexAllowed = true
          statementStart = true
          continue
        }
      }

      regexAllowed = REGEX_PREFIX_KEYWORDS.has(word)
      statementStart = false
      continue
    }

    // Any other operator/punctuation
    index += 1
    regexAllowed =
      ch === 61 /* = */ ||
      ch === 44 /* , */ ||
      ch === 58 /* : */ ||
      ch === 63 /* ? */ ||
      ch === 33 /* ! */ ||
      ch === 38 /* & */ ||
      ch === 124 /* | */ ||
      ch === 94 /* ^ */ ||
      ch === 126 /* ~ */ ||
      ch === 43 /* + */ ||
      ch === 45 /* - */ ||
      ch === 42 /* * */ ||
      ch === 37 /* % */ ||
      ch === 60 /* < */ ||
      ch === 62 /* > */
    statementStart = false
  }

  return imports
}

const REGEX_PREFIX_KEYWORDS = new Set([
  "case",
  "delete",
  "do",
  "else",
  "in",
  "instanceof",
  "new",
  "of",
  "return",
  "throw",
  "typeof",
  "void",
  "yield",
])

function isInlineCssSource(specifier: string): boolean {
  const queryIndex = specifier.indexOf("?")
  if (queryIndex === -1) {
    return false
  }
  const path = specifier.slice(0, queryIndex)
  const query = specifier.slice(queryIndex + 1)
  return path.endsWith(".css") && query.split("&").includes("inline")
}

function parseImportDeclaration(
  source: string,
  startIndex: number,
): { nextIndex: number; styleImport: NativeStyleImport | null } | null {
  let cursor = skipTrivia(source, startIndex)
  if (cursor >= source.length) {
    return null
  }

  const firstChar = source.charCodeAt(cursor)
  // Dynamic import `import(...)` or `import.meta`
  if (firstChar === 40 /* ( */ || firstChar === 46 /* . */) {
    return null
  }
  // Side-effect import `import "./foo.css?inline"` (no default binding)
  if (firstChar === 34 /* " */ || firstChar === 39 /* ' */) {
    return { nextIndex: skipStringLiteral(source, cursor), styleImport: null }
  }
  // Named or namespace-only import has no default binding.
  if (firstChar === 123 /* { */ || firstChar === 42 /* * */) {
    return null
  }
  if (!isIdentifierStart(firstChar)) {
    return null
  }

  const firstIdent = readIdentifier(source, cursor)
  cursor = skipTrivia(source, firstIdent.nextIndex)

  // Skip `import type Foo from ...` (but keep `import type from "./type.css?inline"`).
  if (firstIdent.value === "type") {
    const nextChar = source.charCodeAt(cursor)
    if (nextChar === 123 /* { */ || nextChar === 42 /* * */) {
      return null
    }
    if (isIdentifierStart(nextChar)) {
      const lookahead = readIdentifier(source, cursor)
      if (lookahead.value !== "from") {
        return null
      }
    }
  }

  const localName = firstIdent.value

  // Optional `, { ... }` or `, * as ns` after the default binding.
  if (source.charCodeAt(cursor) === 44 /* , */) {
    cursor = skipTrivia(source, cursor + 1)
    if (source.charCodeAt(cursor) === 123 /* { */) {
      cursor = skipBracedClause(source, cursor)
    } else if (source.charCodeAt(cursor) === 42 /* * */) {
      cursor = skipTrivia(source, cursor + 1)
      const asIdent = readIdentifier(source, cursor)
      if (asIdent.value !== "as") {
        return null
      }
      cursor = skipTrivia(source, asIdent.nextIndex)
      if (!isIdentifierStart(source.charCodeAt(cursor))) {
        return null
      }
      cursor = readIdentifier(source, cursor).nextIndex
    } else {
      return null
    }
    cursor = skipTrivia(source, cursor)
  }

  if (!isIdentifierStart(source.charCodeAt(cursor))) {
    return null
  }
  const fromIdent = readIdentifier(source, cursor)
  if (fromIdent.value !== "from") {
    return null
  }
  cursor = skipTrivia(source, fromIdent.nextIndex)

  const quote = source.charCodeAt(cursor)
  if (quote !== 34 /* " */ && quote !== 39 /* ' */) {
    return null
  }
  const literal = readStringLiteral(source, cursor)
  if (!literal) {
    return null
  }

  return {
    nextIndex: literal.nextIndex,
    styleImport: isInlineCssSource(literal.value) ? { localName, source: literal.value } : null,
  }
}

function skipTrivia(source: string, start: number): number {
  let index = start
  const length = source.length
  while (index < length) {
    const ch = source.charCodeAt(index)
    if (ch === 32 || ch === 9 || ch === 11 || ch === 12 || ch === 13 || ch === 10) {
      index += 1
      continue
    }
    if (ch === 47 /* / */ && index + 1 < length) {
      const next = source.charCodeAt(index + 1)
      if (next === 47 /* / */) {
        index = skipLineComment(source, index + 2)
        continue
      }
      if (next === 42 /* * */) {
        index = skipBlockComment(source, index + 2)
        continue
      }
    }
    break
  }
  return index
}

function skipBracedClause(source: string, openBraceIndex: number): number {
  let index = openBraceIndex + 1
  const length = source.length
  while (index < length) {
    index = skipTrivia(source, index)
    if (index >= length) {
      return length
    }
    const ch = source.charCodeAt(index)
    if (ch === 125 /* } */) {
      return index + 1
    }
    if (ch === 34 /* " */ || ch === 39 /* ' */) {
      index = skipStringLiteral(source, index)
      continue
    }
    index += 1
  }
  return length
}

function readIdentifier(source: string, start: number): { nextIndex: number; value: string } {
  let index = start
  const length = source.length
  while (index < length && isIdentifierPart(source.charCodeAt(index))) {
    index += 1
  }
  return { nextIndex: index, value: source.slice(start, index) }
}

function readStringLiteral(
  source: string,
  quoteIndex: number,
): { nextIndex: number; value: string } | null {
  const quote = source.charCodeAt(quoteIndex)
  let index = quoteIndex + 1
  const length = source.length
  let value = ""
  let chunkStart = index
  while (index < length) {
    const ch = source.charCodeAt(index)
    if (ch === quote) {
      value += source.slice(chunkStart, index)
      return { nextIndex: index + 1, value }
    }
    if (ch === 92 /* \ */) {
      value += source.slice(chunkStart, index)
      index += 1
      if (index >= length) {
        return null
      }
      const escaped = source.charAt(index)
      value += unescapeChar(escaped)
      index += 1
      chunkStart = index
      continue
    }
    if (ch === 10 || ch === 13) {
      return null
    }
    index += 1
  }
  return null
}

function unescapeChar(ch: string): string {
  switch (ch) {
    case "n":
      return "\n"
    case "r":
      return "\r"
    case "t":
      return "\t"
    default:
      return ch
  }
}

function skipLineComment(source: string, start: number): number {
  let index = start
  const length = source.length
  while (index < length) {
    const ch = source.charCodeAt(index)
    if (ch === 10 || ch === 13) {
      return index + 1
    }
    index += 1
  }
  return length
}

function skipBlockComment(source: string, start: number): number {
  const end = source.indexOf("*/", start)
  return end === -1 ? source.length : end + 2
}

function skipStringLiteral(source: string, quoteIndex: number): number {
  const quote = source.charCodeAt(quoteIndex)
  let index = quoteIndex + 1
  const length = source.length
  while (index < length) {
    const ch = source.charCodeAt(index)
    if (ch === 92 /* \ */) {
      index += 2
      continue
    }
    if (ch === quote || ch === 10 || ch === 13) {
      return index + 1
    }
    index += 1
  }
  return length
}

function skipTemplateChunk(
  source: string,
  start: number,
  braceDepth: number,
  templateBraceStack: number[],
): number {
  let index = start
  const length = source.length
  while (index < length) {
    const ch = source.charCodeAt(index)
    if (ch === 92 /* \ */) {
      index += 2
      continue
    }
    if (ch === 96 /* ` */) {
      return index + 1
    }
    if (ch === 36 /* $ */ && index + 1 < length && source.charCodeAt(index + 1) === 123 /* { */) {
      templateBraceStack.push(braceDepth)
      return index + 2
    }
    index += 1
  }
  return length
}

function skipRegexLiteral(source: string, start: number): number {
  let index = start
  const length = source.length
  let inCharClass = false
  while (index < length) {
    const ch = source.charCodeAt(index)
    if (ch === 92 /* \ */) {
      index += 2
      continue
    }
    if (ch === 91 /* [ */) {
      inCharClass = true
      index += 1
      continue
    }
    if (ch === 93 /* ] */) {
      inCharClass = false
      index += 1
      continue
    }
    if (ch === 47 /* / */ && !inCharClass) {
      index += 1
      while (index < length && isIdentifierPart(source.charCodeAt(index))) {
        index += 1
      }
      return index
    }
    if (ch === 10 || ch === 13) {
      return index
    }
    index += 1
  }
  return length
}

function isAfterNewline(source: string, index: number): boolean {
  for (let i = index - 1; i >= 0; i -= 1) {
    const ch = source.charCodeAt(i)
    if (ch === 10 || ch === 13) {
      return true
    }
    if (ch === 32 || ch === 9) {
      continue
    }
    return false
  }
  return true
}

function isIdentifierStart(ch: number): boolean {
  return (
    (ch >= 65 && ch <= 90) ||
    (ch >= 97 && ch <= 122) ||
    ch === 95 /* _ */ ||
    ch === 36 /* $ */ ||
    ch > 127
  )
}

function isIdentifierPart(ch: number): boolean {
  return isIdentifierStart(ch) || (ch >= 48 && ch <= 57)
}
