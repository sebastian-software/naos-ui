// Small statistics toolkit: robust summaries, seeded bootstrap intervals.

const MIN_SAMPLES_FOR_SIGNIFICANCE = 5
// With n samples per side, the most extreme outcome (all samples of one side
// below all of the other) has a two-sided probability of 2 / C(2n, n) between
// identical builds: 0.8% for n = 5, 0.2% for n = 6, 0.016% for n = 8. Fewer
// than 8 samples can therefore never support the 99.9% marker, whatever the
// bootstrap says (random splits of A/A samples showed 0.4% of them at n = 6).
const MIN_SAMPLES_FOR_STRONG_SIGNIFICANCE = 8

/** 0 = not flagged, 1 = 99% interval excludes zero, 2 = 99.9% interval excludes zero. */
function significance(sampleCount, ci99, ci999) {
  const excludesZero = ([low, high]) => low > 0 || high < 0
  // A bootstrap over a handful of samples is not a test; do not flag anything.
  if (sampleCount < MIN_SAMPLES_FOR_SIGNIFICANCE || !excludesZero(ci99)) return 0
  return sampleCount >= MIN_SAMPLES_FOR_STRONG_SIGNIFICANCE && excludesZero(ci999) ? 2 : 1
}

/** mulberry32 PRNG: deterministic sample order and bootstrap resampling. */
export function createRandom(seed) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function shuffle(values, random) {
  const result = values.slice()
  for (let index = result.length - 1; index > 0; index -= 1) {
    const other = Math.floor(random() * (index + 1))
    ;[result[index], result[other]] = [result[other], result[index]]
  }
  return result
}

export function quantileSorted(sorted, q) {
  if (sorted.length === 0) return Number.NaN
  const position = (sorted.length - 1) * q
  const lower = Math.floor(position)
  const upper = Math.ceil(position)
  return sorted[lower] + (sorted[upper] - sorted[lower]) * (position - lower)
}

export function median(values) {
  return quantileSorted(
    values.slice().sort((a, b) => a - b),
    0.5,
  )
}

export function mean(values) {
  return values.reduce((sum, value) => sum + value, 0) / values.length
}

export function standardDeviation(values) {
  if (values.length < 2) return 0
  const average = mean(values)
  return Math.sqrt(
    values.reduce((sum, value) => sum + (value - average) ** 2, 0) / (values.length - 1),
  )
}

export function geometricMean(values) {
  return Math.exp(values.reduce((sum, value) => sum + Math.log(value), 0) / values.length)
}

function resample(values, random) {
  const result = Array.from({ length: values.length })
  for (let index = 0; index < values.length; index += 1) {
    result[index] = values[Math.floor(random() * values.length)]
  }
  return result
}

/** Percentile bootstrap interval of `statistic` over `values`. */
export function bootstrapInterval(
  values,
  random,
  { confidence = 0.95, iterations = 2000, statistic = median } = {},
) {
  if (values.length < 2) return [values[0] ?? Number.NaN, values[0] ?? Number.NaN]
  const estimates = Array.from({ length: iterations })
  for (let index = 0; index < iterations; index += 1) {
    estimates[index] = statistic(resample(values, random))
  }
  estimates.sort((a, b) => a - b)
  const tail = (1 - confidence) / 2
  return [quantileSorted(estimates, tail), quantileSorted(estimates, 1 - tail)]
}

export function summarize(values, random) {
  const sorted = values.slice().sort((a, b) => a - b)
  const [ciLow, ciHigh] = bootstrapInterval(values, random)
  return {
    ciHigh,
    ciLow,
    max: sorted[sorted.length - 1],
    mean: mean(values),
    median: quantileSorted(sorted, 0.5),
    min: sorted[0],
    n: values.length,
    stddev: standardDeviation(values),
  }
}

/**
 * Compares `candidate` against `baseline` (both arrays of samples).
 * Returns the relative delta of the medians plus bootstrap intervals of that
 * delta. `significant` is 0, 1 (99% interval excludes zero) or 2 (99.9%
 * interval excludes zero, at least 8 samples per side). The 95% interval is
 * reported but deliberately not used as a marker: with ~50 operations per run
 * it flags several identical builds by chance (5 of 52 in an A/A run).
 */
export function compareSamples(baseline, candidate, random, { iterations = 10000 } = {}) {
  const delta = median(candidate) / median(baseline) - 1
  const estimates = Array.from({ length: iterations })
  for (let index = 0; index < iterations; index += 1) {
    estimates[index] = median(resample(candidate, random)) / median(resample(baseline, random)) - 1
  }
  estimates.sort((a, b) => a - b)
  const ci95 = [quantileSorted(estimates, 0.025), quantileSorted(estimates, 0.975)]
  const ci99 = [quantileSorted(estimates, 0.005), quantileSorted(estimates, 0.995)]
  const ci999 = [quantileSorted(estimates, 0.0005), quantileSorted(estimates, 0.9995)]
  return {
    ci95,
    ci99,
    delta,
    significant: significance(Math.min(baseline.length, candidate.length), ci99, ci999),
  }
}

/**
 * Geometric mean of per-operation median ratios (candidate / baseline) with a
 * bootstrap interval; each operation is resampled independently.
 * `pairs` is a list of `[baselineSamples, candidateSamples]`.
 */
export function compareGeometricMean(pairs, random, { iterations = 4000 } = {}) {
  const ratio = (select) =>
    geometricMean(pairs.map(([baseline, candidate]) => select(candidate) / select(baseline)))
  const delta = ratio(median) - 1
  const estimates = Array.from({ length: iterations })
  for (let index = 0; index < iterations; index += 1) {
    estimates[index] = ratio((values) => median(resample(values, random))) - 1
  }
  estimates.sort((a, b) => a - b)
  const ci95 = [quantileSorted(estimates, 0.025), quantileSorted(estimates, 0.975)]
  const ci99 = [quantileSorted(estimates, 0.005), quantileSorted(estimates, 0.995)]
  const ci999 = [quantileSorted(estimates, 0.0005), quantileSorted(estimates, 0.9995)]
  const fewest = Math.min(
    ...pairs.map(([baseline, candidate]) => Math.min(baseline.length, candidate.length)),
  )
  return { ci95, ci99, delta, significant: significance(fewest, ci99, ci999) }
}
