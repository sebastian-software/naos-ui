// Text reports for benchmark results.

import { compareGeometricMean, compareSamples, geometricMean, summarize } from "./stats.mjs"

const REFERENCE_FRAMEWORK = "vanilla"

function formatMs(value) {
  if (!Number.isFinite(value)) return "-"
  if (value >= 100) return value.toFixed(0)
  if (value >= 10) return value.toFixed(1)
  return value.toFixed(2)
}

function formatPercent(value) {
  if (!Number.isFinite(value)) return "-"
  return `${value >= 0 ? "+" : ""}${(value * 100).toFixed(1)}%`
}

function formatBytes(value) {
  if (!Number.isFinite(value)) return "-"
  return `${(value / (1024 * 1024)).toFixed(2)}MB`
}

/** Renders rows as an aligned text table. `align[i]` is "l" or "r". */
export function renderTable(header, rows, align) {
  const all = [header, ...rows]
  const widths = header.map((_, column) =>
    Math.max(...all.map((row) => String(row[column] ?? "").length)),
  )
  const line = (row) =>
    row
      .map((cell, column) => {
        const text = String(cell ?? "")
        return align[column] === "r" ? text.padStart(widths[column]) : text.padEnd(widths[column])
      })
      .join("  ")
      .trimEnd()
  const separator = widths.map((width) => "-".repeat(width)).join("  ")
  return [line(header), separator, ...rows.map(line)].join("\n")
}

/** Same data as a GitHub-flavoured markdown table. */
export function renderMarkdownTable(header, rows, align) {
  const line = (row) => `| ${row.map((cell) => String(cell ?? "")).join(" | ")} |`
  const separator = `| ${align.map((value) => (value === "r" ? "---:" : ":---")).join(" | ")} |`
  return [line(header), separator, ...rows.map(line)].join("\n")
}

// A variant that failed keeps the samples it took before failing, but they
// measured something that did not verify (and a wrong render tends to be
// fast). Treat it as having no samples so it never gets stats, deltas,
// ratios or geometric means.
function metricValues(entry, metric) {
  if (!entry || entry.failed) return []
  return entry.samples?.map((sample) => sample[metric]).filter(Number.isFinite) ?? []
}

function medianLabel(entry, metric) {
  if (!entry) return "-"
  if (entry.failed || !entry.stats?.[metric]) return "FAILED"
  return formatMs(entry.stats[metric].median)
}

/**
 * Adds `stats[metric]` summaries to every result entry.
 * @param {Map<string, object>} results task key -> { task, variants: { [name]: entry } }
 */
export function computeStatistics(results, random) {
  for (const { variants } of results.values()) {
    for (const entry of Object.values(variants)) {
      entry.stats = {}
      for (const metric of ["total", "script", "frame", "heap"]) {
        const values = metricValues(entry, metric)
        if (values.length > 0) entry.stats[metric] = summarize(values, random)
      }
    }
  }
}

/** Per-variant table: one row per bench/op, one column group per framework. */
export function frameworkReport(results, variantName, { markdown = false } = {}) {
  const frameworks = []
  const rowsByKey = new Map()
  for (const { task, variants } of results.values()) {
    const entry = variants[variantName]
    if (!entry) continue
    if (!frameworks.includes(task.framework)) frameworks.push(task.framework)
    const key = `${task.bench}/${task.op}`
    if (!rowsByKey.has(key)) rowsByKey.set(key, { entries: {}, task })
    rowsByKey.get(key).entries[task.framework] = entry
  }
  frameworks.sort((a, b) =>
    a === REFERENCE_FRAMEWORK ? 1 : b === REFERENCE_FRAMEWORK ? -1 : a.localeCompare(b),
  )
  const hasReference = frameworks.includes(REFERENCE_FRAMEWORK)
  const others = frameworks.filter((name) => name !== REFERENCE_FRAMEWORK)
  const hasHeap = [...rowsByKey.values()].some(({ entries }) =>
    Object.values(entries).some((entry) => entry.stats?.heap),
  )

  const header = ["bench", "op", "cpu"]
  const align = ["l", "l", "r"]
  for (const framework of frameworks) {
    header.push(`${framework} total`, "±95%", `${framework} script`)
    align.push("r", "r", "r")
    if (hasHeap) {
      header.push(`${framework} heap`)
      align.push("r")
    }
  }
  if (hasReference) {
    for (const framework of others) {
      header.push(`${framework}/${REFERENCE_FRAMEWORK}`)
      align.push("r")
    }
  }

  const rows = []
  const ratios = Object.fromEntries(others.map((name) => [name, []]))
  for (const { entries, task } of rowsByKey.values()) {
    const row = [task.bench, task.op, `${task.throttle}x`]
    for (const framework of frameworks) {
      const entry = entries[framework]
      if (!entry) {
        row.push("-", "", "-")
      } else if (entry.failed) {
        row.push("FAILED", "", "")
      } else {
        const total = entry.stats.total
        row.push(
          formatMs(total.median),
          formatMs((total.ciHigh - total.ciLow) / 2),
          formatMs(entry.stats.script?.median),
        )
      }
      if (hasHeap) row.push(entry?.stats?.heap ? formatBytes(entry.stats.heap.median) : "-")
    }
    if (hasReference) {
      const reference = entries[REFERENCE_FRAMEWORK]?.stats?.total?.median
      for (const framework of others) {
        const value = entries[framework]?.stats?.total?.median
        if (Number.isFinite(reference) && Number.isFinite(value)) {
          ratios[framework].push(value / reference)
          row.push(`${(value / reference).toFixed(2)}x`)
        } else {
          row.push("-")
        }
      }
    }
    rows.push(row)
  }

  const render = markdown ? renderMarkdownTable : renderTable
  let text = render(header, rows, align)
  if (hasReference) {
    for (const framework of others) {
      if (ratios[framework].length > 0) {
        text += `\n\ngeometric mean ${framework}/${REFERENCE_FRAMEWORK} (total, ${ratios[framework].length} ops): ${geometricMean(ratios[framework]).toFixed(2)}x`
      }
    }
  }
  return text
}

/**
 * Compares every variant against the first one.
 * Returns { text, comparisons } where comparisons is JSON-serializable.
 */
export function compareReport(results, variantNames, metric, random, { markdown = false } = {}) {
  const [baselineName, ...candidateNames] = variantNames
  const header = ["framework", "bench", "op", `${baselineName} (ms)`]
  const align = ["l", "l", "l", "r"]
  for (const name of candidateNames) {
    header.push(`${name} (ms)`, "delta", "95% CI", "sig")
    align.push("r", "r", "r", "l")
  }

  const rows = []
  const comparisons = []
  /** candidate -> group -> [baselineSamples, candidateSamples][] */
  const pairs = Object.fromEntries(candidateNames.map((name) => [name, new Map()]))
  const marker = (significant) => (significant === 2 ? "**" : significant === 1 ? "*" : "")
  const interval = ([low, high]) => `${formatPercent(low)}..${formatPercent(high)}`

  for (const { task, variants } of results.values()) {
    const baseline = metricValues(variants[baselineName], metric)
    const row = [task.framework, task.bench, task.op, medianLabel(variants[baselineName], metric)]
    for (const name of candidateNames) {
      const candidate = metricValues(variants[name], metric)
      if (baseline.length === 0 || candidate.length === 0) {
        row.push(medianLabel(variants[name], metric), "", "", "")
        continue
      }
      const comparison = compareSamples(baseline, candidate, random)
      comparisons.push({
        baseline: baselineName,
        bench: task.bench,
        candidate: name,
        framework: task.framework,
        metric,
        op: task.op,
        ...comparison,
      })
      row.push(
        formatMs(variants[name].stats[metric].median),
        formatPercent(comparison.delta),
        interval(comparison.ci95),
        marker(comparison.significant),
      )
      for (const group of [task.framework, `${task.framework}/${task.bench}`]) {
        if (!pairs[name].has(group)) pairs[name].set(group, [])
        pairs[name].get(group).push([baseline, candidate])
      }
    }
    rows.push(row)
  }

  const render = markdown ? renderMarkdownTable : renderTable
  let text = render(header, rows, align)

  // Ops are counted per candidate: a failed operation drops out of one
  // candidate's geometric mean but not the others'.
  const summaryHeader = ["geometric mean"]
  const summaryAlign = ["l"]
  for (const name of candidateNames) {
    summaryHeader.push(`${name} vs ${baselineName}`, "95% CI", "sig", "ops")
    summaryAlign.push("r", "r", "l", "r")
  }
  const groups = [...new Set(candidateNames.flatMap((name) => [...pairs[name].keys()]))].sort()
  const summaryRows = []
  const summaries = []
  for (const group of groups) {
    const row = [group]
    for (const name of candidateNames) {
      const groupPairs = pairs[name].get(group)
      if (!groupPairs) {
        row.push("-", "", "", "0")
        continue
      }
      const comparison = compareGeometricMean(groupPairs, random)
      summaries.push({
        baseline: baselineName,
        candidate: name,
        group,
        metric,
        ops: groupPairs.length,
        ...comparison,
      })
      row.push(
        formatPercent(comparison.delta),
        interval(comparison.ci95),
        marker(comparison.significant),
        String(groupPairs.length),
      )
    }
    summaryRows.push(row)
  }
  if (summaryRows.length > 0) text += `\n\n${render(summaryHeader, summaryRows, summaryAlign)}`

  return { comparisons, summaries, text }
}

/** Full statistics per variant, framework and operation for one metric. */
export function detailReport(results, variantNames, metric, { markdown = false } = {}) {
  const header = ["variant", "framework", "bench", "op", "n", "median", "ci low", "ci high"]
  header.push("mean", "stddev", "min", "max")
  const align = ["l", "l", "l", "l", "r", "r", "r", "r", "r", "r", "r", "r"]
  const rows = []
  for (const { task, variants } of results.values()) {
    for (const name of variantNames) {
      if (variants[name]?.failed) {
        rows.push([name, task.framework, task.bench, task.op, "FAILED"])
        continue
      }
      const stats = variants[name]?.stats?.[metric]
      if (!stats) continue
      rows.push([
        name,
        task.framework,
        task.bench,
        task.op,
        stats.n,
        formatMs(stats.median),
        formatMs(stats.ciLow),
        formatMs(stats.ciHigh),
        formatMs(stats.mean),
        formatMs(stats.stddev),
        formatMs(stats.min),
        formatMs(stats.max),
      ])
    }
  }
  return (markdown ? renderMarkdownTable : renderTable)(header, rows, align)
}
