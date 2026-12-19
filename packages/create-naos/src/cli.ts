import { readFileSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"

import { scaffoldNaosProject } from "./index.js"

export type CreateNaosIo = {
  stderr: { write(chunk: string): unknown }
  stdout: { write(chunk: string): unknown }
}

const helpText = `Usage:
  create-naos [directory]

Scaffold a Naos + Vite starter project into directory (default: naos-app).
The directory must be empty or absent.

Options:
  -h, --help     Show this help.
  -v, --version  Print the create-naos version.
`

/**
 * Runs the `create-naos` command line. Returns the process exit code.
 */
export async function runCreateNaos(
  argv: readonly string[],
  io: CreateNaosIo,
  platform: NodeJS.Platform = process.platform,
): Promise<number> {
  const [first, ...rest] = argv

  if (first === "-h" || first === "--help") {
    io.stdout.write(helpText)
    return 0
  }
  if (first === "-v" || first === "--version") {
    io.stdout.write(`${readVersion()}\n`)
    return 0
  }
  if (first?.startsWith("-")) {
    io.stderr.write(`Unknown option: ${first}\n\n${helpText}`)
    return 1
  }
  if (rest.length > 0) {
    io.stderr.write(`Unexpected extra argument: ${rest[0]}\n\n${helpText}`)
    return 1
  }

  const target = first ?? "naos-app"
  try {
    const { projectName, targetDir } = await scaffoldNaosProject(target)
    io.stdout.write(
      [
        `Scaffolded ${projectName} in ${targetDir}`,
        "",
        "Next steps:",
        `  cd ${quoteShellArgument(target, platform)}`,
        "  pnpm install   (or npm install)",
        "  pnpm dev       start the Vite dev server",
        "  pnpm build     production build",
        "",
      ].join("\n"),
    )
    return 0
  } catch (error) {
    io.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`)
    return 1
  }
}

/**
 * Quotes a path for the "next steps" hint so it can be pasted into a shell.
 * Plain paths stay unquoted.
 */
export function quoteShellArgument(value: string, platform: NodeJS.Platform): string {
  if (/^[\w./:@%+=,-]+$/u.test(value)) {
    return value
  }
  if (platform === "win32") {
    return `"${value.replaceAll('"', '""')}"`
  }
  return `'${value.replaceAll("'", "'\\''")}'`
}

function readVersion(): string {
  const packageJsonPath = resolve(dirname(fileURLToPath(import.meta.url)), "..", "package.json")
  const packageJson = JSON.parse(readFileSync(packageJsonPath, "utf8")) as { version?: unknown }
  return typeof packageJson.version === "string" ? packageJson.version : "unknown"
}
