import { useEffect, useState } from "ardo/react"
import { Announce, Control } from "./shared"

interface Stage {
  title: string
  short: string
  when: "build" | "run"
  text: string
  code: string
}

const stages: Stage[] = [
  {
    title: "Your component",
    short: "TSX",
    when: "build",
    text: "You write a typed function with state and markup. It looks like React, but it is only ever read by the compiler, never re-run in the browser.",
    code: `export function Counter() {
  const count = state(0)
  return <button onClick={() => count.update((n) => n + 1)}>
    Clicked {count()} times
  </button>
}`,
  },
  {
    title: "Rust compiler",
    short: "Compile",
    when: "build",
    text: "The compiler reads the component once, at build time. It finds every place where state is used and writes down exactly which piece of the page depends on which value.",
    code: `count  →  text node #0
click  →  count.update(...)`,
  },
  {
    title: "Custom Element class",
    short: "Emit",
    when: "build",
    text: "Out comes a plain JavaScript class: a native Custom Element. It knows how to build its DOM once and which single line to run when count changes.",
    code: `#update(dirty) {
  if (shouldUpdate(["count"], dirty)) {
    this.#text0.data = String(count())
  }
}`,
  },
  {
    title: "Shared kernel",
    short: "Schedule",
    when: "run",
    text: "In the browser, a small shared runtime collects changes, runs each component's update once per batch, and cleans up listeners when an element leaves the page.",
    code: `click → count changes → mark "count" dirty
     → one update pass at the end of the task`,
  },
  {
    title: "Browser DOM",
    short: "Paint",
    when: "run",
    text: "The browser receives one targeted write: the text of one node changes. There is no second copy of the page to compare against.",
    code: `"Clicked 3 times"  →  "Clicked 4 times"`,
  },
]

/** Animated build-time to run-time pipeline with step controls. */
export function Pipeline() {
  const [active, setActive] = useState(0)
  const [playing, setPlaying] = useState(false)

  useEffect(() => {
    if (!playing) return
    const timer = window.setInterval(() => {
      setActive((current) => {
        if (current >= stages.length - 1) {
          setPlaying(false)
          return current
        }
        return current + 1
      })
    }, 1800)
    return () => window.clearInterval(timer)
  }, [playing])

  const stage = stages[active]!
  const progress = (active / (stages.length - 1)) * 100

  return (
    <div className="nx-pipeline">
      <div className="nx-pipeline-zones" aria-hidden="true">
        <span className="nx-zone nx-zone-build">Build time · your machine, once</span>
        <span className="nx-zone nx-zone-run">Run time · every visitor's browser</span>
      </div>
      <ol className="nx-pipeline-track">
        {stages.map((item, index) => (
          <li key={item.title}>
            <button
              type="button"
              className="nx-pipeline-stage"
              data-when={item.when}
              data-active={index === active}
              data-done={index < active}
              aria-current={index === active ? "step" : undefined}
              onClick={() => {
                setPlaying(false)
                setActive(index)
              }}
            >
              <span className="nx-pipeline-index">{index + 1}</span>
              <span className="nx-pipeline-title">{item.title}</span>
            </button>
          </li>
        ))}
      </ol>
      <div className="nx-pipeline-rail" aria-hidden="true">
        <span className="nx-pipeline-fill" style={{ width: `${progress}%` }} />
        <span className="nx-pipeline-packet" style={{ left: `${progress}%` }} />
      </div>
      <div className="nx-pipeline-detail">
        <div>
          <p className="nx-pipeline-kicker">
            Step {active + 1} of {stages.length} ·{" "}
            {stage.when === "build" ? "build time" : "run time"}
          </p>
          <h4>{stage.title}</h4>
          <p>{stage.text}</p>
        </div>
        <pre className="nx-code">
          <code>{stage.code}</code>
        </pre>
      </div>
      <div className="nx-controls">
        <Control
          onClick={() => {
            if (active === stages.length - 1) setActive(0)
            setPlaying(!playing)
          }}
          pressed={playing}
        >
          {playing ? "Pause" : active === stages.length - 1 ? "Replay" : "Play"}
        </Control>
        <Control onClick={() => setActive(Math.max(0, active - 1))} disabled={active === 0}>
          Back
        </Control>
        <Control
          onClick={() => setActive(Math.min(stages.length - 1, active + 1))}
          disabled={active === stages.length - 1}
        >
          Next
        </Control>
      </div>
      <Announce>
        Step {active + 1}: {stage.title}. {stage.text}
      </Announce>
    </div>
  )
}
