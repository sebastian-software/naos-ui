import { readFileSync } from "node:fs"
import { mkdir, readFile, stat, writeFile } from "node:fs/promises"
import { createRequire } from "node:module"
import { basename, dirname, isAbsolute, relative, resolve, sep } from "node:path"
import { fileURLToPath } from "node:url"

import {
  createNaosPackageContextCache,
  getNativeInfo,
  isNaosCompilerError,
  renderDeclarativeShadowDomAsync,
  renderNaosElementDeclaration,
  transformComponentAsync,
  type CompileMode,
  type DomBackend,
  type NaosDiagnostic,
  type NaosPackageContextCache,
} from "@naos-ui/compiler"

import { extractInlineStyleImports } from "./inline-styles.js"
import { relativizeSourceMap } from "./source-map.js"

/** Working directory and output streams for {@link runCli}. */
export type CliIo = {
  cwd?: string
  stderr: { write(chunk: string): unknown }
  stdout: { write(chunk: string): unknown }
}

type ParsedArgs = {
  domBackend?: DomBackend
  dts: boolean
  help: boolean
  inputs: string[]
  json: boolean
  mode?: CompileMode
  outDir?: string
  output?: string
  pretty: boolean
  props?: string
  stdout: boolean
}

const helpText = `Usage:
  naos <command> [options]

Commands:
  compile <input>     Compile one .wc.tsx module to JavaScript.
  prerender <input>   Prerender one .wc.tsx module to HTML with Declarative Shadow DOM.
  info                Print platform and native compiler metadata as JSON.
  help [command]      Show help for naos or for one command.

Options:
  -h, --help          Show this help.
  -v, --version       Print the CLI, compiler, and native compiler versions.

Run \`naos <command> --help\` for command options.

Examples:
  naos compile src/counter.wc.tsx --dom-backend auto -o dist/counter.js
  naos compile src/counter.wc.tsx -o dist/counter.js --json
  naos prerender src/counter.wc.tsx --props '{"label":"Count"}' --stdout
  naos info --pretty
`

const compileHelpText = `Usage:
  naos compile <input> [--dom-backend auto|imperative|template] [--mode development|production|auto] [-o output] [--dts] [--stdout] [--json] [--pretty]
  naos compile <input...> --out-dir <dir> [--dom-backend auto|imperative|template] [--mode development|production|auto] [--dts] [--json] [--pretty]

Compile one or more .wc.tsx modules to JavaScript.

Options:
  -o, --out, --output <file>  Write JavaScript to a file.
  --out-dir <dir>             Write compiled files to a directory (batch mode).
  --dom-backend <backend>     DOM construction backend (default: imperative).
  --mode <mode>               Compilation mode: development, production, or auto (default: auto).
  --dts                       Also write the element's type declarations next to -o
                              (counter.js -> counter.d.ts). Requires -o or --out-dir.
  --stdout                    Print JavaScript to stdout. Cannot be combined with -o.
  --json                      Print a deterministic JSON summary. Requires -o.
  --pretty                    Pretty-print JSON output.
  -h, --help                  Show this help.
`

const prerenderHelpText = `Usage:
  naos prerender <input> [-o output] [--props json] [--stdout] [--json] [--pretty]

Prerender one .wc.tsx module to host HTML with Declarative Shadow DOM.

Options:
  -o, --out, --output <file>  Write HTML to a file.
  --stdout                   Print HTML to stdout. Cannot be combined with -o.
  --props <json>             JSON object used as initial prerender props.
  --json                     Print a deterministic JSON summary. Requires -o.
  --pretty                   Pretty-print JSON output.
  -h, --help                 Show this help.
`

const infoHelpText = `Usage:
  naos info [--json] [--pretty]

Print Node platform metadata and native compiler version metadata as JSON.

Options:
  --json     Print compact JSON. The default info output is pretty JSON.
  --pretty   Pretty-print JSON output. This is the default for info.
  -h, --help Show this help.
`

const commandHelpTexts: Record<CommandName, string> = {
  compile: compileHelpText,
  info: infoHelpText,
  prerender: prerenderHelpText,
}

type CommandName = "compile" | "info" | "prerender"

function isCommandName(value: string | undefined): value is CommandName {
  return value === "compile" || value === "info" || value === "prerender"
}

/**
 * An error in how the command was called. The CLI prints the message followed
 * by the usage of the command it belongs to.
 */
class CliUsageError extends Error {
  readonly command: CommandName | undefined

  constructor(message: string, command?: CommandName) {
    super(message)
    this.command = command
  }
}

/**
 * Run the `naos` CLI (`compile`, `prerender`, `info`) with the given arguments.
 * Resolves to the process exit code.
 */
export async function runCli(
  argv = process.argv.slice(2),
  io: CliIo = {
    stderr: process.stderr,
    stdout: process.stdout,
  },
): Promise<number> {
  const cwd = io.cwd ?? process.cwd()
  const [command, ...args] = argv

  try {
    switch (command) {
      case "compile":
        return await compileCommand(args, cwd, io)
      case "prerender":
        return await prerenderCommand(args, cwd, io)
      case "info":
        return infoCommand(args, io)
      case "help":
        return helpCommand(args, io)
      case "-v":
      case "--version":
        return versionCommand(args, io)
      case "-h":
      case "--help":
      case undefined:
        io.stdout.write(helpText)
        return 0
      default:
        throw new CliUsageError(`Unknown Naos command: ${command}`)
    }
  } catch (error) {
    if (error instanceof CliUsageError) {
      const usage = error.command ? commandHelpTexts[error.command] : helpText
      io.stderr.write(`${error.message}\n\n${usage}`)
      return 1
    }
    if (isNaosCompilerError(error)) {
      io.stderr.write(`${formatDiagnostics(error.diagnostics)}\n`)
      return 1
    }

    const message = error instanceof Error ? error.message : String(error)
    io.stderr.write(`${message}\n`)
    return 1
  }
}

function helpCommand(args: readonly string[], io: CliIo): number {
  const [topic, ...rest] = args
  if (rest.length > 0) {
    throw new CliUsageError(`Unexpected extra argument: ${rest[0]}`)
  }
  if (topic === undefined || topic === "-h" || topic === "--help") {
    io.stdout.write(helpText)
    return 0
  }
  if (!isCommandName(topic)) {
    throw new CliUsageError(`Unknown Naos command: ${topic}`)
  }
  io.stdout.write(commandHelpTexts[topic])
  return 0
}

function versionCommand(args: readonly string[], io: CliIo): number {
  if (args.length > 0) {
    throw new CliUsageError(`Unexpected argument: ${args[0]}`)
  }
  // Not named `require`: the CommonJS build rewrites import.meta.url to a
  // require("url") call, which a local `require` binding would shadow.
  const requireFromCli = createRequire(import.meta.url)
  const cliVersion = readOwnPackageVersion(fileURLToPath(import.meta.url), "@naos-ui/cli")
  let compilerVersion: string
  try {
    compilerVersion = readOwnPackageVersion(
      requireFromCli.resolve("@naos-ui/compiler"),
      "@naos-ui/compiler",
    )
  } catch {
    compilerVersion = "unknown"
  }
  let nativeVersion: string
  try {
    nativeVersion = getNativeInfo().coreVersion
  } catch (error) {
    nativeVersion = `unavailable (${error instanceof Error ? error.message : String(error)})`
  }
  io.stdout.write(
    `@naos-ui/cli ${cliVersion}\n@naos-ui/compiler ${compilerVersion}\nnative compiler ${nativeVersion}\n`,
  )
  return 0
}

/** Walks up from `fromPath` to the package.json named `packageName` and returns its version. */
function readOwnPackageVersion(fromPath: string, packageName: string): string {
  let directory = dirname(fromPath)
  while (true) {
    try {
      const manifest = JSON.parse(readFileSync(resolve(directory, "package.json"), "utf8")) as {
        name?: unknown
        version?: unknown
      }
      if (manifest.name === packageName && typeof manifest.version === "string") {
        return manifest.version
      }
    } catch {
      // No readable package.json here; keep walking up.
    }
    const parent = dirname(directory)
    if (parent === directory) {
      return "unknown"
    }
    directory = parent
  }
}

async function compileCommand(args: readonly string[], cwd: string, io: CliIo): Promise<number> {
  const parsed = parseArgs(args, "compile", {
    domBackend: true,
    dts: true,
    mode: true,
    multipleInputs: true,
    outDir: true,
    props: false,
  })
  if (parsed.help) {
    io.stdout.write(compileHelpText)
    return 0
  }
  const inputs = requireInputs(parsed, "compile")
  validateOutputMode(parsed, "compile")
  if (parsed.output && parsed.outDir) {
    throw new CliUsageError("naos compile cannot combine -o/--output with --out-dir", "compile")
  }
  if (parsed.outDir && parsed.stdout) {
    throw new CliUsageError("naos compile cannot combine --out-dir with --stdout", "compile")
  }
  if (inputs.length > 1 && !parsed.outDir) {
    throw new CliUsageError("Multiple input files require --out-dir", "compile")
  }
  if (parsed.dts && !parsed.output && !parsed.outDir) {
    throw new CliUsageError("naos compile --dts requires -o or --output", "compile")
  }

  if (parsed.outDir) {
    return compileBatch(parsed, inputs, cwd, io)
  }

  const filename = resolve(cwd, inputs[0]!)
  const outputPath = parsed.output ? resolve(cwd, parsed.output) : undefined
  const dtsPath = outputPath && parsed.dts ? declarationPath(outputPath) : null
  if (outputPath) {
    await assertOutputsDoNotOverwriteInput(filename, [
      outputPath,
      `${outputPath}.map`,
      ...(dtsPath ? [dtsPath] : []),
    ])
  }
  const source = await readInputFile(filename)
  const result = await transformComponentAsync({
    domBackend: parsed.domBackend,
    filename,
    mode: parsed.mode,
    source,
    sourcemap: Boolean(outputPath),
  })

  if (outputPath) {
    const summary = await writeCompiledOutputs(filename, outputPath, dtsPath, result)
    if (parsed.json) {
      writeJson(io, { command: "compile", ...summary }, parsed.pretty)
    }
    return 0
  }

  io.stdout.write(result.code)
  if (!result.code.endsWith("\n")) {
    io.stdout.write("\n")
  }
  return 0
}

type CompiledFileSummary = {
  className: string
  dts?: string
  hasChanged: boolean
  input: string
  map: string | null
  output: string
  package: {
    name: string
    tagPrefix: string
    version: string | null
  }
  shadow: boolean
  tagName: string
}

async function compileBatch(
  parsed: ParsedArgs,
  inputs: readonly string[],
  cwd: string,
  io: CliIo,
): Promise<number> {
  const outDir = resolve(cwd, parsed.outDir!)
  const resolvedInputs = inputs.map((input) => resolve(cwd, input))
  const baseDir = commonAncestorDirectory(resolvedInputs.map((input) => dirname(input)))
  const seenOutputs = new Map<string, string>()

  const entries = resolvedInputs.map((input) => {
    const rel = relative(baseDir, input)
    const outputPath = resolve(outDir, toCompiledOutputPath(rel))
    const existingInput = seenOutputs.get(outputPath)
    if (existingInput) {
      throw new Error(`Output path collision: ${outputPath} (from ${existingInput} and ${input})`)
    }
    seenOutputs.set(outputPath, input)
    const dtsPath = parsed.dts ? declarationPath(outputPath) : null
    return { dtsPath, input, outputPath }
  })

  for (const entry of entries) {
    await assertOutputsDoNotOverwriteInput(entry.input, [
      entry.outputPath,
      `${entry.outputPath}.map`,
      ...(entry.dtsPath ? [entry.dtsPath] : []),
    ])
  }

  const packageContextCache: NaosPackageContextCache = createNaosPackageContextCache()
  const summaries = await Promise.all(
    entries.map(async (entry) => {
      const source = await readInputFile(entry.input)
      const packageContext = packageContextCache.resolve(entry.input)
      const result = await transformComponentAsync({
        domBackend: parsed.domBackend,
        filename: entry.input,
        mode: parsed.mode,
        packageContext,
        source,
      })
      return writeCompiledOutputs(entry.input, entry.outputPath, entry.dtsPath, result)
    }),
  )

  if (parsed.json) {
    writeJson(
      io,
      {
        command: "compile",
        files: summaries,
        outDir,
      },
      parsed.pretty,
    )
  }
  return 0
}

async function writeCompiledOutputs(
  filename: string,
  outputPath: string,
  dtsPath: string | null,
  result: Awaited<ReturnType<typeof transformComponentAsync>>,
): Promise<CompiledFileSummary> {
  const code = result.map
    ? `${result.code}\n//# sourceMappingURL=${basename(outputPath)}.map\n`
    : result.code
  await mkdir(dirname(outputPath), { recursive: true })
  await writeFile(outputPath, code)
  let mapPath: string | null = null
  if (result.map) {
    mapPath = `${outputPath}.map`
    const map = relativizeSourceMap(result.map, outputPath)
    await writeFile(mapPath, `${JSON.stringify(map, null, 2)}\n`)
  }
  if (dtsPath) {
    await writeFile(dtsPath, renderNaosElementDeclaration(result))
  }
  return {
    className: result.className,
    ...(dtsPath ? { dts: dtsPath } : {}),
    hasChanged: result.hasChanged,
    input: filename,
    map: mapPath,
    output: outputPath,
    package: {
      name: result.package.name,
      tagPrefix: result.package.tagPrefix,
      version: result.package.version,
    },
    shadow: result.shadow,
    tagName: result.tagName,
  }
}

function commonAncestorDirectory(directories: readonly string[]): string {
  const [first, ...rest] = directories
  if (!first) {
    return ""
  }
  let common = first
  for (const directory of rest) {
    while (
      common !== directory &&
      !directory.startsWith(`${common}${sep}`) &&
      common !== dirname(common)
    ) {
      common = dirname(common)
    }
  }
  return common
}

function toCompiledOutputPath(relativeInputPath: string): string {
  if (/\.wc\.tsx?$/.test(relativeInputPath)) {
    return relativeInputPath.replace(/\.wc\.tsx?$/, ".js")
  }
  if (relativeInputPath.endsWith(".mts")) {
    return `${relativeInputPath.slice(0, -4)}.mjs`
  }
  if (relativeInputPath.endsWith(".cts")) {
    return `${relativeInputPath.slice(0, -4)}.cjs`
  }
  if (/\.(?:tsx?|jsx)$/.test(relativeInputPath)) {
    return relativeInputPath.replace(/\.(?:tsx?|jsx)$/, ".js")
  }
  return `${relativeInputPath}.js`
}

async function prerenderCommand(args: readonly string[], cwd: string, io: CliIo): Promise<number> {
  const parsed = parseArgs(args, "prerender", {
    domBackend: false,
    dts: false,
    mode: false,
    multipleInputs: false,
    outDir: false,
    props: true,
  })
  if (parsed.help) {
    io.stdout.write(prerenderHelpText)
    return 0
  }
  const input = requireInput(parsed, "prerender")
  const filename = resolve(cwd, input)
  validateOutputMode(parsed, "prerender")
  const outputPath = parsed.output ? resolve(cwd, parsed.output) : undefined
  if (outputPath) {
    await assertOutputsDoNotOverwriteInput(filename, [outputPath])
  }
  const source = await readInputFile(filename)
  const props = parsed.props ? parseProps(parsed.props) : undefined
  const inlineStyles = await resolveInlineStyles(source, filename)
  const result = await renderDeclarativeShadowDomAsync({
    filename,
    inlineStyles,
    props,
    source,
  })

  if (outputPath) {
    await mkdir(dirname(outputPath), { recursive: true })
    await writeFile(outputPath, `${result.html}\n`)
    if (parsed.json) {
      writeJson(
        io,
        {
          command: "prerender",
          input: filename,
          output: outputPath,
          shadow: result.shadow,
          tagName: result.tagName,
          usesDeclarativeShadowDom: result.usesDeclarativeShadowDom,
        },
        parsed.pretty,
      )
    }
    return 0
  }

  io.stdout.write(`${result.html}\n`)
  return 0
}

function infoCommand(args: readonly string[], io: CliIo): number {
  const parsed = parseArgs(args, "info", {
    domBackend: false,
    dts: false,
    mode: false,
    multipleInputs: false,
    outDir: false,
    props: false,
  })
  if (parsed.help) {
    io.stdout.write(infoHelpText)
    return 0
  }
  if (parsed.inputs.length > 0 || parsed.output || parsed.stdout) {
    throw new CliUsageError("naos info does not accept input, output, or --stdout", "info")
  }
  const native = getNativeInfo()
  writeJson(
    io,
    {
      arch: process.arch,
      native,
      node: process.versions.node,
      platform: process.platform,
    },
    parsed.pretty || !parsed.json,
  )
  return 0
}

function parseArgs(
  args: readonly string[],
  command: CommandName,
  options: {
    domBackend: boolean
    dts: boolean
    mode: boolean
    multipleInputs: boolean
    outDir: boolean
    props: boolean
  },
): ParsedArgs {
  const parsed: ParsedArgs = {
    dts: false,
    help: false,
    inputs: [],
    json: false,
    pretty: false,
    stdout: false,
  }

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]
    if (arg === "-h" || arg === "--help") {
      parsed.help = true
      continue
    }
    if (arg === "-o" || arg === "--out" || arg === "--output") {
      parsed.output = readOptionValue(args, index, arg, command)
      index += 1
      continue
    }
    if (arg === "--out-dir" && options.outDir) {
      parsed.outDir = readOptionValue(args, index, arg, command)
      index += 1
      continue
    }
    if (arg === "--json") {
      parsed.json = true
      continue
    }
    if (arg === "--pretty") {
      parsed.pretty = true
      continue
    }
    if (arg === "--stdout") {
      parsed.stdout = true
      continue
    }
    if (arg === "--dom-backend" && options.domBackend) {
      parsed.domBackend = parseDomBackend(readOptionValue(args, index, arg, command), command)
      index += 1
      continue
    }
    if (arg === "--mode" && options.mode) {
      parsed.mode = parseCompileMode(readOptionValue(args, index, arg, command), command)
      index += 1
      continue
    }
    if (arg === "--dts" && options.dts) {
      parsed.dts = true
      continue
    }
    if (arg === "--props" && options.props) {
      parsed.props = readOptionValue(args, index, arg, command)
      index += 1
      continue
    }
    if (arg?.startsWith("-")) {
      throw new CliUsageError(`Unsupported option: ${arg}`, command)
    }
    if (!options.multipleInputs && parsed.inputs.length > 0) {
      throw new CliUsageError(`Unexpected extra input: ${arg}`, command)
    }
    if (arg !== undefined) {
      parsed.inputs.push(arg)
    }
  }

  return parsed
}

async function readInputFile(filename: string): Promise<string> {
  try {
    return await readFile(filename, "utf8")
  } catch (error) {
    if (isNodeError(error) && error.code === "ENOENT") {
      throw new Error(`Input file not found: ${filename}`)
    }
    throw error
  }
}

function validateOutputMode(parsed: ParsedArgs, command: CommandName): void {
  if (parsed.output && parsed.stdout) {
    throw new CliUsageError(`naos ${command} cannot combine -o/--output with --stdout`, command)
  }
  if (!parsed.json) {
    return
  }
  if (parsed.stdout) {
    throw new CliUsageError(`naos ${command} --json cannot be combined with --stdout`, command)
  }
  if (!parsed.output && !parsed.outDir) {
    throw new CliUsageError(`naos ${command} --json requires -o or --output`, command)
  }
}

/** The declaration file TypeScript looks up for a JavaScript output path. */
function declarationPath(outputPath: string): string {
  const match = /\.([cm]?)js$/.exec(outputPath)
  if (!match) {
    return `${outputPath}.d.ts`
  }
  return `${outputPath.slice(0, -match[0].length)}.d.${match[1]}ts`
}

/**
 * Refuses to write generated files over the input module. Paths are compared
 * as resolved strings and, when both exist, by file identity, so symlinks and
 * case-insensitive file systems are covered too.
 */
async function assertOutputsDoNotOverwriteInput(
  input: string,
  outputs: readonly string[],
): Promise<void> {
  const inputStats = await stat(input).catch(() => null)
  for (const output of outputs) {
    let sameFile = output === input
    if (!sameFile && inputStats) {
      const outputStats = await stat(output).catch(() => null)
      sameFile =
        outputStats !== null &&
        outputStats.dev === inputStats.dev &&
        outputStats.ino === inputStats.ino
    }
    if (sameFile) {
      throw new Error(`Refusing to overwrite the input file: ${output}`)
    }
  }
}

function writeJson(io: CliIo, value: unknown, pretty: boolean): void {
  io.stdout.write(`${JSON.stringify(value, null, pretty ? 2 : 0)}\n`)
}

function isNodeError(error: unknown): error is NodeJS.ErrnoException {
  return error instanceof Error && "code" in error
}

function readOptionValue(
  args: readonly string[],
  index: number,
  option: string,
  command: CommandName,
): string {
  const value = args[index + 1]
  if (!value || value.startsWith("-")) {
    throw new CliUsageError(`Missing value for ${option}`, command)
  }
  return value
}

function requireInput(parsed: ParsedArgs, command: CommandName): string {
  const [input] = requireInputs(parsed, command)
  return input!
}

function requireInputs(parsed: ParsedArgs, command: CommandName): readonly string[] {
  if (parsed.inputs.length === 0) {
    throw new CliUsageError(`naos ${command} requires an input file`, command)
  }
  return parsed.inputs
}

function parseProps(source: string): Record<string, unknown> {
  let value: unknown
  try {
    value = JSON.parse(source)
  } catch (error) {
    throw new Error(
      `--props is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
    )
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("--props must be a JSON object")
  }
  return value as Record<string, unknown>
}

function parseDomBackend(value: string, command: CommandName): DomBackend {
  if (value === "auto" || value === "imperative" || value === "template") {
    return value
  }
  throw new CliUsageError("--dom-backend must be auto, imperative, or template", command)
}

function parseCompileMode(value: string, command: CommandName): CompileMode {
  if (value === "development" || value === "production" || value === "auto") {
    return value
  }
  throw new CliUsageError("--mode must be development, production, or auto", command)
}

/**
 * Reads the CSS behind the module's `?inline` style imports. Static imports
 * are extracted directly from the module source (skipping comments, strings,
 * and template/regex literals) so prerender avoids running a full component
 * transform just to discover stylesheets, and all matched CSS files are read
 * concurrently. Relative and absolute paths resolve directly; package
 * specifiers use Node's require resolution from the importing module.
 */
async function resolveInlineStyles(
  source: string,
  filename: string,
): Promise<Record<string, string> | undefined> {
  const styleImports = extractInlineStyleImports(source)
  if (styleImports.length === 0) {
    return undefined
  }

  const entries = await Promise.all(
    styleImports.map(async (styleImport) => {
      const cssPath = resolveStyleSpecifier(stripQuery(styleImport.source), filename)
      try {
        const cssText = await readFile(cssPath, "utf8")
        return [styleImport.localName, cssText] as const
      } catch (error) {
        if (isNodeError(error) && error.code === "ENOENT") {
          throw new Error(
            `Inline CSS file not found: ${cssPath} (imported as "${styleImport.source}" from ${filename})`,
          )
        }
        throw error
      }
    }),
  )
  return Object.fromEntries(entries)
}

function resolveStyleSpecifier(specifier: string, importer: string): string {
  if (specifier.startsWith("file:")) {
    return fileURLToPath(specifier)
  }
  if (specifier.startsWith("./") || specifier.startsWith("../") || isAbsolute(specifier)) {
    return resolve(dirname(importer), specifier)
  }
  try {
    return createRequire(importer).resolve(specifier)
  } catch (error) {
    throw new Error(
      `Could not resolve inline CSS import "${specifier}" from ${importer}: ${
        error instanceof Error ? error.message : String(error)
      }. The CLI resolves package specifiers like Node does; bundler aliases are not supported.`,
    )
  }
}

function stripQuery(id: string): string {
  return id.split("?")[0] ?? id
}

function formatDiagnostics(diagnostics: readonly NaosDiagnostic[]): string {
  return diagnostics
    .map((diagnostic) => {
      const location = diagnostic.loc
        ? `:${diagnostic.loc.startLine}:${diagnostic.loc.startColumn}`
        : diagnostic.span
          ? `:${diagnostic.span.start}-${diagnostic.span.end}`
          : ""
      const hint = diagnostic.hint ? `\nhint: ${diagnostic.hint}` : ""
      const docs = diagnostic.docsUrl ? `\ndocs: ${diagnostic.docsUrl}` : ""
      return `${diagnostic.filename}${location} ${diagnostic.severity} ${diagnostic.code}: ${diagnostic.message}${hint}${docs}`
    })
    .join("\n")
}
