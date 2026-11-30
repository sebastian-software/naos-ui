// Run from the Naos checkout. The HTML+ sources and production dependencies come from its sibling.
import { staticDom, sharedDom } from "./static-dom.mjs"
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { cp, mkdir, mkdtemp, readFile, symlink, writeFile } from "node:fs/promises"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import { basename, join, resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { brotliCompressSync, gzipSync } from "node:zlib"

const html = resolve(process.argv[2] ?? "../htmlplus")
const naos = resolve(import.meta.dirname, "../..")
const load = createRequire(join(html, "package.json"))
const { build, transform, version } = load("esbuild")
const { transformComponent } = await import(
  pathToFileURL(join(naos, "packages/compiler/dist/index.mjs"))
)
const { componentSources } = await import(
  pathToFileURL(join(html, "scripts/component-sources.mjs"))
)
const ts = createRequire(import.meta.url)("typescript")
const components = await componentSources()
const scratch = await mkdtemp(join(tmpdir(), "htmlplus-output-"))
const read = (file) => readFile(file, "utf8")
const bytes = (source) => Buffer.byteLength(source)
const commit = (dir) =>
  execFileSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" }).trim()

// These output-level prototypes deliberately match the pinned compiler's method boundaries.
function method(name) {
  return new RegExp(`^  ${name}\\([^\\n]*\\) \\{\\n[\\s\\S]*?^  \\}\\n`, "m")
}
function removeMethod(source, name) {
  assert.match(source, method(name))
  return source.replace(method(name), "")
}
function replaceOnce(source, original, replacement) {
  assert.equal(source.split(original).length, 2, original)
  return source.replace(original, () => replacement)
}
const hydrationMethods = [
  "#requiredHydrationElement",
  "#requiredHydrationText",
  "#hydrationError",
  "#isDevelopment",
]
const formMethods = [
  "get form",
  "get labels",
  "get validity",
  "get validationMessage",
  "get willValidate",
  "checkValidity",
  "reportValidity",
]
const reference = await read(join(html, "src/switch.generated.js"))
function referenceMethod(source, name) {
  const block = source.match(method(name))?.[0]
  assert.equal(block, reference.match(method(name))?.[0], name)
  assert.ok(block, name)
  return block
}
const sharedHydration = [
  'import { findHydrationMarker as __naosFindHydrationMarker } from "./naos-runtime.generated.js";',
  ...hydrationMethods.map((name) => {
    const block = referenceMethod(reference, name)
    return block
      .trim()
      .replace(name + "(", "export function " + name.slice(1) + "(")
      .replace(/\(marker\)/, "(root, host, marker)")
      .replace(/\(reason\)/, "(host, reason)")
      .replaceAll("this.#root", "root")
      .replaceAll("this.#hydrationError(", "hydrationError(host, ")
      .replaceAll("this.localName", "host.localName")
  }),
].join("\n")
const base = "(globalThis.HTMLElement ?? class {\n})"
const sharedForm = `const formKey = Symbol.for("naos.formControl");\nexport class FormElement extends ${base} {\n${formMethods.map((name) => referenceMethod(reference, name).replaceAll("this.#internals", "this[formKey].internals")).join("")}}\n`

function shareHydration(source) {
  for (const name of hydrationMethods) source = source.replace(referenceMethod(source, name), "")
  return (
    'import { requiredHydrationElement, requiredHydrationText, isDevelopment } from "./output-hydration.generated.js";\n' +
    source
      .replaceAll("this.#requiredHydrationElement(", "requiredHydrationElement(this.#root, this, ")
      .replaceAll("this.#requiredHydrationText(", "requiredHydrationText(this.#root, this, ")
      .replaceAll("this.#isDevelopment()", "isDevelopment()")
  )
}
function shareForm(source) {
  if (!source.includes("static formAssociated = true;")) return source
  for (const name of formMethods) source = source.replace(referenceMethod(source, name), "")
  return (
    'import { FormElement } from "./output-form.generated.js";\n' +
    replaceOnce(source, "extends " + base, "extends FormElement")
  )
}
function pruneStorage(source) {
  for (const [, field] of source.matchAll(/^  #(node\d+|text\d+);$/gm)) {
    // Drop write-only storage. Keep every hydration lookup and its mismatch check.
    if (new RegExp(`this\\.#${field}\\b(?! = )`).test(source)) continue
    source = source
      .replace(`  #${field};\n`, "")
      .replace(new RegExp(`^ +this\\.#${field} = (?:node|text)\\d+;\\n`, "gm"), "")
      .replaceAll(`this.#${field} = this.#requiredHydration`, "this.#requiredHydration")
    assert.doesNotMatch(source, new RegExp(`this\\.#${field}\\b`))
  }
  return source
}
const checkMarkerRange = `import { requiredHydrationElement } from "./output-hydration.generated.js";
export function checkMarkerRange(root, host, start, end) {
  for (let index = start; index <= end; index++) requiredHydrationElement(root, host, "node" + index);
}`

function groupMarkerChecks(source) {
  const pattern = /(?:^      requiredHydrationElement\(this\.#root, this, "node\d+"\);\n){3,}/gm
  const grouped = source.replace(pattern, (sequence) => {
    const ids = [...sequence.matchAll(/"node(\d+)"/g)].map((match) => Number(match[1]))
    if (!ids.every((id, i) => id === ids[0] + i)) return sequence
    return `      checkMarkerRange(this.#root, this, ${ids[0]}, ${ids.at(-1)});\n`
  })
  return grouped === source
    ? source
    : 'import { checkMarkerRange } from "./output-range.generated.js";\n' + grouped
}

// Restricted to methods with exactly the compiler's form/host destructuring.
// A compiler implementation would lower the resolved authoring symbol in the AST.
function directHost(source) {
  const declaration = /^ +const \{ form, host \} = this\.#createBindings\(\);\n/gm
  if (!source.match(declaration)) return source
  const factory = source.match(method("#createBindings"))?.[0]
  if (!factory?.includes("return { form, host };")) return source
  let replaced = false
  let code = source.replace(/^  [#\w]+\([^\n]*\) \{\n[\s\S]*?^  \}\n/gm, (body) => {
    if (!body.match(declaration)) return body
    const direct = body.replace(declaration, "").replaceAll("host().element", "this")
    if (/\b(?:host|form|function)\b/.test(direct)) return body
    replaced = true
    return direct
  })
  if (replaced && !code.includes("this.#createBindings()"))
    code = removeMethod(code, "#createBindings")
  return code
}

function clientOnly(source) {
  for (const name of ["#hydrate", "#remount", ...hydrationMethods])
    source = removeMethod(source, name)
  source = source.replace(/^      hydrate: \(\) => this\.#hydrate\(\),?\n/m, "")
  return replaceOnce(
    source,
    "    super();",
    '    super();\n    if (this.shadowRoot) throw new Error("Client-only element received a declarative shadow root");',
  )
}

async function normalizeCompilerOutput(code, header) {
  const compiled = await build({
    stdin: { contents: code, loader: "ts" },
    format: "esm",
    target: "es2022",
    bundle: true,
    write: false,
    plugins: [
      {
        name: "component-imports",
        setup(builder) {
          builder.onResolve({ filter: /.*/ }, ({ path }) => ({
            path: path === "@naos-ui/runtime/internal" ? "./naos-runtime.generated.js" : path,
            external: true,
          }))
        },
      },
    ],
  })
  return (
    header +
    "\n" +
    (await transform(compiled.outputFiles[0].text, { format: "esm", target: "es2022" })).code
  )
}
const generatedSections = { mount: 0, hydration: 0, form: 0, bindings: 0, other: 0 }
function classify(source, filename) {
  let other = bytes(source)
  const ast = ts.createSourceFile(filename, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS)
  const classes = ast.statements
    .flatMap((stmt) => (ts.isVariableStatement(stmt) ? [...stmt.declarationList.declarations] : []))
    .filter((decl) => decl.initializer && ts.isClassExpression(decl.initializer))
  assert.equal(classes.length, 1, filename)
  for (const member of classes[0].initializer.members) {
    const name = member.name?.getText(ast)
    const group =
      name === "#mount"
        ? "mount"
        : ["#hydrate", "#remount", ...hydrationMethods].includes(name)
          ? "hydration"
          : name === "#createBindings"
            ? "bindings"
            : [
                  "#syncModel",
                  "#syncFormValue",
                  "#validateForm",
                  "form",
                  "labels",
                  "validity",
                  "validationMessage",
                  "willValidate",
                  "setCustomValidity",
                  "checkValidity",
                  "reportValidity",
                  "formResetCallback",
                  "formStateRestoreCallback",
                  "formDisabledCallback",
                  "value",
                  "checked",
                  "defaultChecked",
                  "defaultValue",
                ].includes(name)
              ? "form"
              : undefined
    if (!group) continue
    const size = bytes(member.getFullText(ast))
    generatedSections[group] += size
    other -= size
  }
  generatedSections.other += other
}

const auto = new Map()
const templateEligible = []
for (const component of components) {
  classify(await read(component.output), component.output)
  const request = { filename: component.file, source: component.source }
  const emitted = transformComponent(request)
  assert.equal(
    await normalizeCompilerOutput(emitted.code, component.header),
    await read(component.output),
  )
  const candidate = transformComponent({ ...request, domBackend: "auto" })
  auto.set(component.basename, await normalizeCompilerOutput(candidate.code, component.header))
  try {
    transformComponent({ ...request, domBackend: "template" })
    templateEligible.push(component.basename)
  } catch (error) {
    if (!error.diagnostics?.some((issue) => issue.code === "NAOS_TEMPLATE_BACKEND_INELIGIBLE"))
      throw error
  }
}

const variants = {
  baseline: [],
  auto: ["auto"],
  storage: ["storage"],
  hydration: ["hydration"],
  forms: ["forms"],
  directHost: ["host"],
  lean: ["storage", "hydration", "host"],
  storageHydration: ["storage", "hydration"],
  markerRanges: ["storage", "hydration", "ranges"],
  staticDom: ["storage", "static"],
  tableCombined: ["storage", "static", "hydration", "forms"],
  combined: ["storage", "hydration", "forms"],
  clientOnly: ["client", "storage", "forms"],
}
const entries = {
  switch: ["switch"],
  select: ["select"],
  tags: ["tags"],
  date: ["date-picker"],
  three: ["switch", "select", "tags"],
  all: ["index"],
}
const result = {
  html: commit(html),
  naos: commit(naos),
  node: process.version,
  esbuild: version,
  platform: process.platform,
  arch: process.arch,
  templateEligible,
  autoChanged: [],
  staticComponents: [],
  generatedSections,
  components: components.length,
  measurements: {},
}
for (const [variant, features] of Object.entries(variants)) {
  const root = join(scratch, variant),
    src = join(root, "src")
  await mkdir(root)
  await cp(join(html, "src"), src, { recursive: true })
  await symlink(join(html, "node_modules"), join(root, "node_modules"), "dir")
  await cp(join(html, "package.json"), join(root, "package.json"))
  let generatedBytes = 0
  for (const component of components) {
    let source = await read(component.output)
    if (features.includes("auto")) {
      if (auto.get(component.basename) !== source) result.autoChanged.push(component.basename)
      source = auto.get(component.basename)
    }
    if (features.includes("host")) source = directHost(source)
    if (features.includes("storage")) source = pruneStorage(source)
    if (features.includes("static")) {
      const rewritten = staticDom(source)
      if (variant === "staticDom" && rewritten !== source)
        result.staticComponents.push(component.basename)
      source = rewritten
    }
    if (features.includes("client")) source = clientOnly(source)
    if (features.includes("hydration")) source = shareHydration(source)
    if (features.includes("ranges")) source = groupMarkerChecks(source)
    if (features.includes("forms")) source = shareForm(source)
    if (!source.startsWith(component.header)) {
      source = component.header + "\n" + replaceOnce(source, component.header + "\n", "")
    }
    await writeFile(join(src, basename(component.output)), source)
    generatedBytes += bytes(source)
  }
  for (const [feature, name, source] of [
    ["hydration", "output-hydration.generated", sharedHydration],
    ["forms", "output-form.generated", sharedForm],
    ["static", "output-dom.generated", sharedDom],
    ["ranges", "output-range.generated", checkMarkerRange],
  ]) {
    if (!features.includes(feature)) continue
    const code = (await transform(source, { format: "esm", target: "es2022" })).code
    await writeFile(join(src, name + ".js"), code)
    generatedBytes += bytes(code)
  }
  const measurement = { generatedBytes, entries: {} }
  for (const [entry, elements] of Object.entries(entries)) {
    const contents = elements
      .map((name) => `import "./src/${name === "index" ? "index" : "elements/" + name}.ts";`)
      .join("\n")
    const { outputFiles, metafile } = await build({
      metafile: true,
      absWorkingDir: root,
      ...(elements.length === 1
        ? {
            entryPoints: [
              elements[0] === "index" ? "src/index.ts" : `src/elements/${elements[0]}.ts`,
            ],
          }
        : { stdin: { contents, resolveDir: root } }),
      bundle: true,
      minify: true,
      write: false,
      format: "esm",
      platform: "browser",
      target: "es2022",
      define: { "process.env.NODE_ENV": '"production"' },
    })
    const data = outputFiles[0].contents
    measurement.entries[entry] = {
      min: data.length,
      gzip: gzipSync(data).length,
      brotli: brotliCompressSync(data).length,
    }
    if (variant === "baseline") {
      const contributions = { generated: 0, runtime: 0, html: 0, sdk: 0, other: 0 }
      for (const [path, input] of Object.entries(Object.values(metafile.outputs)[0].inputs)) {
        const group = path.includes("node_modules/")
          ? path.includes("@ui-sdk/")
            ? "sdk"
            : "other"
          : path.endsWith("naos-runtime.generated.js")
            ? "runtime"
            : path.endsWith(".generated.js")
              ? "generated"
              : "html"
        contributions[group] += input.bytesInOutput
      }
      measurement.entries[entry].minifiedContributions = contributions
    }
  }
  result.measurements[variant] = measurement
}
result.runtimeBytes = bytes(await read(join(html, "src/naos-runtime.generated.js")))
result.sourceBytes = components.reduce((total, component) => total + bytes(component.source), 0)
await writeFile(join(scratch, "measurements.json"), JSON.stringify(result, null, 2) + "\n")
console.log(scratch)
console.table(
  Object.entries(result.measurements).map(([variant, m]) => ({
    variant,
    generated: m.generatedBytes,
    ...Object.fromEntries(Object.entries(m.entries).map(([key, v]) => [key, v.gzip])),
  })),
)
