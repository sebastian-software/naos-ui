import { useState } from "ardo/react"
import { Announce, Control } from "./shared"

const MAX = 14
const SPACING = 26
const WIDTH = MAX * SPACING + 20

function format(value: number): string {
  return value.toLocaleString("en-US")
}

function Row({ count, mode }: { count: number; mode: "scan" | "counter" }) {
  const newest = count - 1
  const x = (index: number) => 16 + index * SPACING
  return (
    <svg viewBox={`0 0 ${WIDTH} 120`} className="nx-hostid-svg" aria-hidden="true">
      {mode === "counter" ? (
        <g className="nx-hostid-counter">
          <rect x={WIDTH / 2 - 52} y={4} width={104} height={26} rx={6} />
          <text x={WIDTH / 2} y={21} textAnchor="middle">
            next id: {count}
          </text>
        </g>
      ) : null}
      {newest > 0 && mode === "scan"
        ? Array.from({ length: newest }, (_, index) => (
            <path
              key={`ask-${count}-${index}`}
              className="nx-hostid-ask"
              d={`M ${x(newest)} 88 Q ${(x(newest) + x(index)) / 2} ${88 - 12 - (newest - index) * 4} ${x(index)} 88`}
            />
          ))
        : null}
      {newest >= 0 && mode === "counter" ? (
        <line
          key={`ticket-${count}`}
          className="nx-hostid-ask"
          x1={x(newest)}
          y1={80}
          x2={WIDTH / 2}
          y2={30}
        />
      ) : null}
      {Array.from({ length: MAX }, (_, index) => (
        <circle
          key={index}
          cx={x(index)}
          cy={92}
          r={8}
          className={`nx-hostid-dot${index < count ? " is-on" : ""}${index === newest ? " is-new" : ""}`}
        />
      ))}
    </svg>
  )
}

/** Each new component asking every sibling for its number vs taking a ticket. */
export function HostIdScan() {
  const [count, setCount] = useState(4)
  const scanTotal = (count * (count - 1)) / 2

  return (
    <div className="nx-hostid">
      <div className="nx-controls">
        <Control onClick={() => setCount(Math.min(MAX, count + 1))} disabled={count >= MAX}>
          Add a component
        </Control>
        <Control onClick={() => setCount(1)} disabled={count <= 1}>
          Reset
        </Control>
      </div>
      <div className="nx-hostid-grid">
        <section aria-label="Before: ask every sibling">
          <h4>Before: ask everyone already here</h4>
          <Row count={count} mode="scan" />
          <p className="nx-hostid-total">
            {format(scanTotal)} questions for {count} components
          </p>
        </section>
        <section aria-label="Now: take a ticket" className="is-naos">
          <h4>Now: take a number at the door</h4>
          <Row count={count} mode="counter" />
          <p className="nx-hostid-total">
            {format(count)} tickets for {count} components
          </p>
        </section>
      </div>
      <table className="nx-table">
        <caption>The same rule at real sizes</caption>
        <thead>
          <tr>
            <th scope="col">Components on the page</th>
            <th scope="col">Asking everyone</th>
            <th scope="col">Taking a ticket</th>
          </tr>
        </thead>
        <tbody>
          {[10, 100, 1000, 10000].map((n) => (
            <tr key={n}>
              <th scope="row">{format(n)}</th>
              <td>{format((n * (n - 1)) / 2)}</td>
              <td>{format(n)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <Announce>
        {`${count} components. Asking everyone takes ${format(scanTotal)} questions; taking a ticket takes ${count}.`}
      </Announce>
    </div>
  )
}
