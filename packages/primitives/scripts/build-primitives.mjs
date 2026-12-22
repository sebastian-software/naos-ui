import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises"
import { dirname, join, resolve } from "node:path"

import {
  createNaosManifest,
  renderNaosElementDeclaration,
  serializeNaosManifest,
  transformComponent,
} from "@naos-ui/compiler"
import { springMotionTokenCss } from "@naos-ui/motion"
import ts from "typescript"

const packageRoot = resolve(import.meta.dirname, "..")
const sourceRoot = join(packageRoot, "src")
const distRoot = join(packageRoot, "dist")
const PROP_TYPE_BY_KIND = {
  boolean: "boolean",
  number: "number",
  string: "string",
}

const components = [
  "accordion",
  "accordion-item",
  "avatar",
  "button",
  "button-group",
  "checkbox",
  "collapsible",
  "combobox",
  "combobox-item",
  "context-menu",
  "date-picker",
  "dialog",
  "editable",
  "dropdown",
  "field",
  "file-upload",
  "hover-card",
  "listbox",
  "listbox-item",
  "menu",
  "menu-item",
  "number-input",
  "pin-input",
  "popover",
  "progress",
  "radio",
  "radio-group",
  "rating-group",
  "segmented-control",
  "segmented-item",
  "select",
  "select-item",
  "slider",
  "switch",
  "tab",
  "tab-panel",
  "tabs",
  "tags-input",
  "tooltip",
  "toast",
  "toast-root",
  "toggle",
  "toggle-group",
  "toggle-item",
]
const outputs = new Set()
await mkdir(distRoot, { recursive: true })

const exports = []
const manifestEntries = []
const customElementsModules = []
const sharedExportedTypes = new Map()
const typeContext = createPrimitivesTypeContext()

await buildHelpers(join(sourceRoot, "internal"), join(distRoot, "internal"))

for (const component of components) {
  const filename = join(sourceRoot, `${component}.wc.tsx`)
  const source = await readFile(filename, "utf8")
  const transformed = transformComponent({ filename, source })
  const code = await inlineCssImports(transpile(transformed.code, filename + ".ts"), filename, {
    motionCss: motionCssForComponentSource(source),
  })
  const { propTypes, preamble } = extractRichPropTypes(
    typeContext,
    filename,
    transformed.exportName,
    transformed.props,
    sharedExportedTypes,
  )
  await emit(join(distRoot, `${component}.mjs`), `${code}\n`)
  await emit(
    join(distRoot, `${component}.d.mts`),
    renderNaosElementDeclaration({
      className: transformed.className,
      exportName: transformed.exportName,
      tagName: transformed.tagName,
      formAssociated: transformed.formAssociated,
      formModel: transformed.formModel,
      props: transformed.props,
      propTypes,
      preamble,
      events: transformed.events,
    }),
  )
  manifestEntries.push({
    className: transformed.className,
    exportName: transformed.exportName,
    filename,
    package: transformed.package,
    shadow: transformed.shadow,
    tagName: transformed.tagName,
    usesDeclarativeShadowDom: false,
  })
  customElementsModules.push(
    await buildCustomElementsModule({
      component,
      filename,
      source,
      compiled: code,
      transformed,
      propTypes,
    }),
  )
  exports.push(component)
}

await emit(
  join(distRoot, "index.mjs"),
  `${exports.map((name) => `export * from "./${name}.mjs"`).join("\n")}\n`,
)
await emit(
  join(distRoot, "naos-manifest.json"),
  serializeNaosManifest(createNaosManifest(manifestEntries)),
)
await emit(
  join(distRoot, "custom-elements.json"),
  serializeCustomElementsManifest(customElementsModules),
)
const sharedTypeDeclarations = [...sharedExportedTypes.values()]
  .map((declaration) => ensureExportedTypeDeclaration(declaration))
  .join("\n\n")
const indexDeclaration = [
  ...exports.map((name) => `export * from "./${name}.mjs"`),
  ...(sharedTypeDeclarations ? ["", sharedTypeDeclarations] : []),
].join("\n")
await emit(join(distRoot, "index.d.mts"), `${indexDeclaration}\n`)

await prune(distRoot)

async function emit(path, data) {
  const temporary = path + "." + process.pid + ".tmp"
  await writeFile(temporary, data)
  await rename(temporary, path)
  outputs.add(path)
}

async function prune(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) await prune(path)
    else if (!outputs.has(path) && !entry.name.endsWith(".tmp")) await rm(path, { force: true })
  }
}

async function inlineCssImports(code, filename, { motionCss = "" } = {}) {
  const cssImport = /import\s+([A-Za-z_$][A-Za-z0-9_$]*)\s+from\s+["']([^"']+\.css\?inline)["'];?/g
  const sideEffectCssImport = /import\s+["']([^"']+\.css\?inline)["'];?/g
  let output = code
  for (const match of code.matchAll(cssImport)) {
    const [statement, localName, source] = match
    const cssPath = join(dirname(filename), source.replace("?inline", ""))
    const css = appendGeneratedCss(await readFile(cssPath, "utf8"), motionCss)
    output = output.replace(statement, `const ${localName} = ${JSON.stringify(css)};`)
  }
  output = output.replace(sideEffectCssImport, "")
  return output
}

function motionCssForComponentSource(source) {
  if (!source.includes("getNaosPresenceMotionAttributes")) return ""
  return springMotionTokenCss({ kind: "presence", preset: "snappy" })
}

function appendGeneratedCss(css, generatedCss) {
  if (generatedCss === "") return css
  return `${css.trimEnd()}\n\n${generatedCss}\n`
}

async function buildHelpers(sourceDir, outputDir) {
  await mkdir(outputDir, { recursive: true })
  for (const entry of await readdir(sourceDir, { withFileTypes: true })) {
    const source = join(sourceDir, entry.name)
    if (entry.isDirectory()) {
      await buildHelpers(source, join(outputDir, entry.name))
    } else if (
      entry.name.endsWith(".ts") &&
      !entry.name.endsWith(".test.ts") &&
      !entry.name.endsWith("-probe.ts")
    ) {
      const code = transpile(await readFile(source, "utf8"), source)
      await emit(join(outputDir, entry.name.replace(/\.ts$/, ".js")), code)
    }
  }
}

function transpile(source, filename) {
  return ts.transpileModule(source, {
    fileName: filename,
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2023,
      verbatimModuleSyntax: true,
    },
  }).outputText
}

function createPrimitivesTypeContext() {
  const configPath = join(packageRoot, "tsconfig.json")
  const configFile = ts.readConfigFile(configPath, ts.sys.readFile)
  if (configFile.error) {
    throw new Error(ts.flattenDiagnosticMessageText(configFile.error.messageText, "\n"))
  }
  const parsed = ts.parseJsonConfigFileContent(configFile.config, ts.sys, packageRoot)
  const fileNames = parsed.fileNames.filter(
    (file) => !file.endsWith(".test.ts") && !file.endsWith("-probe.ts"),
  )
  const program = ts.createProgram(fileNames, { ...parsed.options, noEmit: true })
  return { checker: program.getTypeChecker(), program }
}

/**
 * Resolves concrete TypeScript types for every `rich` prop on a primitive by
 * inspecting its authored props type in `src/<component>.wc.tsx`, along with
 * any project-local type aliases referenced by those props.
 */
function extractRichPropTypes({ checker, program }, filename, exportName, props, sharedTypes) {
  const richProps = props.filter((prop) => prop.kind === "rich")
  if (richProps.length === 0 || !exportName) {
    return { propTypes: undefined, preamble: undefined }
  }

  const sourceFile = program.getSourceFile(filename)
  if (!sourceFile) {
    return { propTypes: undefined, preamble: undefined }
  }

  const componentFn = sourceFile.statements.find(
    (statement) => ts.isFunctionDeclaration(statement) && statement.name?.text === exportName,
  )
  const propsParam = componentFn?.parameters[0]
  if (!propsParam) {
    return { propTypes: undefined, preamble: undefined }
  }

  const propsType = checker.getNonNullableType(checker.getTypeAtLocation(propsParam))
  const propTypes = {}
  const collected = new Map()
  const visiting = new Set()

  for (const prop of richProps) {
    const symbol = propsType.getProperty(prop.propName)
    const declaration = symbol?.declarations?.find((node) => ts.isPropertySignature(node))
    if (!declaration?.type) {
      continue
    }
    collectReferencedTypes(declaration.type, checker, sourceFile, collected, visiting, sharedTypes)
    const rawType = declaration.type.getText(declaration.getSourceFile()).trim()
    const defaultValue = prop.defaultValue.trim()
    const isOptionalWithoutDefault =
      Boolean(declaration.questionToken) && (defaultValue === "" || defaultValue === "undefined")
    propTypes[prop.propName] =
      isOptionalWithoutDefault && !/\bundefined\b/.test(rawType)
        ? `${rawType} | undefined`
        : rawType
  }

  const preamble = [...collected.values()].join("\n\n") || undefined
  return {
    propTypes: Object.keys(propTypes).length > 0 ? propTypes : undefined,
    preamble,
  }
}

function collectReferencedTypes(
  node,
  checker,
  componentSourceFile,
  collected,
  visiting,
  sharedTypes,
) {
  const visit = (current) => {
    if (ts.isTypeReferenceNode(current)) {
      const symbol = resolveAliasSymbol(checker, checker.getSymbolAtLocation(current.typeName))
      const decl = symbol?.declarations?.find(
        (candidate) =>
          (ts.isTypeAliasDeclaration(candidate) || ts.isInterfaceDeclaration(candidate)) &&
          resolve(candidate.getSourceFile().fileName).startsWith(sourceRoot),
      )
      if (decl) {
        const name = decl.name.text
        if (!collected.has(name) && !visiting.has(name)) {
          visiting.add(name)
          ts.forEachChild(decl, visit)
          visiting.delete(name)
          const declSourceFile = decl.getSourceFile()
          const rawDecl = getDeclarationTextWithJsDoc(decl, declSourceFile)
          const isOwnComponentType =
            resolve(declSourceFile.fileName) === resolve(componentSourceFile.fileName)
          if (isOwnComponentType) {
            collected.set(name, ensureExportedTypeDeclaration(rawDecl))
          } else {
            collected.set(name, stripExportModifier(rawDecl))
            if (!sharedTypes.has(name)) {
              sharedTypes.set(name, rawDecl)
            }
          }
        }
      }
    }
    ts.forEachChild(current, visit)
  }
  visit(node)
}

function resolveAliasSymbol(checker, symbol) {
  if (!symbol) return undefined
  return symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol
}

function getDeclarationTextWithJsDoc(declaration, sourceFile) {
  const fullText = sourceFile.getFullText()
  const start = declaration.getStart(sourceFile)
  const ranges = ts.getLeadingCommentRanges(fullText, declaration.getFullStart()) ?? []
  const jsDoc = ranges.filter((range) => fullText.slice(range.pos, range.pos + 3) === "/**")
  const sliceStart = jsDoc.length > 0 ? jsDoc[0].pos : start
  return fullText.slice(sliceStart, declaration.getEnd()).trim()
}

function stripExportModifier(text) {
  return text.replace(/(^|\n)export\s+(type|interface)\s+/, "$1$2 ")
}

function ensureExportedTypeDeclaration(text) {
  return /(^|\n)export\s+(type|interface)\s+/.test(text)
    ? text
    : text.replace(/(^|\n)(type|interface)\s+/, "$1export $2 ")
}

function resolveMemberType(prop, propTypes) {
  return propTypes?.[prop.propName] ?? PROP_TYPE_BY_KIND[prop.kind] ?? "unknown"
}

function collectCssParts(source, compiled) {
  const parts = new Set()
  for (const match of source.matchAll(/\bpart="([^"]+)"/g)) {
    for (const part of match[1].split(/\s+/)) {
      if (part) parts.add(part)
    }
  }
  for (const match of compiled.matchAll(/setAttribute\("part",\s*"([^"]+)"\)/g)) {
    for (const part of match[1].split(/\s+/)) {
      if (part) parts.add(part)
    }
  }
  return [...parts].sort().map((name) => ({ name }))
}

function collectSlots(source, compiled) {
  const slots = new Set()
  for (const match of source.matchAll(/<slot\b([^>]*)>/g)) {
    const name = match[1].match(/\bname="([^"]+)"/)?.[1] ?? ""
    slots.add(name)
  }
  for (const match of compiled.matchAll(
    /(?:const|let) (\w+) = document\.createElement\("slot"\);([\s\S]*?)(?=\n\s*(?:const|let) \w+ = document\.createElement|\n\s*\})/g,
  )) {
    const variable = match[1]
    const name =
      match[2].match(new RegExp(`\\b${variable}\\.setAttribute\\("name",\\s*"([^"]+)"\\)`))?.[1] ??
      ""
    slots.add(name)
  }
  return [...slots].sort().map((name) => ({ name }))
}

async function collectCssProperties(source, filename) {
  const properties = new Set()
  for (const match of source.matchAll(/from\s+["']([^"']+\.css\?inline)["']/g)) {
    const cssPath = join(dirname(filename), match[1].replace("?inline", ""))
    const css = await readFile(cssPath, "utf8").catch(() => "")
    for (const propMatch of css.matchAll(/var\(\s*(--naos-[a-z0-9-]+)/g)) {
      properties.add(propMatch[1])
    }
  }
  return [...properties].sort().map((name) => ({ name }))
}

function collectEvents(events) {
  const byName = new Map()
  for (const event of events ?? []) {
    const list = byName.get(event.eventName) ?? []
    const detail = event.detailType?.trim() || "unknown"
    if (!list.includes(detail)) list.push(detail)
    byName.set(event.eventName, list)
  }
  return [...byName.entries()].map(([name, details]) => {
    const detailType =
      details.length === 1 ? details[0] : details.map((entry) => `(${entry})`).join(" | ")
    return {
      name,
      type: { text: `CustomEvent<${detailType}>` },
    }
  })
}

function collectReflectedProps(compiled) {
  const reflected = new Set()
  const propsBlock = compiled.match(/props:\s*\{([\s\S]*?)\n\s*\},/)
  if (!propsBlock) return reflected
  for (const match of propsBlock[1].matchAll(
    /^\s*([A-Za-z_$][A-Za-z0-9_$]*):\s*\{[^}]*\breflect:\s*true\b[^}]*\}/gm,
  )) {
    reflected.add(match[1])
  }
  return reflected
}

async function buildCustomElementsModule({
  component,
  filename,
  source,
  compiled,
  transformed,
  propTypes,
}) {
  const modulePath = `dist/${component}.mjs`
  const members = []
  if (transformed.formAssociated) {
    members.push({
      kind: "field",
      name: "formAssociated",
      static: true,
      readonly: true,
      type: { text: "true" },
      default: "true",
    })
  }
  const attributes = []
  const reflectedProps = collectReflectedProps(compiled)
  for (const prop of transformed.props) {
    const typeText = resolveMemberType(prop, propTypes)
    const rawDefault = prop.defaultValue.trim()
    const defaultValue = rawDefault === "undefined" ? "" : rawDefault
    const member = {
      kind: "field",
      name: prop.propName,
      type: { text: typeText },
      ...(defaultValue ? { default: defaultValue } : {}),
      ...(prop.kind !== "rich" ? { attribute: prop.attributeName } : {}),
      ...(reflectedProps.has(prop.propName) ? { reflects: true } : {}),
    }
    members.push(member)
    if (prop.kind !== "rich") {
      attributes.push({
        name: prop.attributeName,
        fieldName: prop.propName,
        type: { text: typeText },
        ...(defaultValue ? { default: defaultValue } : {}),
      })
    }
  }

  const events = collectEvents(transformed.events)
  const slots = collectSlots(source, compiled)
  const cssParts = collectCssParts(source, compiled)
  const cssProperties = await collectCssProperties(source, filename)

  const declaration = {
    kind: "class",
    name: transformed.className,
    tagName: transformed.tagName,
    customElement: true,
    superclass: { name: "HTMLElement" },
    ...(members.length > 0 ? { members } : {}),
    ...(attributes.length > 0 ? { attributes } : {}),
    ...(events.length > 0 ? { events } : {}),
    ...(slots.length > 0 ? { slots } : {}),
    ...(cssParts.length > 0 ? { cssParts } : {}),
    ...(cssProperties.length > 0 ? { cssProperties } : {}),
  }

  const moduleExports = [
    {
      kind: "js",
      name: "default",
      declaration: { name: transformed.className, module: modulePath },
    },
  ]
  if (transformed.exportName) {
    moduleExports.push({
      kind: "js",
      name: transformed.exportName,
      declaration: { name: transformed.className, module: modulePath },
    })
  }
  moduleExports.push({
    kind: "custom-element-definition",
    name: transformed.tagName,
    declaration: { name: transformed.className, module: modulePath },
  })

  return {
    kind: "javascript-module",
    path: modulePath,
    declarations: [declaration],
    exports: moduleExports,
  }
}

function serializeCustomElementsManifest(modules) {
  const sortedModules = [...modules].sort((left, right) => left.path.localeCompare(right.path))
  return `${JSON.stringify({ schemaVersion: "1.0.0", readme: "", modules: sortedModules }, null, 2)}\n`
}
