import { execFile } from "node:child_process"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { promisify } from "node:util"

import { describe, expect, it } from "vitest"

const execFileAsync = promisify(execFile)
const scriptPath = fileURLToPath(new URL("../scripts/generate-native-types.mjs", import.meta.url))

describe("generate-native-types script", () => {
  it("skips with a warning and exits 0 in --check mode when cargo is not installed", async () => {
    const emptyBinDir = await mkdtemp(join(tmpdir(), "naos-no-cargo-"))
    try {
      const { stderr, stdout } = await execFileAsync(process.execPath, [scriptPath, "--check"], {
        env: { ...process.env, PATH: emptyBinDir },
      })
      expect(stdout).toBe("")
      expect(stderr).toContain(
        "[check-native-types] cargo not found - skipping native type regeneration check.",
      )
    } finally {
      await rm(emptyBinDir, { force: true, recursive: true })
    }
  })

  it("still fails in write mode when cargo is not installed", async () => {
    const emptyBinDir = await mkdtemp(join(tmpdir(), "naos-no-cargo-write-"))
    try {
      await expect(
        execFileAsync(process.execPath, [scriptPath], {
          env: { ...process.env, PATH: emptyBinDir },
        }),
      ).rejects.toMatchObject({ code: expect.any(Number) })
    } finally {
      await rm(emptyBinDir, { force: true, recursive: true })
    }
  })
})
