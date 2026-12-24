#!/usr/bin/env node
// Benchmark runner: measures built variants in headless Chromium.
//
//   node runner/run.mjs [--variant name=/abs/dir ...] [--bench a,b] [--framework a,b]
//                       [--ops a,b] [--samples 15] [--quick] [--throttle] [--memory]
//                       [--metric total|script] [--out results.json] [--seed 1] [--markdown]
//                       [--interleave] [--profile [--profile-dir dir]] [--list] [--headed]
//
// See ../README.md for the methodology.

import { existsSync, readdirSync } from "node:fs"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { cpus, homedir, loadavg } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

import { chromium } from "@playwright/test"

import { listOption, parseArgs } from "./args.mjs"
import { expectedData } from "./expected.mjs"
import { HARNESS_SOURCE_URL, installHarness } from "./page/harness.js"
import { compareReport, computeStatistics, detailReport, frameworkReport } from "./report.mjs"
import { acquireBenchmarkSlot, slotCount } from "./semaphore.mjs"
import { serveDirectory } from "./server.mjs"
import { createRandom, median, shuffle } from "./stats.mjs"

const benchmarksDir = resolve(dirname(fileURLToPath(import.meta.url)), "..")

const DEFAULT_SAMPLES = 15
const QUICK_SAMPLES = 6
const PROFILE_SAMPLING_INTERVAL_US = 50
const SAMPLE_TIMEOUT_MS = 120_000
const INFRASTRUCTURE_RETRIES = 2
const DEFAULT_THROTTLE = false

const { options } = parseArgs(process.argv.slice(2), {
  booleans: [
    "quick",
    "throttle",
    "no-throttle",
    "memory",
    "profile",
    "list",
    "headed",
    "help",
    "markdown",
    "details",
    "interleave",
  ],
  repeatable: ["variant", "bench", "framework", "ops"],
  values: ["samples", "metric", "out", "seed", "profile-dir"],
})

if (options.help) {
  console.log(
    [
      "Usage: pnpm bench [options]",
      "  --variant name=/abs/dir   built variant directory (repeatable; default current=dist/current)",
      "  --bench a,b               only these benchmarks (table, table-components, todomvc, components, bindings, virtual-list, form, chat, news, dbmon)",
      "  --framework a,b           only these frameworks (naos, vanilla, ...)",
      "  --ops a,b                 only these operations (op or bench/op)",
      `  --samples N               samples per operation and variant (default ${DEFAULT_SAMPLES})`,
      `  --quick                   ${QUICK_SAMPLES} samples`,
      "  --throttle                apply js-framework-benchmark's CPU slowdown per operation (see --list)",
      "  --no-throttle             no CPU slowdown (default)",
      "  --memory                  also record the JS heap after each operation",
      "  --metric total|script     metric used for the comparison table (default total; both are printed)",
      "  --out file.json           write full results as JSON",
      "  --seed N                  seed for sample order and bootstrap (default 1)",
      "  --interleave              also interleave the frameworks of an operation (framework comparisons)",
      "  --markdown                print tables as markdown",
      "  --details                 also print n, mean, stddev, min, max and the CI bounds per operation",
      "  --profile                 write one .cpuprofile per operation for the first variant",
      "  --profile-dir dir         where profiles go (default benchmarks/profiles)",
      "  --list                    list benchmarks and operations",
      "  --headed                  show the browser (debugging only; do not use for measurements)",
    ].join("\n"),
  )
  process.exit(0)
}

// Benchmark metadata comes from the same function that is injected into pages.
const metadata = {}
installHarness(metadata)
const benches = metadata.__naosBench.benches

if (options.list) {
  for (const [bench, definition] of Object.entries(benches)) {
    console.log(bench)
    for (const [op, { label, reps = 1, throttle }] of Object.entries(definition.ops)) {
      console.log(
        `  ${op.padEnd(22)} reps ${String(reps).padStart(2)}  --throttle ${throttle}x  ${label}`,
      )
    }
  }
  process.exit(0)
}

const log = (message) => console.log(message)

// ------------------------------------------------------------------ inputs

const variantArguments = options.variant ?? [`current=${join(benchmarksDir, "dist", "current")}`]
const variants = []
for (const argument of variantArguments) {
  const separator = argument.indexOf("=")
  if (separator <= 0) throw new Error(`--variant expects name=/abs/dir, got "${argument}"`)
  const name = argument.slice(0, separator)
  const directory = resolve(argument.slice(separator + 1))
  const manifestPath = join(directory, "bench-manifest.json")
  if (!existsSync(manifestPath)) {
    throw new Error(
      `Variant "${name}": ${manifestPath} not found. Build it with \`pnpm bench:build\`.`,
    )
  }
  if (variants.some((variant) => variant.name === name))
    throw new Error(`Duplicate variant name "${name}"`)
  variants.push({ directory, manifest: JSON.parse(await readFile(manifestPath, "utf8")), name })
}

const benchFilter = listOption(options.bench)
const frameworkFilter = listOption(options.framework)
const opFilter = listOption(options.ops)
const profile = Boolean(options.profile)
const interleave = Boolean(options.interleave)
const throttlingEnabled =
  !profile && (options.throttle ? true : options["no-throttle"] ? false : DEFAULT_THROTTLE)
const samples = Number.parseInt(
  options.samples ?? (profile ? 1 : options.quick ? QUICK_SAMPLES : DEFAULT_SAMPLES),
  10,
)
const seed = Number.parseInt(options.seed ?? "1", 10)
const metric = options.metric ?? "total"
if (!["total", "script"].includes(metric)) throw new Error(`--metric must be total or script`)
if (!Number.isInteger(samples) || samples < 1)
  throw new Error("--samples must be a positive integer")

const measuredVariants = profile ? variants.slice(0, 1) : variants

/** Tasks: every (framework, bench, op) that every measured variant contains. */
const tasks = []
const appKey = (app) => `${app.framework}/${app.bench}`
const firstApps = measuredVariants[0].manifest.apps
for (const app of firstApps) {
  if (frameworkFilter && !frameworkFilter.includes(app.framework)) continue
  if (benchFilter && !benchFilter.includes(app.bench)) continue
  const definition = benches[app.bench]
  if (!definition) {
    log(`warning: no driver for benchmark "${app.bench}" (${app.framework}); skipped`)
    continue
  }
  const missing = measuredVariants.filter(
    (variant) => !variant.manifest.apps.some((other) => appKey(other) === appKey(app)),
  )
  if (missing.length > 0) {
    log(
      `warning: ${appKey(app)} is missing in ${missing.map((variant) => variant.name).join(", ")}; skipped`,
    )
    continue
  }
  for (const [op, { label, throttle }] of Object.entries(definition.ops)) {
    if (opFilter && !opFilter.includes(op) && !opFilter.includes(`${app.bench}/${op}`)) continue
    tasks.push({
      bench: app.bench,
      framework: app.framework,
      label,
      op,
      throttle: throttlingEnabled ? throttle : 1,
    })
  }
}
// Group by bench/op so that frameworks of one operation are measured back to back.
const benchOrder = Object.keys(benches)
tasks.sort(
  (a, b) =>
    benchOrder.indexOf(a.bench) - benchOrder.indexOf(b.bench) ||
    Object.keys(benches[a.bench].ops).indexOf(a.op) -
      Object.keys(benches[b.bench].ops).indexOf(b.op) ||
    a.framework.localeCompare(b.framework),
)
if (tasks.length === 0) {
  console.error("No benchmark operations matched the filters.")
  process.exit(1)
}

for (const app of firstApps) {
  const hashes = new Set(
    measuredVariants.map(
      (variant) => variant.manifest.apps.find((other) => appKey(other) === appKey(app))?.hash,
    ),
  )
  if (
    measuredVariants.length > 1 &&
    hashes.size === 1 &&
    tasks.some((task) => appKey(task) === appKey(app))
  ) {
    log(`note: ${appKey(app)} is byte-identical in all variants (expect no difference).`)
  }
}

// --------------------------------------------------------------- sampling

/** Expected content (from the modules in shared/) that the driver verifies against. */
const expected = await expectedData()

// The sourceURL names the driver's frames in CPU profiles (see profile-top.mjs).
const harnessSource = `(${installHarness.toString()})(window)\n//# sourceURL=${HARNESS_SOURCE_URL}`

class BenchmarkFailure extends Error {}

function isBehaviourFailure(message) {
  return (
    message.includes("verification failed") ||
    message.includes("benchmark setup check failed") ||
    message.includes("benchmark DOM contract")
  )
}

async function withTimeout(promise, milliseconds, description) {
  let timer
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`${description} timed out after ${milliseconds}ms`)),
      milliseconds,
    )
  })
  try {
    return await Promise.race([promise, timeout])
  } finally {
    clearTimeout(timer)
  }
}

/** One sample = fresh browser context + page, warmup, one measured interaction. */
async function takeSample(browser, variant, task, profilePath) {
  const context = await browser.newContext({ viewport: { height: 900, width: 1280 } })
  try {
    await context.addInitScript({ content: harnessSource })
    const page = await context.newPage()
    const pageErrors = []
    page.on("pageerror", (error) => pageErrors.push(String(error)))
    const cdp = await context.newCDPSession(page)

    const app = variant.manifest.apps.find((candidate) => appKey(candidate) === appKey(task))
    await page.goto(`${variant.origin}/${app.path}`, { waitUntil: "load" })
    await page.waitForFunction((bench) => window.__naosBench.ready(bench), task.bench, {
      timeout: 15_000,
    })

    await page.evaluate(
      ([bench, op, data]) => window.__naosBench.setup(bench, op, data),
      [task.bench, task.op, expected[task.bench] ?? null],
    )
    if (pageErrors.length > 0) throw new BenchmarkFailure(`page error: ${pageErrors[0]}`)
    await cdp.send("HeapProfiler.collectGarbage")
    if (task.throttle > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: task.throttle })
    if (profilePath) {
      await cdp.send("Profiler.enable")
      await cdp.send("Profiler.setSamplingInterval", { interval: PROFILE_SAMPLING_INTERVAL_US })
      await cdp.send("Profiler.start")
    }

    const sample = await page.evaluate(() => window.__naosBench.measure())

    if (profilePath) {
      const { profile: cpuProfile } = await cdp.send("Profiler.stop")
      await mkdir(dirname(profilePath), { recursive: true })
      await writeFile(profilePath, JSON.stringify(cpuProfile))
    }
    if (task.throttle > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 })
    if (options.memory) {
      await cdp.send("HeapProfiler.collectGarbage")
      const { usedSize } = await cdp.send("Runtime.getHeapUsage")
      sample.heap = usedSize
    }
    if (pageErrors.length > 0) throw new BenchmarkFailure(`page error: ${pageErrors[0]}`)
    return sample
  } finally {
    await context.close().catch(() => {})
  }
}

async function takeSampleWithRetry(browser, variant, task, profilePath) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await withTimeout(
        takeSample(browser, variant, task, profilePath),
        SAMPLE_TIMEOUT_MS,
        `${variant.name} ${appKey(task)}/${task.op}`,
      )
    } catch (error) {
      const message = String(error?.message ?? error)
      if (error instanceof BenchmarkFailure || isBehaviourFailure(message)) {
        throw new BenchmarkFailure(message.split("\n")[0])
      }
      if (attempt >= INFRASTRUCTURE_RETRIES) throw new BenchmarkFailure(message.split("\n")[0])
      log(`  retrying after infrastructure error: ${message.split("\n")[0]}`)
    }
  }
}

// --------------------------------------------------------------------- run

const startedAt = Date.now()
const release = await acquireBenchmarkSlot({ log })
const random = createRandom(seed)
const results = new Map()
let failures = 0
/** "variant framework/bench/op" entries whose result needed more than one frame. */
const deferred = new Set()
let browser
const servers = []

try {
  for (const variant of measuredVariants) {
    const server = await serveDirectory(variant.directory)
    servers.push(server)
    variant.origin = server.origin
  }
  function findChromiumExecutable() {
    if (process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE)
      return process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
    const defaultPath = chromium.executablePath()
    if (existsSync(defaultPath)) return undefined
    const cacheDir = join(homedir(), "Library/Caches/ms-playwright")
    if (!existsSync(cacheDir)) return undefined
    const shells = readdirSync(cacheDir)
      .filter((name) => name.startsWith("chromium_headless_shell-"))
      .sort()
      .reverse()
    for (const dir of shells) {
      for (const arch of ["chrome-headless-shell-mac-arm64", "chrome-headless-shell-mac-x64"]) {
        const candidate = join(cacheDir, dir, arch, "chrome-headless-shell")
        if (existsSync(candidate)) return candidate
      }
    }
    return undefined
  }
  const executablePath = findChromiumExecutable()
  browser = await chromium.launch({
    ...(executablePath ? { executablePath } : {}),
    args: [
      // Keep timers and rendering at full speed even though no window is visible.
      "--disable-background-timer-throttling",
      "--disable-backgrounding-occluded-windows",
      "--disable-renderer-backgrounding",
      "--disable-features=Translate,BackForwardCache",
      "--disable-extensions",
    ],
    headless: !options.headed,
  })

  log(
    `Naos benchmarks: ${tasks.length} operations x ${measuredVariants.length} variant(s) x ${samples} sample(s)` +
      `, Chromium ${browser.version()}, cpu throttling ${throttlingEnabled ? "on" : "off"}` +
      (interleave ? ", frameworks interleaved" : "") +
      `, load ${loadavg()[0].toFixed(1)} on ${cpus().length} cores, ${slotCount()} machine-wide slot(s)`,
  )
  for (const variant of measuredVariants) {
    const { git, builtAt, minify } = variant.manifest
    log(
      `  ${variant.name}: ${variant.directory} (built ${builtAt}, ${git?.sha?.slice(0, 9) ?? "?"}${git?.dirty ? "+dirty" : ""}, ${minify ? "minified" : "unminified"})`,
    )
  }
  log("")

  // What is sampled once per round, in an order that changes every round:
  // by default the variants of one operation of one framework. With
  // --interleave the frameworks of that operation join the rotation too.
  const groups = new Map()
  for (const task of tasks) {
    const groupKey = interleave ? `${task.bench}/${task.op}` : `${appKey(task)}/${task.op}`
    if (!groups.has(groupKey)) groups.set(groupKey, [])
    groups.get(groupKey).push(task)
  }

  for (const group of groups.values()) {
    const units = []
    for (const task of group) {
      const key = `${appKey(task)}/${task.op}`
      const entry = {
        task,
        variants: Object.fromEntries(
          measuredVariants.map((variant) => [variant.name, { samples: [] }]),
        ),
      }
      results.set(key, entry)
      for (const variant of measuredVariants) units.push({ entry, key, task, variant })
    }

    let order = units
    for (let round = 0; round < samples; round += 1) {
      // Interleave so drift hits everything that is compared equally: a random
      // order in even rounds and its mirror image in odd rounds, which also
      // balances any effect of the position within a round.
      order = round % 2 === 0 ? shuffle(units, random) : order.toReversed()
      for (const [position, { entry, key, task, variant }] of order.entries()) {
        const target = entry.variants[variant.name]
        if (target.failed) continue
        const profilePath = profile
          ? join(
              resolve(options["profile-dir"] ?? join(benchmarksDir, "profiles")),
              variant.name,
              `${task.framework}-${task.bench}-${task.op}${samples > 1 ? `-${round + 1}` : ""}.cpuprofile`,
            )
          : null
        try {
          const sample = await takeSampleWithRetry(browser, variant, task, profilePath)
          target.samples.push({ ...sample, position, round })
          if (profilePath) target.profile = profilePath
        } catch (error) {
          target.failed = error.message
          failures += 1
          log(`  FAILED ${variant.name} ${key}: ${error.message}`)
        }
      }
    }

    for (const task of group) {
      const key = `${appKey(task)}/${task.op}`
      const entry = results.get(key)
      const summary = measuredVariants
        .map((variant) => {
          const target = entry.variants[variant.name]
          if (target.failed) return `${variant.name}: FAILED`
          const middle = (metricName) => median(target.samples.map((sample) => sample[metricName]))
          // More than one frame: the app rendered from a later task or frame.
          const frames = Math.max(...target.samples.map((sample) => sample.frames))
          if (frames > 1) deferred.add(`${variant.name} ${key}`)
          return `${variant.name}: ${middle("total").toFixed(2)}ms (script ${middle("script").toFixed(2)}ms${frames > 1 ? `, ${frames} frames` : ""})`
        })
        .join("   ")
      log(`${key.padEnd(44)} ${String(task.throttle).padStart(2)}x  ${summary}`)
    }
  }
} finally {
  await browser?.close().catch(() => {})
  await Promise.all(servers.map((server) => server.close()))
  release()
}

// ------------------------------------------------------------------ report

computeStatistics(results, createRandom(seed + 1))
const markdown = Boolean(options.markdown)
const durationSeconds = Math.round((Date.now() - startedAt) / 1000)

log("")
if (profile) {
  log("CPU profiles:")
  for (const { variants: entries } of results.values()) {
    for (const entry of Object.values(entries)) if (entry.profile) log(`  ${entry.profile}`)
  }
  log(`\nInspect with: node ${join(benchmarksDir, "runner/profile-top.mjs")} <file.cpuprofile>`)
}

for (const variant of measuredVariants) {
  log(
    `== ${variant.name}: median ms per operation (total = input -> frame produced; script = sync + microtasks) ==`,
  )
  log(frameworkReport(results, variant.name, { markdown }))
  log("")
}

if (options.details) {
  for (const detailMetric of ["total", "script"]) {
    log(`== details "${detailMetric}" (ms; ci = 95% bootstrap interval of the median) ==`)
    log(
      detailReport(
        results,
        measuredVariants.map((variant) => variant.name),
        detailMetric,
        { markdown },
      ),
    )
    log("")
  }
}

const comparisons = {}
if (measuredVariants.length > 1) {
  const names = measuredVariants.map((variant) => variant.name)
  for (const comparedMetric of metric === "total" ? ["total", "script"] : ["script", "total"]) {
    const report = compareReport(results, names, comparedMetric, createRandom(seed + 2), {
      markdown,
    })
    comparisons[comparedMetric] = { comparisons: report.comparisons, summaries: report.summaries }
    log(
      `== compare "${comparedMetric}" (median ms) against ${names[0]}; negative delta = faster ==`,
    )
    log(report.text)
    log(
      "sig: * = 99% bootstrap interval of the delta excludes 0, ** = 99.9% interval excludes 0" +
        (samples < 8 ? " (** needs at least 8 samples)" : ""),
    )
    // One comparison in a hundred gets a * between identical builds; say so
    // next to the table, where a lone * would otherwise be taken at face value.
    const chance = report.comparisons.length / 100
    if (chance >= 0.1) {
      log(
        `     ${report.comparisons.length} comparisons: expect about ${chance.toFixed(1)} of them to get a * by chance; ` +
          "trust **, repeated effects and the geometric means",
      )
    }
    log("")
  }
}

if (deferred.size > 0) {
  log(
    `note: ${deferred.size} result(s) were not complete when the frame of the interaction rendered ` +
      "(the app defers work to a later task or frame). Their total runs up to the frame that " +
      "started with the expected state, including the wait for it; their script is not meaningful:",
  )
  for (const entry of deferred) log(`  ${entry}`)
  log("")
}

log(
  `Finished in ${durationSeconds}s${failures > 0 ? ` with ${failures} FAILED operation(s)` : ""}.`,
)

if (options.out) {
  const outPath = resolve(options.out)
  await mkdir(dirname(outPath), { recursive: true })
  await writeFile(
    outPath,
    `${JSON.stringify(
      {
        comparisons,
        meta: {
          chromium: browser?.version(),
          cpuThrottling: throttlingEnabled,
          cores: cpus().length,
          cpu: cpus()[0]?.model,
          date: new Date().toISOString(),
          durationSeconds,
          interleavedFrameworks: interleave,
          loadAverage: loadavg(),
          samples,
          seed,
          variants: measuredVariants.map(({ directory, manifest, name }) => ({
            directory,
            manifest,
            name,
          })),
        },
        results: [...results.values()].map(({ task, variants: entries }) => ({
          ...task,
          variants: entries,
        })),
      },
      null,
      2,
    )}\n`,
  )
  log(`Results written to ${outPath}`)
}

process.exit(failures > 0 ? 1 : 0)
