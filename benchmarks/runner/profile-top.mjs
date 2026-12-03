#!/usr/bin/env node
// Prints the hottest functions of a V8 .cpuprofile as text.
//
//   node runner/profile-top.mjs <file.cpuprofile> [--top 25] [--filter text]
//
// "self" is time spent in the function itself, "total" includes callees (each
// function is counted once per sample, so recursion is not double counted).
// Percentages are relative to non-idle time.

import { readFile } from "node:fs/promises"
import { basename } from "node:path"

import { parseArgs } from "./args.mjs"
import { renderTable } from "./report.mjs"

const { options, positionals } = parseArgs(process.argv.slice(2), { booleans: ["help"] })
if (options.help || positionals.length === 0) {
  console.log("Usage: node runner/profile-top.mjs <file.cpuprofile> [--top 25] [--filter text]")
  process.exit(positionals.length === 0 && !options.help ? 1 : 0)
}
const top = Number.parseInt(options.top ?? "25", 10)
const filter = options.filter ? String(options.filter).toLowerCase() : null

function describe(callFrame) {
  const name = callFrame.functionName || "(anonymous)"
  if (!callFrame.url) return name
  const file = basename(callFrame.url.split("?")[0])
  return `${name}  ${file}:${callFrame.lineNumber + 1}`
}

for (const file of positionals) {
  const profile = JSON.parse(await readFile(file, "utf8"))
  const nodes = new Map(profile.nodes.map((node) => [node.id, node]))
  const parents = new Map()
  for (const node of profile.nodes) {
    for (const child of node.children ?? []) parents.set(child, node.id)
  }

  const self = new Map()
  const total = new Map()
  let allTime = 0
  let idleTime = 0

  const { samples, timeDeltas } = profile
  for (let index = 0; index < samples.length; index += 1) {
    // timeDeltas[i] is the time between sample i-1 and sample i.
    const delta = timeDeltas[index + 1] ?? timeDeltas[index] ?? 0
    const leaf = nodes.get(samples[index])
    if (!leaf) continue
    allTime += delta
    const leafName = leaf.callFrame.functionName
    if (leafName === "(idle)") {
      idleTime += delta
      continue
    }
    const leafKey = describe(leaf.callFrame)
    self.set(leafKey, (self.get(leafKey) ?? 0) + delta)

    const seen = new Set()
    for (let id = leaf.id; id !== undefined; id = parents.get(id)) {
      const key = describe(nodes.get(id).callFrame)
      if (seen.has(key)) continue
      seen.add(key)
      total.set(key, (total.get(key) ?? 0) + delta)
    }
  }

  const busy = allTime - idleTime
  const ms = (microseconds) => (microseconds / 1000).toFixed(2)
  const percent = (microseconds) => `${((microseconds / busy) * 100).toFixed(1)}%`
  const rows = (map) =>
    [...map.entries()]
      .filter(([key]) => key !== "(root)" && (!filter || key.toLowerCase().includes(filter)))
      .sort((a, b) => b[1] - a[1])
      .slice(0, top)
      .map(([key, value]) => [ms(value), percent(value), key])

  console.log(`${file}`)
  console.log(
    `  ${samples.length} samples, ${ms(allTime)} ms recorded, ${ms(busy)} ms non-idle` +
      ` (sampling interval ~${Math.round(allTime / Math.max(1, samples.length))} µs)\n`,
  )
  console.log(`Top ${top} by self time`)
  console.log(renderTable(["self ms", "%", "function"], rows(self), ["r", "r", "l"]))
  console.log(`\nTop ${top} by total time`)
  console.log(renderTable(["total ms", "%", "function"], rows(total), ["r", "r", "l"]))
  console.log("")
}
