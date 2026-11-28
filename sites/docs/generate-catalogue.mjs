import { readFile, writeFile } from "node:fs/promises"
import { componentExamples } from "../shared/component-examples.ts"

const template = await readFile(new URL("./components.template.md", import.meta.url), "utf8")
const count = new Set(componentExamples.flatMap(({ tags }) => tags)).size
const sections = componentExamples.map(({ id, label, description, tags }) =>
  [
    "## " + label,
    description,
    tags.map((tag) => "`" + tag + "`").join(" · "),
    `[Open ${label} in the playground](/playground/?example=${id})`,
  ].join("\n\n"),
)
await writeFile(
  new URL("./app/routes/reference/components.md", import.meta.url),
  template.replace("{{count}}", String(count)).replace("{{examples}}", sections.join("\n\n")),
)
