import { useState } from "ardo/react"
import {
  createThousandRows,
  frameworkGeomeans,
  roundOneOps,
  type FrameworkGeomean,
} from "../../data/benchmark-snapshot"
import { Control } from "./shared"

type Suite = "all" | "table" | "todomvc"

const suiteLabels: Record<Suite, string> = {
  all: "Both apps",
  table: "Data table",
  todomvc: "TodoMVC",
}

/** Horizontal bars: how many times longer than vanilla JS each framework takes. */
export function FrameworkBars() {
  const [suite, setSuite] = useState<Suite>("all")
  const rows = frameworkGeomeans
    .filter((row): row is FrameworkGeomean & Record<Suite, number> => row[suite] !== null)
    .sort((a, b) => a[suite] - b[suite])
  const max = Math.max(...rows.map((row) => row[suite]))

  return (
    <div className="nx-chart">
      <div className="nx-controls" role="group" aria-label="Benchmark suite">
        {(Object.keys(suiteLabels) as Suite[]).map((key) => (
          <Control key={key} onClick={() => setSuite(key)} pressed={suite === key}>
            {suiteLabels[key]}
          </Control>
        ))}
      </div>
      <table className="nx-bars">
        <caption className="nx-sr-only">
          Total time relative to vanilla JS for {suiteLabels[suite]}, lower is better
        </caption>
        <tbody>
          {rows.map((row) => (
            <tr
              key={row.name}
              data-highlight={row.highlight ?? false}
              data-muted={row.name === "Naos (before)"}
            >
              <th scope="row">{row.name}</th>
              <td>
                <span className="nx-bar-track" aria-hidden="true">
                  <span className="nx-bar" style={{ width: `${(row[suite] / max) * 100}%` }} />
                </span>
                <span className="nx-bar-value">{row[suite].toFixed(2)}×</span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="nx-chart-note">
        1.00× means as fast as hand-written JavaScript. blockdom and ivi only have the table test,
        so they drop out of the other views.
      </p>
    </div>
  )
}

function formatMs(value: number): string {
  return value >= 100 ? `${Math.round(value).toLocaleString("en-US")} ms` : `${value.toFixed(1)} ms`
}

/** Before and after round 1 for a few operations, each on its own scale. */
export function BeforeAfterBars() {
  return (
    <ul className="nx-beforeafter">
      {roundOneOps.map((op) => {
        const factor = op.before / op.after
        return (
          <li key={op.op}>
            <p className="nx-ba-label">
              {op.label} <code>{op.op}</code>
            </p>
            <div className="nx-ba-row is-before">
              <span className="nx-ba-tag">before</span>
              <span className="nx-bar-track" aria-hidden="true">
                <span className="nx-bar" style={{ width: "100%" }} />
              </span>
              <span className="nx-bar-value">{formatMs(op.before)}</span>
            </div>
            <div className="nx-ba-row is-after">
              <span className="nx-ba-tag">after</span>
              <span className="nx-bar-track" aria-hidden="true">
                <span className="nx-bar" style={{ width: `${(op.after / op.before) * 100}%` }} />
              </span>
              <span className="nx-bar-value">
                {formatMs(op.after)} · {factor.toFixed(1)}× faster
              </span>
            </div>
          </li>
        )
      })}
    </ul>
  )
}

/** Stacked bars: the framework's own script time vs the browser's layout and paint. */
export function TimeSplitBars() {
  const max = Math.max(...createThousandRows.map((row) => row.total))
  return (
    <div className="nx-chart">
      <table className="nx-bars nx-split">
        <caption className="nx-sr-only">
          Creating 1,000 table rows: script time and browser work in milliseconds
        </caption>
        <thead className="nx-sr-only">
          <tr>
            <th scope="col">Framework</th>
            <th scope="col">Script and browser work</th>
          </tr>
        </thead>
        <tbody>
          {createThousandRows.map((row) => (
            <tr key={row.name} data-highlight={row.name === "Naos"}>
              <th scope="row">{row.name}</th>
              <td>
                <span className="nx-bar-track" aria-hidden="true">
                  <span
                    className="nx-bar is-browser"
                    style={{ width: `${((row.total - row.script) / max) * 100}%` }}
                  />
                  <span
                    className="nx-bar is-script"
                    style={{ width: `${(row.script / max) * 100}%` }}
                  />
                </span>
                <span className="nx-bar-value">
                  {row.script.toFixed(1)} ms script · {row.total.toFixed(1)} ms total
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="nx-legend" aria-hidden="true">
        <span className="nx-legend-item is-browser">browser: style, layout, paint</span>
        <span className="nx-legend-item is-script">framework and app script</span>
      </div>
    </div>
  )
}
