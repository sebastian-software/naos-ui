import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { listOption, parseArgs } from "./args.mjs"

describe("benchmark runner parseArgs", () => {
  const spec = {
    booleans: ["quick", "interleave", "help"],
    repeatable: ["variant", "bench"],
    values: ["samples", "out"],
  }

  it("parses declared boolean, value, repeatable, and positional arguments", () => {
    const parsed = parseArgs(
      [
        "--interleave",
        "--samples",
        "15",
        "--out=results.json",
        "--variant",
        "base=dist/base",
        "--variant=exp=dist/exp",
        "--bench",
        "table,virtual-list",
        "extra.json",
      ],
      spec,
    )

    assert.deepEqual(parsed.options, {
      bench: ["table,virtual-list"],
      interleave: true,
      out: "results.json",
      samples: "15",
      variant: ["base=dist/base", "exp=dist/exp"],
    })
    assert.deepEqual(parsed.positionals, ["extra.json"])
    assert.deepEqual(listOption(parsed.options.bench), ["table", "virtual-list"])
  })

  it("rejects unknown flags instead of silently ignoring them (#389)", () => {
    assert.throws(
      () => parseArgs(["--interleave", "--dist", "benchmarks/dist/integrated-ref"], spec),
      /Unknown option: --dist/,
    )
    assert.throws(
      () => parseArgs(["--dist=benchmarks/dist/integrated-ref"], spec),
      /Unknown option: --dist/,
    )
    assert.throws(() => parseArgs(["--bogus"], spec), /Unknown option: --bogus/)
  })

  it("rejects values passed to boolean flags and missing values for value flags", () => {
    assert.throws(() => parseArgs(["--quick=true"], spec), /Option --quick does not take a value/)
    assert.throws(() => parseArgs(["--samples"], spec), /Missing value for --samples/)
    assert.throws(() => parseArgs(["--samples", "--quick"], spec), /Missing value for --samples/)
  })
})
