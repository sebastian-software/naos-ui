import path from "node:path"

import { describe, expect, it } from "vitest"

import { relativizeSourceMap } from "./source-map.js"

function map(sources: string[]) {
  return {
    file: "/abs/out/x.js",
    mappings: "AAAA",
    names: [],
    sources,
    sourcesContent: sources.map(() => ""),
    version: 3,
  }
}

describe("relativizeSourceMap", () => {
  it("makes POSIX sources relative to the output directory", () => {
    expect(
      relativizeSourceMap(
        map(["/work/app/src/x.wc.tsx", "virtual:helper"]),
        "/work/app/dist/nested/x.js",
        path.posix,
      ),
    ).toMatchObject({ file: "x.js", sources: ["../../src/x.wc.tsx", "virtual:helper"] })
  })

  it("uses forward slashes for Windows paths on the same drive", () => {
    expect(
      relativizeSourceMap(
        map(["C:\\Users\\worker\\app\\src\\x.wc.tsx"]),
        "C:\\Users\\worker\\app\\dist\\x.js",
        path.win32,
      ).sources,
    ).toEqual(["../src/x.wc.tsx"])
  })

  it("keeps only the file name for a source on another Windows drive", () => {
    const result = relativizeSourceMap(
      map(["C:\\Users\\worker\\src\\x.wc.tsx"]),
      "D:\\build\\x.js",
      path.win32,
    )
    expect(result.sources).toEqual(["x.wc.tsx"])
    expect(JSON.stringify(result)).not.toContain("worker")
  })
})
