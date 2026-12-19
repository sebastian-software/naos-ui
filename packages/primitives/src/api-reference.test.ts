import { readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"

import { transformComponent } from "@naos-ui/compiler"
import { describe, expect, it } from "vitest"

// The docs site's element reference lists each primitive's attributes and
// events by hand. These tests compare those tables with what the compiler
// reads from each component, so the page can't drift from the source.

const sourceRoot = import.meta.dirname
const referencePath = join(import.meta.dirname, "../../../sites/docs/app/routes/reference/api.mdx")

type ElementMetadata = { attributes: string[]; events: string[] }
type ReferenceRow = { tag: string; attributes: string[] | undefined; events: string[] }

function compiledElements(): Map<string, ElementMetadata> {
  const elements = new Map<string, ElementMetadata>()
  for (const file of readdirSync(sourceRoot).filter((name) => name.endsWith(".wc.tsx"))) {
    const filename = join(sourceRoot, file)
    const result = transformComponent({ filename, source: readFileSync(filename, "utf8") })
    elements.set(result.tagName, {
      // Rich props are property-only: they have no attribute to list.
      attributes: result.props
        .filter((prop) => prop.kind !== "rich")
        .map((prop) => prop.attributeName),
      events: result.events.map((event) => event.eventName),
    })
  }
  return elements
}

function codeSpans(cell: string): string[] {
  return [...cell.matchAll(/`([^`]+)`/g)].map(([, value]) => value!)
}

/** Rows of the tables in the `@naos-ui/primitives` section, keyed by their header. */
function referenceRows(): ReferenceRow[] {
  const page = readFileSync(referencePath, "utf8").replace(/\r\n/g, "\n")
  const start = page.indexOf("## `@naos-ui/primitives`")
  expect(start).toBeGreaterThan(-1)
  const end = page.indexOf("\n## ", start + 1)
  const rows: ReferenceRow[] = []
  let header: string[] | undefined
  for (const line of page.slice(start, end === -1 ? undefined : end).split("\n")) {
    if (!line.startsWith("|")) {
      header = undefined
      continue
    }
    const cells = line
      .slice(1, -1)
      .split("|")
      .map((cell) => cell.trim())
    if (!header) {
      header = cells
      continue
    }
    if (cells.every((cell) => /^:?-+:?$/.test(cell))) continue
    const tag = cells[0]!.match(/^`<([a-z-]+)>`$/)?.[1]
    expect(tag, `first cell of ${line}`).toBeDefined()
    const attributesColumn = header.indexOf("Attributes")
    const eventsColumn = header.indexOf("Events")
    expect(eventsColumn, `Events column for ${tag}`).toBeGreaterThan(-1)
    rows.push({
      tag: tag!,
      attributes: attributesColumn > -1 ? codeSpans(cells[attributesColumn]!) : undefined,
      events: codeSpans(cells[eventsColumn]!),
    })
  }
  return rows
}

describe("primitives element reference", () => {
  const elements = compiledElements()
  const rows = referenceRows()

  it("has exactly one row per compiled element", () => {
    expect(elements.size, "compiled elements").toBeGreaterThan(40)
    const tags = rows.map((row) => row.tag)
    expect(new Set(tags).size, "duplicate rows").toBe(tags.length)
    expect(tags.toSorted()).toEqual([...elements.keys()].toSorted())
  })

  it.each(rows.map((row) => [row.tag, row] as const))(
    "lists the attributes and events of <%s>",
    (tag, row) => {
      const element = elements.get(tag)!
      expect(row.attributes, `${tag} needs an Attributes column`).toBeDefined()
      expect(row.attributes!.toSorted(), `${tag} attributes`).toEqual(element.attributes.toSorted())
      expect(row.events.toSorted(), `${tag} events`).toEqual(element.events.toSorted())
    },
  )
})
