import path from "node:path"

import type { SourceMap } from "@naos-ui/compiler"

type PathApi = Pick<typeof path, "basename" | "dirname" | "isAbsolute" | "relative" | "sep">

/**
 * Makes `file` and absolute `sources` entries relative to the map's own
 * directory, so written maps don't embed the build machine's directory layout.
 * A source that can't be expressed relative to the map (another Windows drive)
 * keeps only its file name; `sourcesContent` still carries the source text.
 */
export function relativizeSourceMap(
  map: SourceMap,
  outputPath: string,
  pathApi: PathApi = path,
): SourceMap {
  const mapDirectory = pathApi.dirname(outputPath)
  return {
    ...map,
    file: pathApi.basename(outputPath),
    sources: map.sources.map((source) => {
      if (!pathApi.isAbsolute(source)) {
        return source
      }
      const relativeSource = pathApi.relative(mapDirectory, source)
      const portable = pathApi.isAbsolute(relativeSource)
        ? pathApi.basename(source)
        : relativeSource
      return pathApi.sep === "\\" ? portable.replaceAll("\\", "/") : portable
    }),
  }
}
