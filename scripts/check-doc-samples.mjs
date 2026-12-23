import { existsSync, readFileSync, readdirSync, statSync } from "node:fs"
import { dirname, join, posix, relative, resolve } from "node:path"
import { fileURLToPath } from "node:url"

import ts from "typescript"

import { isNaosCompilerError, transformComponent } from "../packages/compiler/dist/index.mjs"
import { mirroredPages } from "../sites/docs/scripts/mirror-docs.mjs"

const defaultRootDir = resolve(dirname(fileURLToPath(import.meta.url)), "..")

const SKIP_DIRS = new Set([
  ".git",
  ".pnpm-store",
  ".react-router",
  ".tsdown-types",
  "build",
  "dist",
  "node_modules",
  "target",
  "test-results",
])

const IGNORED_GENERATED_MD_PATHS = new Set([
  "sites/docs/app/routes/reference/components.md",
  ...mirroredPages.map(({ route }) => `sites/docs/app/routes/${route}.md`),
])

const GENERATED_SITE_ROUTE_PREFIXES = [
  "/core-api",
  "/demos",
  "/playground",
  "/reference/components",
  "/showcase",
]

const MIRRORED_ROUTE_TO_SOURCE = new Map(
  mirroredPages.map(({ route, source }) => [`/${route}`, source]),
)

const OPT_OUT_TOKENS = new Set(["ignore", "snippet"])

function readNormalized(filePath) {
  return readFileSync(filePath, "utf8").replace(/\r\n/g, "\n")
}

function toPosix(filePath) {
  return filePath.split("\\").join("/")
}

function isIgnoredDir(relDir) {
  const normalized = toPosix(relDir)
  if (normalized === "benchmarks/dist" || normalized === "benchmarks/results") return true
  if (normalized === "sites/docs/app/routes/core-api") return true
  if (normalized === "sites/playground/public") return true
  return false
}

/**
 * Extract fenced code blocks from Markdown/MDX following CommonMark fence rules.
 *
 * Info strings support opt-out tokens after the language, e.g.:
 * - ```tsx ignore / ```tsx snippet: skip compilation and type-checking
 * - ```tsx no-compile: skip Naos component compilation (still type-checked)
 * - ```ts no-typecheck / ```tsx no-typecheck: skip TypeScript type-checking
 */
export function extractFencedBlocks(markdown) {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n")
  const blocks = []
  let open = null

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line)

    if (open) {
      if (
        marker &&
        marker[1][0] === open.char &&
        marker[1].length >= open.length &&
        marker[2].trim() === ""
      ) {
        blocks.push({
          code: open.lines.join("\n"),
          info: open.info,
          lang: open.lang,
          meta: open.meta,
          startLine: open.startLine,
        })
        open = null
      } else {
        open.lines.push(line)
      }
      continue
    }

    if (marker && !(marker[1][0] === "`" && marker[2].includes("`"))) {
      const info = marker[2].trim()
      const tokens = info ? info.split(/\s+/) : []
      const lang = (tokens[0] ?? "").toLowerCase()
      const meta = tokens.slice(1).map((token) => token.toLowerCase())
      open = {
        char: marker[1][0],
        info,
        lang,
        length: marker[1].length,
        lines: [],
        meta,
        startLine: i + 1,
      }
    }
  }

  return blocks
}

function stripInlineHtmlTags(text) {
  let result = ""
  let depth = 0
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]
    if (ch === "<") {
      depth += 1
    } else if (ch === ">" && depth > 0) {
      depth -= 1
    } else if (depth === 0) {
      result += ch
    }
  }
  return result
}

/**
 * Produce a GitHub-style heading slug for Markdown anchor validation.
 */
export function slugifyHeading(rawHeading) {
  const withoutLinks = rawHeading
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
  const plain = stripInlineHtmlTags(withoutLinks)
    .replace(/`([^`]+)`/g, "$1")
    .replace(/[*_~]/g, "")
    .trim()
    .toLowerCase()

  return plain.replace(/[^\p{L}\p{N}\s-]/gu, "").replace(/\s/g, "-")
}

/**
 * Collect all heading slugs and explicit HTML anchors (`<a name="...">`, `id="..."`)
 * outside fenced code blocks in a Markdown/MDX document.
 */
export function extractHeadingAnchors(markdown) {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n")
  const anchors = new Set()
  const counts = new Map()
  let fence = null
  let inFrontmatter = false

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    if (i === 0 && line.trim() === "---") {
      inFrontmatter = true
      continue
    }
    if (inFrontmatter) {
      if (line.trim() === "---") inFrontmatter = false
      continue
    }

    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line)
    if (fence) {
      if (
        marker &&
        marker[1][0] === fence.char &&
        marker[1].length >= fence.length &&
        marker[2].trim() === ""
      ) {
        fence = null
      }
      continue
    }
    if (marker && !(marker[1][0] === "`" && marker[2].includes("`"))) {
      fence = { char: marker[1][0], length: marker[1].length }
      continue
    }

    // Explicit HTML anchors outside code spans
    const maskedLine = maskCodeSpans(line, () => "")
    for (const match of maskedLine.matchAll(/<a\b[^>]*\b(?:name|id)=["']([^"']+)["'][^>]*>/gi)) {
      anchors.add(match[1])
      anchors.add(match[1].toLowerCase())
    }
    for (const match of maskedLine.matchAll(/\bid=["']([^"']+)["']/gi)) {
      anchors.add(match[1])
      anchors.add(match[1].toLowerCase())
    }

    const heading = /^ {0,3}#{1,6}\s+(.+?)\s*#*\s*$/.exec(line)
    if (heading) {
      const base = slugifyHeading(heading[1])
      if (base) {
        const seen = counts.get(base) ?? 0
        counts.set(base, seen + 1)
        anchors.add(seen === 0 ? base : `${base}-${seen}`)
      }
    }
  }

  return anchors
}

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

function cleanLinkTarget(raw) {
  let target = raw.trim()
  if (target.startsWith("<") && target.endsWith(">")) {
    target = target.slice(1, -1).trim()
  }
  return target
}

/**
 * Extract inline and reference-definition Markdown links outside fenced code blocks
 * and inline code spans.
 */
export function extractMarkdownLinks(markdown) {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n")
  const links = []
  let fence = null
  let inFrontmatter = false

  // Track prose paragraphs with starting line numbers so links spanning lines are caught.
  const proseSegments = []
  let current = null

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    if (i === 0 && line.trim() === "---") {
      inFrontmatter = true
      continue
    }
    if (inFrontmatter) {
      if (line.trim() === "---") inFrontmatter = false
      continue
    }

    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line)
    if (fence) {
      if (
        marker &&
        marker[1][0] === fence.char &&
        marker[1].length >= fence.length &&
        marker[2].trim() === ""
      ) {
        fence = null
      }
      continue
    }
    if (marker && !(marker[1][0] === "`" && marker[2].includes("`"))) {
      fence = { char: marker[1][0], length: marker[1].length }
      current = null
      continue
    }

    if (line.trim() === "") {
      current = null
      continue
    }

    if (!current) {
      current = { lines: [line], startLine: i + 1 }
      proseSegments.push(current)
    } else {
      current.lines.push(line)
    }
  }

  for (const segment of proseSegments) {
    const text = segment.lines.join("\n")
    const masked = maskCodeSpans(text, (span) => " ".repeat(span.length))

    // Inline links and images: [label](target "optional title")
    const inlinePattern =
      /!?\[(?:[^[\]]|\[[^\]]*\])*\]\((<[^>\n]+>|[^)\s]+)(?:\s+(?:"[^"]*"|'[^']*'))?\)/g
    for (const match of masked.matchAll(inlinePattern)) {
      const target = cleanLinkTarget(match[1])
      const offsetLines = masked.slice(0, match.index).split("\n").length - 1
      links.push({ line: segment.startLine + offsetLines, target })
    }

    // Reference-style link definitions: [label]: target
    for (let idx = 0; idx < segment.lines.length; idx += 1) {
      const refDef = /^ {0,3}\[[^\]]+\]:\s*(<[^>\n]+>|\S+)/.exec(segment.lines[idx])
      if (refDef) {
        links.push({
          line: segment.startLine + idx,
          target: cleanLinkTarget(refDef[1]),
        })
      }
    }
  }

  return links
}

function isExternalLink(target) {
  return /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(target)
}

function resolveSiteRoute(routePath, rootDir) {
  const clean = routePath.replace(/\/+$/, "") || "/"
  for (const prefix of GENERATED_SITE_ROUTE_PREFIXES) {
    if (clean === prefix || clean.startsWith(`${prefix}/`)) {
      return { kind: "generated" }
    }
  }

  const mirroredSource = MIRRORED_ROUTE_TO_SOURCE.get(clean)
  if (mirroredSource) {
    const abs = resolve(rootDir, mirroredSource)
    if (existsSync(abs)) return { abs, kind: "file" }
  }

  const routesRoot = resolve(rootDir, "sites/docs/app/routes")
  const rel = clean.replace(/^\/+/, "")
  const candidates = [
    resolve(routesRoot, `${rel}.mdx`),
    resolve(routesRoot, `${rel}.md`),
    resolve(routesRoot, rel, "index.mdx"),
    resolve(routesRoot, rel, "index.md"),
  ]
  for (const candidate of candidates) {
    if (existsSync(candidate) && statSync(candidate).isFile()) {
      return { abs: candidate, kind: "file" }
    }
  }
  return null
}

function resolveRelativeDocsSiteRoute(fileRel, pathPart, rootDir) {
  const routesPrefix = "sites/docs/app/routes/"
  if (!fileRel.startsWith(routesPrefix)) return null

  const siteRelDir = posix.dirname(fileRel.slice(routesPrefix.length))
  const resolvedRoute = posix.normalize(posix.join("/", siteRelDir, pathPart))

  // Links like `../../demos/`, `../../playground/`, `../../showcase/` target sibling
  // static apps deployed alongside the docs site on GitHub Pages.
  if (
    resolvedRoute === "/demos" ||
    resolvedRoute.startsWith("/demos/") ||
    resolvedRoute === "/playground" ||
    resolvedRoute.startsWith("/playground/") ||
    resolvedRoute === "/showcase" ||
    resolvedRoute.startsWith("/showcase/")
  ) {
    return { kind: "generated" }
  }

  return resolveSiteRoute(resolvedRoute, rootDir)
}

/**
 * Validate relative Markdown links and heading anchors across the given files.
 */
export function validateMarkdownLinks(files, { rootDir = defaultRootDir } = {}) {
  const errors = []
  const anchorCache = new Map()

  const getAnchors = (absPath) => {
    let anchors = anchorCache.get(absPath)
    if (!anchors) {
      anchors = extractHeadingAnchors(readNormalized(absPath))
      anchorCache.set(absPath, anchors)
    }
    return anchors
  }

  for (const fileRel of files) {
    const absFile = resolve(rootDir, fileRel)
    const content = readNormalized(absFile)
    const links = extractMarkdownLinks(content)

    for (const { line, target } of links) {
      if (!target || isExternalLink(target)) continue

      const hashIndex = target.indexOf("#")
      const rawPath = hashIndex === -1 ? target : target.slice(0, hashIndex)
      const rawHash = hashIndex === -1 ? "" : target.slice(hashIndex + 1)
      const pathPart = rawPath.split("?")[0]
      const decodedHash = rawHash ? decodeURIComponent(rawHash) : ""

      // Same-file anchor link
      if (!pathPart) {
        if (decodedHash) {
          const anchors = getAnchors(absFile)
          if (!anchors.has(decodedHash) && !anchors.has(decodedHash.toLowerCase())) {
            errors.push({
              file: fileRel,
              kind: "broken-anchor",
              line,
              message: `Anchor #${decodedHash} does not exist in ${fileRel}`,
              target,
            })
          }
        }
        continue
      }

      // Root-relative links (primarily inside sites/docs MDX routes)
      if (pathPart.startsWith("/")) {
        if (!fileRel.startsWith("sites/docs/")) continue
        const resolved = resolveSiteRoute(pathPart, rootDir)
        if (!resolved) {
          errors.push({
            file: fileRel,
            kind: "broken-link",
            line,
            message: `Site route ${target} does not resolve to a known route`,
            target,
          })
          continue
        }
        if (resolved.kind === "file" && decodedHash) {
          const anchors = getAnchors(resolved.abs)
          if (!anchors.has(decodedHash) && !anchors.has(decodedHash.toLowerCase())) {
            errors.push({
              file: fileRel,
              kind: "broken-anchor",
              line,
              message: `Anchor #${decodedHash} does not exist in ${toPosix(relative(rootDir, resolved.abs))}`,
              target,
            })
          }
        }
        continue
      }

      // Relative path
      const normalizedRel = posix.normalize(posix.join(posix.dirname(toPosix(fileRel)), pathPart))
      if (normalizedRel.startsWith("..")) {
        // Check if this is a docs-site route link like ../../demos/
        const siteResolved = resolveRelativeDocsSiteRoute(toPosix(fileRel), pathPart, rootDir)
        if (!siteResolved) {
          errors.push({
            file: fileRel,
            kind: "broken-link",
            line,
            message: `Relative link ${target} leaves the repository`,
            target,
          })
        }
        continue
      }

      const targetAbs = resolve(rootDir, normalizedRel)
      if (!existsSync(targetAbs)) {
        // Extensionless site routes inside sites/docs/app/routes/ (e.g. `./stencil`)
        const siteResolved = resolveRelativeDocsSiteRoute(toPosix(fileRel), pathPart, rootDir)
        if (siteResolved) {
          if (siteResolved.kind === "file" && decodedHash) {
            const anchors = getAnchors(siteResolved.abs)
            if (!anchors.has(decodedHash) && !anchors.has(decodedHash.toLowerCase())) {
              errors.push({
                file: fileRel,
                kind: "broken-anchor",
                line,
                message: `Anchor #${decodedHash} does not exist in ${toPosix(relative(rootDir, siteResolved.abs))}`,
                target,
              })
            }
          }
          continue
        }

        errors.push({
          file: fileRel,
          kind: "broken-link",
          line,
          message: `Relative link ${target} points to missing path ${normalizedRel}`,
          target,
        })
        continue
      }

      if (decodedHash && statSync(targetAbs).isFile() && /\.(?:md|mdx)$/i.test(targetAbs)) {
        const anchors = getAnchors(targetAbs)
        if (!anchors.has(decodedHash) && !anchors.has(decodedHash.toLowerCase())) {
          errors.push({
            file: fileRel,
            kind: "broken-anchor",
            line,
            message: `Anchor #${decodedHash} does not exist in ${normalizedRel}`,
            target,
          })
        }
      }
    }
  }

  return errors
}

/**
 * Walk the repository for all tracked-equivalent Markdown and MDX files.
 */
export function collectMarkdownFiles(rootDir = defaultRootDir) {
  const results = []

  function walk(dirAbs) {
    for (const entry of readdirSync(dirAbs, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name)) continue
        const childAbs = join(dirAbs, entry.name)
        const childRel = toPosix(relative(rootDir, childAbs))
        if (isIgnoredDir(childRel)) continue
        walk(childAbs)
      } else if (entry.isFile() && /\.(?:md|mdx)$/i.test(entry.name)) {
        const fileRel = toPosix(relative(rootDir, join(dirAbs, entry.name)))
        if (IGNORED_GENERATED_MD_PATHS.has(fileRel)) continue
        results.push(fileRel)
      }
    }
  }

  walk(rootDir)
  return results.toSorted()
}

/**
 * Collect the files whose fenced `tsx`/`ts` code samples are compiled and type-checked:
 * `README.md`, `docs/*.md`, `packages/*\/README.md`, and `sites/docs/app/routes/**\/*.mdx`.
 */
export function collectSampleFiles(rootDir = defaultRootDir) {
  const files = []

  if (existsSync(resolve(rootDir, "README.md"))) {
    files.push("README.md")
  }

  const docsDir = resolve(rootDir, "docs")
  if (existsSync(docsDir)) {
    for (const entry of readdirSync(docsDir, { withFileTypes: true })) {
      if (entry.isFile() && entry.name.endsWith(".md")) {
        files.push(posix.join("docs", entry.name))
      }
    }
  }

  const packagesDir = resolve(rootDir, "packages")
  if (existsSync(packagesDir)) {
    for (const entry of readdirSync(packagesDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      const readmeRel = posix.join("packages", entry.name, "README.md")
      if (existsSync(resolve(rootDir, readmeRel))) {
        files.push(readmeRel)
      }
    }
  }

  const routesDir = resolve(rootDir, "sites/docs/app/routes")
  if (existsSync(routesDir)) {
    for (const entry of readdirSync(routesDir, { recursive: true, withFileTypes: true })) {
      if (entry.isFile() && entry.name.endsWith(".mdx")) {
        files.push(toPosix(relative(rootDir, join(entry.parentPath, entry.name))))
      }
    }
  }

  return files.toSorted()
}

/**
 * Extract leading virtual filename comment if present, e.g. `// event-feed.resource.ts`.
 */
function inferSampleHintFilename(code) {
  const firstLine = code.split("\n", 1)[0]?.trim() ?? ""
  const match = /^\/\/\s*([A-Za-z0-9_./-]+\.(?:wc\.tsx|tsx|ts|mts|js|mjs))\s*$/.exec(firstLine)
  return match ? match[1] : null
}

/**
 * Infer a kebab-case `.wc.tsx` filename from an exported PascalCase function,
 * so sibling blocks in the same doc (e.g. `Button` followed by `import { Button } from "./button.wc.tsx"`)
 * resolve naturally.
 */
function inferComponentFilename(code) {
  const match = /\bexport\s+function\s+([A-Z][A-Za-z0-9]*)\b/.exec(code)
  if (!match) return null
  const kebab = match[1]
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1-$2")
    .toLowerCase()
  return `${kebab}.wc.tsx`
}

function buildWorkspacePackageMap(rootDir) {
  const packageMap = new Map()
  const packagesDir = resolve(rootDir, "packages")
  if (!existsSync(packagesDir)) return packageMap

  for (const entry of readdirSync(packagesDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const pkgDir = join(packagesDir, entry.name)
    const pkgJsonPath = join(pkgDir, "package.json")
    if (!existsSync(pkgJsonPath)) continue

    const manifest = JSON.parse(readFileSync(pkgJsonPath, "utf8"))
    if (typeof manifest.name !== "string") continue

    const subpaths = new Map()
    if (manifest.exports && typeof manifest.exports === "object") {
      for (const [key, value] of Object.entries(manifest.exports)) {
        const typesTarget = extractTypesTarget(value)
        if (typesTarget) {
          const resolved = resolve(pkgDir, typesTarget)
          if (existsSync(resolved)) {
            subpaths.set(key, resolved)
          }
        }
      }
    }
    if (!subpaths.has(".") && typeof manifest.types === "string") {
      const resolved = resolve(pkgDir, manifest.types)
      if (existsSync(resolved)) subpaths.set(".", resolved)
    }

    packageMap.set(manifest.name, { dir: pkgDir, subpaths })
  }

  return packageMap
}

function extractTypesTarget(exportValue) {
  if (typeof exportValue === "string") {
    return exportValue.endsWith(".d.ts") || exportValue.endsWith(".d.mts") ? exportValue : null
  }
  if (!exportValue || typeof exportValue !== "object") return null
  if (typeof exportValue.types === "string") return exportValue.types
  if (exportValue.import) {
    const nested = extractTypesTarget(exportValue.import)
    if (nested) return nested
  }
  if (exportValue.default) {
    const nested = extractTypesTarget(exportValue.default)
    if (nested) return nested
  }
  return null
}

function resolveWorkspaceSpecifier(specifier, packageMap) {
  for (const [pkgName, info] of packageMap) {
    if (specifier === pkgName) {
      return info.subpaths.get(".") ?? null
    }
    if (specifier.startsWith(`${pkgName}/`)) {
      const subpath = `./${specifier.slice(pkgName.length + 1)}`
      if (info.subpaths.has(subpath)) return info.subpaths.get(subpath)
      // Fallback for wildcard subpaths like @naos-ui/primitives/dialog -> dist/dialog.d.mts
      const bare = specifier.slice(pkgName.length + 1)
      for (const candidate of [
        resolve(info.dir, "dist", `${bare}.d.mts`),
        resolve(info.dir, "dist", `${bare}.d.ts`),
        resolve(info.dir, "dist", bare, "index.d.mts"),
        resolve(info.dir, "dist", bare, "index.d.ts"),
      ]) {
        if (existsSync(candidate)) return candidate
      }
    }
  }
  return null
}

/**
 * Compile a single fenced `tsx` sample through `@naos-ui/compiler`'s `transformComponent()`.
 */
export function compileTsxSample(sample, { rootDir = defaultRootDir } = {}) {
  const packageJsonPath = resolve(rootDir, "examples/counter/package.json")
  const virtualName = sample.hintFilename ?? `sample-${sample.startLine}.wc.tsx`
  const filename = resolve(rootDir, "examples/counter/src", virtualName)

  try {
    const result = transformComponent({
      filename,
      packageJsonPath,
      source: sample.code,
    })
    return { ok: true, result }
  } catch (error) {
    if (isNaosCompilerError(error)) {
      const summary = error.diagnostics.map((diag) => `${diag.code}: ${diag.message}`).join("; ")
      return {
        diagnostics: error.diagnostics,
        message: summary || error.message,
        ok: false,
      }
    }
    return {
      diagnostics: [],
      message: error instanceof Error ? error.message : String(error),
      ok: false,
    }
  }
}

/**
 * Detect referenced-but-undeclared identifiers in compiled JavaScript modules
 * using TypeScript's JS checker (TS2304 / TS2552) with ESNext + DOM globals.
 */
export function findUndeclaredIdentifiersInModules(modules, { rootDir = defaultRootDir } = {}) {
  if (modules.length === 0) return []

  const virtualFiles = new Map()
  const rootNames = []
  for (let i = 0; i < modules.length; i += 1) {
    const mod = modules[i]
    const filePath = resolve(rootDir, "__doc_samples_compiled__", `compiled-${i}.mjs`)
    virtualFiles.set(filePath, mod.code)
    rootNames.push(filePath)
  }

  const compilerOptions = {
    allowJs: true,
    checkJs: true,
    lib: ["lib.esnext.d.ts", "lib.dom.d.ts", "lib.dom.iterable.d.ts"],
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    noEmit: true,
    skipLibCheck: true,
    target: ts.ScriptTarget.ESNext,
    types: [],
  }

  const defaultHost = ts.createCompilerHost(compilerOptions)
  const host = {
    ...defaultHost,
    fileExists: (fileName) => virtualFiles.has(fileName) || defaultHost.fileExists(fileName),
    getSourceFile: (fileName, languageVersion) => {
      const text = virtualFiles.get(fileName)
      if (text !== undefined) {
        return ts.createSourceFile(fileName, text, languageVersion, true)
      }
      return defaultHost.getSourceFile(fileName, languageVersion)
    },
    readFile: (fileName) => virtualFiles.get(fileName) ?? defaultHost.readFile(fileName),
  }

  const program = ts.createProgram(rootNames, compilerOptions, host)
  const errors = []

  for (let i = 0; i < modules.length; i += 1) {
    const mod = modules[i]
    const sourceFile = program.getSourceFile(rootNames[i])
    if (!sourceFile) continue

    const diagnostics = program.getSemanticDiagnostics(sourceFile)
    const undeclared = diagnostics.filter((diag) => diag.code === 2304 || diag.code === 2552)
    for (const diag of undeclared) {
      const text = ts.flattenDiagnosticMessageText(diag.messageText, " ")
      errors.push({
        file: mod.file,
        kind: "undeclared-identifier",
        line: mod.startLine,
        message: `Compiled output references undeclared identifier: ${text}`,
      })
    }
  }

  return errors
}

function hasModuleSyntax(code) {
  return /(?:^|\n)\s*(?:import|export)\b/.test(code)
}

/**
 * Type-check `ts` and `tsx` doc samples against workspace packages in a single
 * shared TypeScript Program.
 */
export function typeCheckSamples(samples, { rootDir = defaultRootDir } = {}) {
  if (samples.length === 0) return []

  const packageMap = buildWorkspacePackageMap(rootDir)
  const virtualFiles = new Map()
  const sampleByVirtualPath = new Map()
  const rootNames = []

  // Ambient declarations for Vite `?inline` CSS imports and `import.meta.env`.
  const ambientPath = resolve(rootDir, "__doc_samples__", "__ambient__.d.ts")
  const ambientContent = [
    'declare module "*?inline" {',
    "  const content: string",
    "  export default content",
    "}",
    "interface ImportMetaEnv {",
    "  readonly DEV: boolean",
    "  readonly PROD: boolean",
    "  readonly [key: string]: string | boolean | undefined",
    "}",
    "interface ImportMeta {",
    "  readonly env: ImportMetaEnv",
    "}",
    "interface TrustedHTML {}",
    "interface TrustedTypePolicy {",
    "  readonly name: string",
    "  createHTML(input: string): TrustedHTML",
    "}",
    "declare const trustedTypes: {",
    "  createPolicy(",
    "    name: string,",
    "    policyOptions: { createHTML?: (input: string) => string },",
    "  ): TrustedTypePolicy",
    "}",
    "",
  ].join("\n")
  virtualFiles.set(ambientPath, ambientContent)
  rootNames.push(ambientPath)

  // Group virtual files per source doc so sibling snippets can import each other.
  for (let i = 0; i < samples.length; i += 1) {
    const sample = samples[i]
    const docSlug = toPosix(sample.file).replace(/[^A-Za-z0-9._-]/g, "_")
    const docDir = resolve(rootDir, "__doc_samples__", docSlug)
    const ext = sample.lang === "tsx" ? ".wc.tsx" : ".ts"

    let candidateName = sample.hintFilename
    if (!candidateName && sample.lang === "tsx") {
      candidateName = inferComponentFilename(sample.code)
    }
    let filePath = candidateName
      ? resolve(docDir, candidateName)
      : resolve(docDir, `sample-${sample.startLine}-${i}${ext}`)

    if (virtualFiles.has(filePath)) {
      filePath = resolve(docDir, `sample-${sample.startLine}-${i}${ext}`)
    }

    const source = hasModuleSyntax(sample.code) ? sample.code : `${sample.code}\nexport {}\n`
    virtualFiles.set(filePath, source)
    sampleByVirtualPath.set(filePath, sample)
    rootNames.push(filePath)
  }

  const compilerOptions = {
    allowImportingTsExtensions: true,
    esModuleInterop: true,
    jsx: ts.JsxEmit.ReactJSX,
    jsxImportSource: "@naos-ui/core",
    lib: ["lib.esnext.d.ts", "lib.dom.d.ts", "lib.dom.iterable.d.ts"],
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    noEmit: true,
    skipLibCheck: true,
    strict: true,
    target: ts.ScriptTarget.ESNext,
    types: ["node"],
  }

  const viteTypesPath = resolve(rootDir, "packages/vite/node_modules/vite/dist/node/index.d.ts")

  const defaultHost = ts.createCompilerHost(compilerOptions)
  const host = {
    ...defaultHost,
    fileExists: (fileName) => virtualFiles.has(fileName) || defaultHost.fileExists(fileName),
    getSourceFile: (fileName, languageVersion) => {
      const text = virtualFiles.get(fileName)
      if (text !== undefined) {
        return ts.createSourceFile(fileName, text, languageVersion, true)
      }
      return defaultHost.getSourceFile(fileName, languageVersion)
    },
    readFile: (fileName) => virtualFiles.get(fileName) ?? defaultHost.readFile(fileName),
    resolveModuleNameLiterals: (moduleLiterals, containingFile, _redirected, options) =>
      moduleLiterals.map((literal) => {
        const specifier = literal.text

        // 1. Workspace `@naos-ui/*` packages
        const workspaceTarget = resolveWorkspaceSpecifier(specifier, packageMap)
        if (workspaceTarget) {
          return {
            resolvedModule: {
              extension: workspaceTarget.endsWith(".d.mts") ? ts.Extension.Dmts : ts.Extension.Dts,
              isExternalLibraryImport: true,
              resolvedFileName: workspaceTarget,
            },
          }
        }

        // 2. `vite` (lives in packages/vite/node_modules)
        if (specifier === "vite" && existsSync(viteTypesPath)) {
          return {
            resolvedModule: {
              extension: ts.Extension.Dts,
              isExternalLibraryImport: true,
              resolvedFileName: viteTypesPath,
            },
          }
        }

        // 3. Sibling virtual files inside the same Markdown document
        if (specifier.startsWith(".")) {
          const baseDir = dirname(containingFile)
          const rawResolved = resolve(baseDir, specifier)
          const candidates = [
            rawResolved,
            `${rawResolved}.ts`,
            `${rawResolved}.tsx`,
            `${rawResolved}.wc.tsx`,
            rawResolved.replace(/\.js$/, ".ts"),
            rawResolved.replace(/\.mjs$/, ".mts"),
          ]
          for (const candidate of candidates) {
            if (virtualFiles.has(candidate)) {
              return {
                resolvedModule: {
                  extension: candidate.endsWith(".tsx") ? ts.Extension.Tsx : ts.Extension.Ts,
                  isExternalLibraryImport: false,
                  resolvedFileName: candidate,
                },
              }
            }
          }
        }

        // 4. Standard TypeScript resolution (node_modules, ambient modules like `*?inline`)
        const standard = ts.resolveModuleName(specifier, containingFile, options, host)
        return standard
      }),
  }

  const program = ts.createProgram(rootNames, compilerOptions, host)
  const errors = []

  for (const [filePath, sample] of sampleByVirtualPath) {
    const sourceFile = program.getSourceFile(filePath)
    if (!sourceFile) continue

    const diagnostics = [
      ...program.getSyntacticDiagnostics(sourceFile),
      ...program.getSemanticDiagnostics(sourceFile),
    ]

    for (const diag of diagnostics) {
      const text = ts.flattenDiagnosticMessageText(diag.messageText, " ")
      let line = sample.startLine
      if (diag.file && typeof diag.start === "number") {
        const { line: offset } = diag.file.getLineAndCharacterOfPosition(diag.start)
        line = sample.startLine + 1 + offset
      }
      errors.push({
        file: sample.file,
        kind: "type-error",
        line,
        message: `TS${diag.code}: ${text}`,
      })
    }
  }

  return errors
}

/**
 * Run all documentation checks:
 * 1. Compile fenced `tsx` component samples with `transformComponent()` and verify
 *    no diagnostics and no referenced-but-undeclared identifiers in generated output.
 * 2. Type-check fenced `ts` and `tsx` samples against workspace packages.
 * 3. Validate relative Markdown links and heading anchors across tracked Markdown/MDX files.
 */
export function runDocSamplesCheck({ rootDir = defaultRootDir } = {}) {
  const sampleFiles = collectSampleFiles(rootDir)
  const markdownFiles = collectMarkdownFiles(rootDir)

  const tsxToCompile = []
  const samplesToTypeCheck = []
  let skippedBlocks = 0

  for (const file of sampleFiles) {
    const content = readNormalized(resolve(rootDir, file))
    const blocks = extractFencedBlocks(content)

    for (const block of blocks) {
      if (block.lang !== "tsx" && block.lang !== "ts") continue

      const metaSet = new Set(block.meta)
      const optedOut = block.meta.some((token) => OPT_OUT_TOKENS.has(token))
      if (optedOut) {
        skippedBlocks += 1
        continue
      }

      const sample = {
        code: block.code,
        file,
        hintFilename: inferSampleHintFilename(block.code),
        lang: block.lang,
        meta: metaSet,
        startLine: block.startLine,
      }

      if (block.lang === "tsx" && !metaSet.has("no-compile")) {
        tsxToCompile.push(sample)
      }
      if (!metaSet.has("no-typecheck")) {
        samplesToTypeCheck.push(sample)
      }
    }
  }

  const errors = []
  const compiledModules = []

  for (const sample of tsxToCompile) {
    const compiled = compileTsxSample(sample, { rootDir })
    if (!compiled.ok) {
      errors.push({
        file: sample.file,
        kind: "compile-error",
        line: sample.startLine,
        message: compiled.message,
      })
    } else {
      compiledModules.push({
        code: compiled.result.code,
        file: sample.file,
        startLine: sample.startLine,
      })
    }
  }

  errors.push(...findUndeclaredIdentifiersInModules(compiledModules, { rootDir }))
  errors.push(...typeCheckSamples(samplesToTypeCheck, { rootDir }))
  errors.push(...validateMarkdownLinks(markdownFiles, { rootDir }))

  return {
    errors,
    stats: {
      compiledTsx: tsxToCompile.length,
      markdownFiles: markdownFiles.length,
      sampleFiles: sampleFiles.length,
      skippedBlocks,
      typeChecked: samplesToTypeCheck.length,
    },
  }
}

export function formatDocSampleError(error) {
  return `${error.file}:${error.line} [${error.kind}] ${error.message}`
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const { errors, stats } = runDocSamplesCheck()
  if (errors.length > 0) {
    for (const error of errors) {
      console.error(formatDocSampleError(error))
    }
    console.error(
      `\nDoc samples check failed with ${errors.length} error(s) ` +
        `(compiled ${stats.compiledTsx} tsx, type-checked ${stats.typeChecked} ts/tsx, ` +
        `skipped ${stats.skippedBlocks}, scanned ${stats.markdownFiles} markdown files).`,
    )
    process.exitCode = 1
  } else {
    console.log(
      `Doc samples check passed ` +
        `(compiled ${stats.compiledTsx} tsx, type-checked ${stats.typeChecked} ts/tsx, ` +
        `skipped ${stats.skippedBlocks}, validated links across ${stats.markdownFiles} markdown files).`,
    )
  }
}
