/**
 * Benchmark snapshot used by the "How Naos works" pages.
 *
 * `benchmarks/results/` is git-ignored, so the numbers the explainer pages show
 * are copied here from one interleaved run. Ratios compare like with like
 * because every framework ran in the same interleaved session.
 *
 * Source runs (perf round 1, December 2026, PR #243):
 *   pnpm bench --framework naos --samples 15 \
 *     --variant base=benchmarks/dist/baseline --variant exp=benchmarks/dist/integrated
 *   pnpm bench --interleave --samples 15 --variant current=benchmarks/dist/integrated-ref
 *
 * The machine was under heavy load during these runs. Re-measure on a quiet
 * machine before quoting absolute milliseconds.
 */

export interface FrameworkGeomean {
  name: string
  /** Geomean of total time relative to vanilla JS, per suite. */
  table: number | null
  todomvc: number | null
  all: number | null
  highlight?: boolean
}

export const frameworkGeomeans: FrameworkGeomean[] = [
  { name: "Vanilla JS", table: 1, todomvc: 1, all: 1 },
  { name: "Naos (now)", table: 1.07, todomvc: 1.42, all: 1.23, highlight: true },
  { name: "Naos (before)", table: 1.69, todomvc: 4.54, all: 2.77 },
  { name: "blockdom", table: 1.06, todomvc: null, all: null },
  { name: "ivi", table: 1.09, todomvc: null, all: null },
  { name: "Solid", table: 1.09, todomvc: 1.61, all: 1.32 },
  { name: "Vue Vapor", table: 1.07, todomvc: 1.64, all: 1.32 },
  { name: "Svelte", table: 1.14, todomvc: 1.52, all: 1.32 },
  { name: "Lit", table: 1.15, todomvc: 1.43, all: 1.28 },
  { name: "Preact", table: 1.37, todomvc: 1.4, all: 1.38 },
  { name: "Vue", table: 1.22, todomvc: 1.81, all: 1.49 },
  { name: "React", table: 1.69, todomvc: 1.66, all: 1.68 },
]

export interface BeforeAfter {
  op: string
  label: string
  /** Median total time in milliseconds. */
  before: number
  after: number
}

/** Naos before and after perf round 1, 15 interleaved samples each. */
export const roundOneOps: BeforeAfter[] = [
  {
    op: "table-components/create10k",
    label: "Create 10,000 rows of components",
    before: 3151,
    after: 399,
  },
  {
    op: "components/mount10k",
    label: "Mount 10,000 components",
    before: 1265,
    after: 315,
  },
  { op: "table/swap", label: "Swap two table rows", before: 24.9, after: 4.26 },
  { op: "table/remove", label: "Remove one table row", before: 25.5, after: 6.64 },
  {
    op: "todomvc/complete100-stepped",
    label: "Complete 100 todos, one by one",
    before: 16.5,
    after: 3.94,
  },
  {
    op: "components/update-props",
    label: "Update props of 1,000 components",
    before: 26.1,
    after: 15.5,
  },
]

export interface TimeSplit {
  name: string
  /** Median total time in milliseconds. */
  total: number
  /** Median script time in milliseconds; the rest is layout, style and paint. */
  script: number
}

/** `table/create1k` from the interleaved framework run. */
export const createThousandRows: TimeSplit[] = [
  { name: "Vanilla JS", total: 26.0, script: 2.19 },
  { name: "Naos", total: 26.6, script: 2.49 },
  { name: "blockdom", total: 26.9, script: 2.76 },
  { name: "Solid", total: 26.8, script: 3.34 },
  { name: "Svelte", total: 28.1, script: 4.53 },
  { name: "Vue", total: 29.8, script: 5.84 },
  { name: "React", total: 30.9, script: 7.28 },
  { name: "Preact", total: 36.2, script: 12.3 },
]

export const roundOneSummary = {
  ops: 34,
  samples: 15,
  totalGeomeanChange: -0.546,
  scriptGeomeanChange: -0.792,
}
