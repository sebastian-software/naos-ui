// A deliberately narrow prototype. An unsupported mount stays imperative.
export function staticDom(source) {
  const match = source.match(/^  #mount\(\) \{\n([\s\S]*?)^  \}\n/m)
  if (!match) return source
  const nodes = new Map()
  const roots = []
  for (const raw of match[1].trim().split("\n")) {
    const line = raw.trim()
    let parts = /^const (node\d+) = document\.createElement\("([a-z0-9]+)"\);$/.exec(line)
    if (parts) {
      nodes.set(parts[1], [parts[2], {}, []])
      continue
    }
    parts =
      /^const (node\d+) = document\.createElementNS\("http:\/\/www\.w3\.org\/2000\/svg", "([a-zA-Z0-9]+)"\);$/.exec(
        line,
      )
    if (parts) {
      nodes.set(parts[1], ["svg:" + parts[2], {}, []])
      continue
    }
    parts = /^(node\d+)\.setAttribute\((.*)\);$/.exec(line)
    if (parts) {
      const [name, value] = JSON.parse("[" + parts[2] + "]")
      if (typeof name !== "string" || typeof value !== "string") return source
      nodes.get(parts[1])[1][name] = value
      continue
    }
    parts = /^(this\.#root|node\d+)(\.content)?\.append\((node\d+)\);$/.exec(line)
    if (!parts) return source
    const parent = nodes.get(parts[1])
    if (parent && (parent[0] === "template") !== Boolean(parts[2])) return source
    const child = nodes.get(parts[3])
    if (!child) return source
    if (parent) parent[2].push(child)
    else if (parts[1] === "this.#root") roots.push(child)
    else return source
  }
  if (!roots.length) return source
  function compact([tag, attrs, children]) {
    const packed = [tag]
    if (children.length || Object.keys(attrs).length) packed.push(attrs)
    if (children.length) packed.push(children.map(compact))
    return packed
  }
  return (
    'import { mountStatic } from "./output-dom.generated.js";\n' +
    source
      .replace(
        /^var (\w+Element) = class/m,
        (_, name) =>
          `const staticTree = ${JSON.stringify(roots.map(compact))};\nvar ${name} = class`,
      )
      .replace(match[0], "  #mount() {\n    mountStatic(this.#root, staticTree);\n  }\n")
  )
}

export const sharedDom = `export function mountStatic(parent, tree) {
  for (const [tag, attributes, children] of tree) {
    const node = tag.startsWith("svg:") ? document.createElementNS("http://www.w3.org/2000/svg", tag.slice(4)) : document.createElement(tag);
    if (attributes) for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
    if (children) mountStatic(tag === "template" ? node.content : node, children);
    parent.append(node);
  }
}`
