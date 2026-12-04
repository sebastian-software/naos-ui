import { useState } from "ardo/react"
import { Announce, Control } from "./shared"

interface TreeNode {
  id: string
  label: string
  x: number
  y: number
  parent?: string
  /** The one node whose content depends on the counter. */
  target?: boolean
}

const nodes: TreeNode[] = [
  { id: "app", label: "App", x: 200, y: 24 },
  { id: "header", label: "Header", x: 70, y: 84, parent: "app" },
  { id: "main", label: "Main", x: 200, y: 84, parent: "app" },
  { id: "footer", label: "Footer", x: 330, y: 84, parent: "app" },
  { id: "logo", label: "Logo", x: 35, y: 144, parent: "header" },
  { id: "nav", label: "Nav", x: 105, y: 144, parent: "header" },
  { id: "counter", label: "Counter", x: 170, y: 144, parent: "main" },
  { id: "list", label: "List", x: 245, y: 144, parent: "main" },
  { id: "links", label: "Links", x: 330, y: 144, parent: "footer" },
  { id: "button", label: "Button", x: 135, y: 204, parent: "counter" },
  { id: "text", label: "Count", x: 200, y: 204, parent: "counter", target: true },
  { id: "item1", label: "Item", x: 245, y: 204, parent: "list" },
  { id: "item2", label: "Item", x: 290, y: 204, parent: "list" },
  { id: "item3", label: "Item", x: 335, y: 204, parent: "list" },
]

const byId = new Map(nodes.map((node) => [node.id, node]))

function Tree({ mode, tick }: { mode: "vdom" | "naos"; tick: number }) {
  return (
    <svg viewBox="0 0 370 230" className="nx-tree" role="img" aria-hidden="true">
      {nodes
        .filter((node) => node.parent)
        .map((node) => {
          const parent = byId.get(node.parent!)!
          return (
            <line
              key={`edge-${node.id}`}
              x1={parent.x}
              y1={parent.y + 11}
              x2={node.x}
              y2={node.y - 11}
              className="nx-tree-edge"
            />
          )
        })}
      {nodes.map((node) => {
        const touched = tick > 0 && (mode === "vdom" || node.target)
        const className = [
          "nx-tree-node",
          node.target ? "is-target" : "",
          touched ? (mode === "vdom" && !node.target ? "is-visited" : "is-written") : "",
        ].join(" ")
        return (
          // Keying on the tick restarts the CSS flash on every click.
          <g key={`${node.id}-${touched ? tick : 0}`} className={className}>
            <rect x={node.x - 26} y={node.y - 11} width={52} height={22} rx={6} />
            <text x={node.x} y={node.y + 4} textAnchor="middle">
              {node.label}
            </text>
          </g>
        )
      })}
    </svg>
  )
}

/** Side-by-side counter update: re-render and diff vs one direct write. */
export function UpdateRace() {
  const [count, setCount] = useState(0)
  const visited = nodes.length

  return (
    <div className="nx-race">
      <div className="nx-race-head">
        <Control onClick={() => setCount(count + 1)}>Click the counter</Control>
        <Control onClick={() => setCount(0)} disabled={count === 0}>
          Reset
        </Control>
        <span className="nx-race-count">Count: {count}</span>
      </div>
      <div className="nx-race-grid">
        <section className="nx-race-panel" aria-label="Virtual DOM approach">
          <h4>Re-render and compare</h4>
          <p className="nx-race-sub">Typical virtual DOM</p>
          <Tree mode="vdom" tick={count} />
          <dl className="nx-race-stats">
            <div>
              <dt>Parts re-run and compared</dt>
              <dd>{count === 0 ? 0 : visited}</dd>
            </div>
            <div>
              <dt>Real page changes</dt>
              <dd>{count === 0 ? 0 : 1}</dd>
            </div>
          </dl>
        </section>
        <section className="nx-race-panel is-naos" aria-label="Naos approach">
          <h4>Write where it changed</h4>
          <p className="nx-race-sub">Naos</p>
          <Tree mode="naos" tick={count} />
          <dl className="nx-race-stats">
            <div>
              <dt>Parts re-run and compared</dt>
              <dd>{count === 0 ? 0 : 1}</dd>
            </div>
            <div>
              <dt>Real page changes</dt>
              <dd>{count === 0 ? 0 : 1}</dd>
            </div>
          </dl>
        </section>
      </div>
      <div className="nx-legend" aria-hidden="true">
        <span className="nx-legend-item is-visited">re-run and compared</span>
        <span className="nx-legend-item is-written">written to the page</span>
      </div>
      <Announce>
        {count === 0
          ? ""
          : `Count is ${count}. The virtual DOM side re-ran and compared ${visited} parts to make one change. Naos made the same single change directly.`}
      </Announce>
    </div>
  )
}
