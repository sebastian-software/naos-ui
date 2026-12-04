import { useEffect, useState } from "ardo/react"
import { Announce, Control } from "./shared"

interface Block {
  kind: "set" | "render"
  label: string
  /** Step at which the block appears. */
  step: number
}

const props = ["label", "count", "tone"]

const before: Block[] = props.flatMap((prop, index) => [
  { kind: "set" as const, label: `set ${prop}`, step: index * 2 + 1 },
  { kind: "render" as const, label: "child renders", step: index * 2 + 2 },
])

const after: Block[] = [
  ...props.map((prop, index) => ({ kind: "set" as const, label: `set ${prop}`, step: index + 1 })),
  { kind: "render", label: "child renders once", step: props.length + 1 },
]

const LAST_STEP = props.length * 2

function Lane({ title, blocks, step }: { title: string; blocks: Block[]; step: number }) {
  const renders = blocks.filter((block) => block.kind === "render" && block.step <= step).length
  return (
    <div className="nx-lane">
      <div className="nx-lane-head">
        <h4>{title}</h4>
        <span className="nx-lane-count">
          {renders} {renders === 1 ? "render" : "renders"}
        </span>
      </div>
      <ol className="nx-lane-track">
        {blocks.map((block) => (
          <li
            key={`${block.label}-${block.step}`}
            className={`nx-block is-${block.kind}`}
            data-visible={block.step <= step}
          >
            {block.label}
          </li>
        ))}
      </ol>
    </div>
  )
}

/** Parent sets three props on a child: per-attribute renders vs one batched render. */
export function BatchingTimeline() {
  const [step, setStep] = useState(LAST_STEP)
  const [playing, setPlaying] = useState(false)

  useEffect(() => {
    if (!playing) return
    const timer = window.setInterval(() => {
      setStep((current) => {
        if (current >= LAST_STEP) {
          setPlaying(false)
          return current
        }
        return current + 1
      })
    }, 650)
    return () => window.clearInterval(timer)
  }, [playing])

  return (
    <div className="nx-batching">
      <div className="nx-controls">
        <Control
          onClick={() => {
            setStep(0)
            setPlaying(true)
          }}
          pressed={playing}
        >
          {playing ? "Playing…" : "Play"}
        </Control>
        <Control
          onClick={() => setStep(Math.min(LAST_STEP, step + 1))}
          disabled={step >= LAST_STEP}
        >
          Step
        </Control>
      </div>
      <Lane title="Before: render after every change" blocks={before} step={step} />
      <Lane title="Now: collect, then render once" blocks={after} step={step} />
      <Announce>
        {step >= LAST_STEP
          ? "Before, the child rendered three times, once per property. Now it renders once, after all three properties are set."
          : ""}
      </Announce>
    </div>
  )
}
