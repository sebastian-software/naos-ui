import { existsSync } from "node:fs"
import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { afterEach, describe, expect, it } from "vitest"

import { quoteShellArgument, runCreateNaos } from "./cli.js"

let workspace: string | null = null

afterEach(async () => {
  if (workspace) {
    await rm(workspace, { force: true, recursive: true })
    workspace = null
  }
})

function createIo() {
  let stdout = ""
  let stderr = ""
  return {
    stderr: { write: (chunk: string) => (stderr += chunk) },
    stderrText: () => stderr,
    stdout: { write: (chunk: string) => (stdout += chunk) },
    stdoutText: () => stdout,
  }
}

describe("create-naos command line", () => {
  it("prints help instead of scaffolding into a directory called --help", async () => {
    workspace = await mkdtemp(join(tmpdir(), "create-naos-cli-"))
    const cwd = process.cwd()
    process.chdir(workspace)
    try {
      for (const flag of ["--help", "-h"]) {
        const io = createIo()
        await expect(runCreateNaos([flag], io)).resolves.toBe(0)
        expect(io.stdoutText()).toContain("Usage:\n  create-naos [directory]")
        expect(existsSync(join(workspace, flag))).toBe(false)
      }
    } finally {
      process.chdir(cwd)
    }
  })

  it("prints the package version", async () => {
    const packageJson = JSON.parse(
      await readFile(new URL("../package.json", import.meta.url), "utf8"),
    ) as { version: string }

    for (const flag of ["--version", "-v"]) {
      const io = createIo()
      await expect(runCreateNaos([flag], io)).resolves.toBe(0)
      expect(io.stdoutText()).toBe(`${packageJson.version}\n`)
    }
  })

  it("rejects unknown options and extra arguments with usage", async () => {
    const unknown = createIo()
    await expect(runCreateNaos(["--template", "x"], unknown)).resolves.toBe(1)
    expect(unknown.stderrText()).toMatch(/^Unknown option: --template\n\nUsage:/)

    const extra = createIo()
    await expect(runCreateNaos(["one", "two"], extra)).resolves.toBe(1)
    expect(extra.stderrText()).toMatch(/^Unexpected extra argument: two\n\nUsage:/)
  })

  it("quotes the target directory in the next-steps hint", async () => {
    workspace = await mkdtemp(join(tmpdir(), "create-naos-cli-"))
    const target = join(workspace, "My App")
    const io = createIo()

    await expect(runCreateNaos([target], io, "linux")).resolves.toBe(0)
    expect(io.stdoutText()).toContain(`  cd '${target}'\n`)
  })

  it("quotes shell arguments only when needed", () => {
    expect(quoteShellArgument("my-app", "linux")).toBe("my-app")
    expect(quoteShellArgument("../apps/my_app", "darwin")).toBe("../apps/my_app")
    expect(quoteShellArgument("my app", "linux")).toBe("'my app'")
    expect(quoteShellArgument("it's", "linux")).toBe("'it'\\''s'")
    expect(quoteShellArgument("$HOME", "linux")).toBe("'$HOME'")
    expect(quoteShellArgument("my app", "win32")).toBe('"my app"')
  })
})
