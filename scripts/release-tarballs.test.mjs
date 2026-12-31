import assert from "node:assert/strict"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"
import { gunzipSync, gzipSync } from "node:zlib"
import { spawnSync } from "node:child_process"
import { validateReleaseSet, validateReleaseToolchain } from "./check-release-set.mjs"
import { readTarball, validateReleaseTarballs } from "./check-release-tarballs.mjs"
import { quoteForCmd } from "./pack-release.mjs"
import { isPublished, publishRelease } from "./publish-release.mjs"
import { javaScriptPackages, nativeTargets, publicPackages } from "./release-set.mjs"

const rootDir = fileURLToPath(new URL("..", import.meta.url))
const version = "9.8.7"

// Minimal ustar writer, enough to build fixtures like `pnpm pack` output.
// `{ type, name, prefix }` objects as values write special headers.
function tarGz(entries) {
  const blocks = []
  for (const [path, value] of Object.entries(entries)) {
    const {
      content = value,
      type = "0",
      name = path,
      prefix = "",
    } = typeof value === "object" && !Buffer.isBuffer(value) ? value : {}
    const body = Buffer.from(content)
    const header = Buffer.alloc(512)
    header.write(name, 0, 100, "utf8")
    header.write(prefix, 345, 155, "utf8")
    header.write("0000644\0", 100)
    header.write("0000000\0", 108)
    header.write("0000000\0", 116)
    header.write(`${body.length.toString(8).padStart(11, "0")}\0`, 124)
    header.write("00000000000\0", 136)
    header.write(type, 156)
    header.write("ustar\0", 257)
    header.write("00", 263)
    header.fill(" ", 148, 156)
    let checksum = 0
    for (const byte of header) {
      checksum += byte
    }
    header.write(`${checksum.toString(8).padStart(6, "0")}\0 `, 148)
    blocks.push(header, body, Buffer.alloc((512 - (body.length % 512)) % 512))
  }
  blocks.push(Buffer.alloc(1024))
  return gzipSync(Buffer.concat(blocks))
}

function manifestFor(name, overrides = {}) {
  const isNative = nativeTargets.some((target) => target.name === name)
  return isNative
    ? { name, version, main: "./naos-node.node", ...overrides }
    : {
        name,
        version,
        exports: { ".": { types: "./dist/index.d.mts", default: "./dist/index.mjs" } },
        dependencies: { "@naos-ui/core": `^${version}` },
        ...overrides,
      }
}

function tarballFor(name, { manifest = manifestFor(name), license = true } = {}) {
  const entries = { "package/package.json": JSON.stringify(manifest) }
  if (license) {
    entries["package/LICENSE"] = "Apache-2.0"
  }
  for (const target of [manifest.main, "./dist/index.d.mts", "./dist/index.mjs"]) {
    if (target) {
      entries[`package/${target.slice(2)}`] = "x"
    }
  }
  return tarGz(entries)
}

function withTarballs(files, action) {
  const directory = mkdtempSync(join(tmpdir(), "naos-release-tarballs-"))
  try {
    for (const [file, buffer] of Object.entries(files)) {
      writeFileSync(join(directory, file), buffer)
    }
    return action(directory)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
}

function fileName(name) {
  return `${name.replace("@", "").replace("/", "-")}-${version}.tgz`
}

function fullReleaseSet() {
  return Object.fromEntries(publicPackages.map(({ name }) => [fileName(name), tarballFor(name)]))
}

test("readTarball reads ustar entries", () => {
  const entries = readTarball(tarGz({ "package/a.txt": "hello", "package/b/c.json": "{}" }))
  assert.equal(entries.get("package/a.txt").toString(), "hello")
  assert.equal(entries.get("package/b/c.json").toString(), "{}")
})

function paxRecord(key, value) {
  const text = ` ${key}=${value}\n`
  let length = Buffer.byteLength(text)
  length += String(length).length
  if (String(length).length !== String(length - String(length).length).length) {
    length += 1
  }
  return `${length}${text}`
}

test("readTarball follows pax paths with multi-byte values, GNU long names, and ustar prefixes", () => {
  const longName = `package/${"d/".repeat(60)}file.js`
  const entries = readTarball(
    tarGz({
      pax: {
        type: "x",
        content: paxRecord("uname", "Jürgen") + paxRecord("path", "package/ünï.js"),
      },
      a: { name: "package/truncated-name", content: "pax" },
      gnu: { type: "L", content: `${longName}\0` },
      b: { name: "package/truncated", content: "gnu" },
      c: { name: "index.js", prefix: "package/lib", content: "prefix" },
    }),
  )
  assert.equal(entries.get("package/ünï.js")?.toString(), "pax")
  assert.equal(entries.get(longName)?.toString(), "gnu")
  assert.equal(entries.get("package/lib/index.js")?.toString(), "prefix")
})

test("readTarball rejects truncated archives and unsupported size fields", () => {
  const archive = Buffer.from(gunzipSync(tarGz({ "package/a.txt": "x".repeat(2000) })))
  assert.throws(() => readTarball(gzipSync(archive.subarray(0, 1024))), /truncated tar entry/)
  archive.write("\x80bad", 124)
  assert.throws(() => readTarball(gzipSync(archive)), /unsupported tar size field/)
})

test("tarball check accepts a complete, clean release set", () => {
  withTarballs(fullReleaseSet(), (directory) => {
    const { errors, tarballs } = validateReleaseTarballs(directory, { expect: "all", version })
    assert.deepEqual(errors, [])
    assert.equal(tarballs.length, publicPackages.length)
  })
})

test("tarball check rejects workspace: specs and a missing LICENSE (npm pack output, #331)", () => {
  const manifest = manifestFor("@naos-ui/vite", {
    dependencies: { "@naos-ui/compiler": "workspace:^" },
    optionalDependencies: { "@naos-ui/runtime": "catalog:" },
  })
  const files = {
    [fileName("@naos-ui/vite")]: tarballFor("@naos-ui/vite", { manifest, license: false }),
  }
  withTarballs(files, (directory) => {
    const { errors } = validateReleaseTarballs(directory, { version })
    assert.ok(errors.some((error) => error.includes("missing LICENSE")))
    assert.ok(errors.some((error) => error.includes('"workspace:^"')))
    assert.ok(errors.some((error) => error.includes('"catalog:"')))
  })
})

test("tarball check rejects missing entry points, wrong versions, and unknown packages", () => {
  const files = {
    "core.tgz": tarGz({
      "package/package.json": JSON.stringify(manifestFor("@naos-ui/core")),
      "package/LICENSE": "Apache-2.0",
    }),
    "router.tgz": tarballFor("@naos-ui/router", {
      manifest: manifestFor("@naos-ui/router", { version: "0.0.1" }),
    }),
    "other.tgz": tarballFor("left-pad", { manifest: manifestFor("left-pad") }),
  }
  withTarballs(files, (directory) => {
    const { errors } = validateReleaseTarballs(directory, { version })
    assert.ok(errors.some((error) => error.includes("entry point ./dist/index.mjs is missing")))
    assert.ok(errors.some((error) => error.includes(`version must be ${version}`)))
    assert.ok(errors.some((error) => error.includes("left-pad is not in the public release set")))
  })
})

test("tarball check requires every non-glob files entry, such as the wasm binary", () => {
  const manifest = manifestFor("@naos-ui/compiler-wasm", {
    files: ["dist/", "native/naos-compiler.wasm", "src/**/*.ts"],
  })
  const files = { "wasm.tgz": tarballFor("@naos-ui/compiler-wasm", { manifest }) }
  withTarballs(files, (directory) => {
    const { errors } = validateReleaseTarballs(directory, { version })
    assert.deepEqual(
      errors.map((error) => error.replace(/^.*?: /, "")),
      ['"files" entry native/naos-compiler.wasm is missing from the tarball'],
    )
  })
})

test("tarball check rejects bundled third-party code (#620)", () => {
  const manifest = manifestFor("@naos-ui/unplugin")
  const map = (sources, sourcesContent = []) => JSON.stringify({ sources, sourcesContent })
  const pack = (maps) =>
    tarGz({
      "package/package.json": JSON.stringify(manifest),
      "package/LICENSE": "Apache-2.0",
      "package/dist/index.d.mts": "x",
      "package/dist/index.mjs": "x",
      ...maps,
    })
  const files = {
    "bundled.tgz": pack({
      "package/dist/index.mjs.map": map(["../src/index.ts"]),
      "package/dist/main.mjs.map": map([
        "../../../node_modules/.pnpm/esbuild@0.28.2/node_modules/esbuild/lib/main.js",
        "../../../node_modules/@scope/pkg/index.js",
      ]),
    }),
  }
  withTarballs(files, (directory) => {
    const { errors } = validateReleaseTarballs(directory, { version })
    assert.deepEqual(
      errors.map((error) => error.replace(/^.*?: /, "")),
      ["dist/main.mjs bundles esbuild", "dist/main.mjs bundles @scope/pkg"],
    )
  })

  // Source text may mention node_modules, for example in an `exclude` default.
  const clean = {
    "clean.tgz": pack({
      "package/dist/index.mjs.map": map(["../src/index.ts"], ["const exclude = /node_modules/"]),
    }),
  }
  withTarballs(clean, (directory) => {
    assert.deepEqual(validateReleaseTarballs(directory, { version }).errors, [])
  })
})

test("tarball check CLI fails on a flag without a value", () => {
  const result = spawnSync(
    process.execPath,
    [fileURLToPath(new URL("check-release-tarballs.mjs", import.meta.url)), ".", "--expect"],
    { encoding: "utf8" },
  )
  assert.equal(result.status, 1)
  assert.match(result.stderr, /--expect needs a value/)
})

test("quoteForCmd quotes Windows arguments with spaces or shell characters", () => {
  assert.equal(quoteForCmd("D:\\a\\naos-ui\\release-tarballs"), "D:\\a\\naos-ui\\release-tarballs")
  assert.equal(quoteForCmd("C:\\Users\\Ada Lovelace\\Temp"), '"C:\\Users\\Ada Lovelace\\Temp"')
  assert.equal(quoteForCmd("a&b"), '"a&b"')
  assert.equal(quoteForCmd("C:\\My Dir\\"), '"C:\\My Dir\\\\"')
  assert.equal(quoteForCmd('say "hi"'), '"say ""hi"""')
})

test("tarball check requires every package of the expected subset exactly once", () => {
  const files = fullReleaseSet()
  delete files[fileName("@naos-ui/compiler-darwin-x64")]
  files["duplicate-core.tgz"] = tarballFor("@naos-ui/core")
  withTarballs(files, (directory) => {
    const { errors } = validateReleaseTarballs(directory, { expect: "all", version })
    assert.ok(errors.some((error) => error === "missing tarball for @naos-ui/compiler-darwin-x64"))
    assert.ok(errors.some((error) => error.includes("duplicate tarball for @naos-ui/core")))
  })
  withTarballs(fullReleaseSet(), (directory) => {
    const { errors } = validateReleaseTarballs(directory, { expect: "js", version })
    assert.ok(errors.some((error) => error.includes('not part of the "js" release subset')))
  })
})

function fakeNpm({ published = new Set(), failPublish, npmVersion = "11.20.0", viewError } = {}) {
  const calls = []
  const run = (args) => {
    calls.push(args)
    if (args[0] === "--version") {
      return { status: 0, stdout: `${npmVersion}\n`, stderr: "" }
    }
    if (args[0] === "view") {
      if (viewError) {
        return { status: 1, stdout: "", stderr: viewError }
      }
      return published.has(args[1])
        ? { status: 0, stdout: JSON.stringify(args[1].split("@").at(-1)), stderr: "" }
        : { status: 1, stdout: "", stderr: "npm error code E404" }
    }
    if (args[0] === "publish") {
      const name = JSON.parse(readTarball(readFileSync(args[1])).get("package/package.json")).name
      return { status: name === failPublish ? 1 : 0, stdout: "", stderr: "" }
    }
    throw new Error(`unexpected npm call: ${args.join(" ")}`)
  }
  return { calls, run }
}

function publishFixture(options) {
  return withTarballs(fullReleaseSet(), (directory) => {
    const npm = fakeNpm(options)
    let result
    let error
    try {
      result = publishRelease({
        directory,
        dryRun: options?.dryRun ?? false,
        run: npm.run,
        log: () => {},
        nodeVersion: "26.15.1",
        version,
      })
    } catch (caught) {
      error = caught
    }
    const publishedNames = npm.calls
      .filter(([command]) => command === "publish")
      .map(
        ([, path]) => JSON.parse(readTarball(readFileSync(path)).get("package/package.json")).name,
      )
    return { calls: npm.calls, error, publishedNames, result }
  })
}

test("publish runs natives first, then the JavaScript packages in release-set order", () => {
  const { error, publishedNames, calls } = publishFixture()
  assert.equal(error, undefined)
  assert.deepEqual(publishedNames, [
    ...nativeTargets.map(({ name }) => name),
    ...javaScriptPackages.map(({ name }) => name),
  ])
  const publishCall = calls.find(([command]) => command === "publish")
  assert.ok(publishCall.includes("--provenance"))
  assert.ok(!publishCall.includes("--dry-run"))
})

test("publish skips versions that are already on npm, so a rerun finishes the release (#336)", () => {
  const alreadyPublished = new Set(
    [...nativeTargets, javaScriptPackages[0]].map(({ name }) => `${name}@${version}`),
  )
  const { error, publishedNames, result } = publishFixture({ published: alreadyPublished })
  assert.equal(error, undefined)
  assert.deepEqual(
    publishedNames,
    javaScriptPackages.slice(1).map(({ name }) => name),
  )
  assert.equal(result.skipped.length, alreadyPublished.size)
})

test("publish stops at the first failure and says a rerun resumes", () => {
  const { error, publishedNames } = publishFixture({ failPublish: "@naos-ui/runtime" })
  assert.match(error.message, /rerun the workflow/)
  assert.equal(publishedNames.at(-1), "@naos-ui/runtime")
})

test("publish passes --dry-run through", () => {
  const { calls } = publishFixture({ dryRun: true })
  const publishCalls = calls.filter(([command]) => command === "publish")
  assert.equal(publishCalls.length, publicPackages.length)
  assert.ok(publishCalls.every((args) => args.includes("--dry-run")))
})

test("publish refuses an npm without Trusted Publishing support (#337)", () => {
  const { error, calls } = publishFixture({ npmVersion: "10.9.3" })
  assert.match(error.message, /npm 11\.5\.1 or newer/)
  assert.ok(!calls.some(([command]) => command === "publish"))
})

test("isPublished treats only E404 as missing", () => {
  assert.equal(
    isPublished("a@1.0.0", () => ({ status: 0, stdout: '"1.0.0"', stderr: "" })),
    true,
  )
  assert.equal(
    isPublished("a@1.0.0", () => ({ status: 0, stdout: "", stderr: "" })),
    false,
  )
  assert.equal(
    isPublished("a@1.0.0", () => ({ status: 1, stdout: "", stderr: "npm error code E404" })),
    false,
  )
  assert.throws(
    () => isPublished("a@1.0.0", () => ({ status: 1, stdout: "", stderr: "npm error ETIMEDOUT" })),
    /npm view a@1\.0\.0 failed/,
  )
})

test("release toolchain check requires Node 24 and npm 11.5.1", () => {
  assert.deepEqual(validateReleaseToolchain({ nodeVersion: "26.15.1", npmVersion: "11.21.3" }), [])
  assert.equal(validateReleaseToolchain({ nodeVersion: "22.18.0", npmVersion: "10.9.3" }).length, 2)
  assert.equal(validateReleaseToolchain({ nodeVersion: "24.4.1", npmVersion: "11.4.2" }).length, 1)
})

function validateWithWorkflow(transform) {
  return validateReleaseSet({
    rootDir,
    readText: (path) => {
      const content = readFileSync(path, "utf8")
      return path.replaceAll("\\", "/").endsWith(".github/workflows/release.yml")
        ? transform(content)
        : content
    },
  })
}

test("release validation rejects plain npm publish in the workflow (#331)", () => {
  const errors = validateWithWorkflow((content) =>
    content.replace("node scripts/publish-release.mjs", "npm publish"),
  )
  assert.ok(errors.some((error) => error.includes("must not run npm publish directly")))
})

test("release validation rejects a Node pin without npm Trusted Publishing support (#337)", () => {
  const errors = validateWithWorkflow((content) =>
    content.replace("node-version: 26.15.1", "node-version: 22.18.0"),
  )
  assert.ok(errors.some((error) => error.includes("exact Node versions >= 24.5.0")))
})

test("release validation rejects workflow-wide id-token permission (#350)", () => {
  const errors = validateWithWorkflow((content) =>
    content.replace(
      "permissions:\n  contents: read\n",
      "permissions:\n  contents: read\n  id-token: write\n",
    ),
  )
  assert.ok(errors.some((error) => error.includes("publish job only")))
})

test("release validation keeps credentials in the publish job (#350)", () => {
  const moved = validateWithWorkflow((content) =>
    content
      .replace("      id-token: write\n", "")
      .replace("  js:\n", "  js:\n    permissions:\n      id-token: write\n"),
  )
  assert.ok(moved.some((error) => error.includes("publish job only")))

  const workflowEnv = validateWithWorkflow((content) =>
    content.replace("\njobs:", "\nenv:\n  NODE_AUTH_TOKEN: ${{ secrets.NPM_TOKEN }}\n\njobs:"),
  )
  assert.ok(workflowEnv.some((error) => error.includes("secrets (the npm token)")))

  const dryRunToken = validateWithWorkflow((content) =>
    content.replace(
      "        run: node scripts/publish-release.mjs release-tarballs --dry-run\n",
      "        run: node scripts/publish-release.mjs release-tarballs --dry-run\n        env:\n          NODE_AUTH_TOKEN: ${{ secrets.NPM_TOKEN }}\n",
    ),
  )
  assert.ok(dryRunToken.some((error) => error.includes("dry runs must publish from a job without")))
})

test("release validation requires Node 24 engines", () => {
  const errors = validateReleaseSet({
    rootDir,
    readText: (path) => {
      const content = readFileSync(path, "utf8")
      return path.replaceAll("\\", "/").endsWith("packages/router/package.json")
        ? content.replace('">=24.0.0"', '">=22.0.0"')
        : content
    },
  })
  assert.ok(errors.some((error) => error.includes("packages/router must require Node >=24.0.0")))
})
