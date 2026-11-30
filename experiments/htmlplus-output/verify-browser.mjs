import { execFileSync, spawnSync } from "node:child_process"
import { copyFile, mkdir, readFile, realpath } from "node:fs/promises"
import { basename, dirname, join, resolve } from "node:path"

// Complete one generated scratch tree with the checkout's tracked tests, demo and packaging scripts.
const scratch = await realpath(process.argv[2])
const variant = process.argv[3] ?? "lean"
const html = resolve(process.argv[4] ?? "../htmlplus")
const measurements = JSON.parse(await readFile(join(scratch, "measurements.json"), "utf8"))
if (
  !basename(scratch).startsWith("htmlplus-output-") ||
  !Object.hasOwn(measurements.measurements, variant)
)
  throw new Error("Expected a scratch directory and variant from measure.mjs.")
const root = join(scratch, variant)
if ((await realpath(root)) === (await realpath(html)))
  throw new Error("Expected an isolated checkout.")
for (const file of execFileSync("git", ["ls-files", "-z"], { cwd: html, encoding: "utf8" }).split(
  "\0",
)) {
  if (!file || file.startsWith("src/") || file === "package.json") continue
  await mkdir(dirname(join(root, file)), { recursive: true })
  await copyFile(join(html, file), join(root, file))
}
const run = spawnSync("npm", ["run", "test:browser", "--", "--workers=3", "--reporter=line"], {
  cwd: root,
  stdio: "inherit",
})
if (run.error) throw run.error
process.exitCode = run.status ?? 1
