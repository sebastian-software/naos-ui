import { useState } from "ardo/react"
import { Announce, Control } from "./shared"

const layers = [
  {
    name: "The page",
    code: "<main> … <naos-counter></naos-counter> … </main>",
    text: "Your app or site. Any framework, or none, can put the element here like any other tag.",
  },
  {
    name: "Host element",
    code: '<naos-counter label="Clicks">',
    text: "A real HTML element with its own tag name. The browser knows how to create it.",
  },
  {
    name: "Shadow root",
    code: "#shadow-root (open)",
    text: "A private room inside the element. Styles don't leak in or out, and page scripts can't trip over its internals by accident.",
  },
  {
    name: "Component internals",
    code: '<style>…</style><button part="button">Clicks: 0</button>',
    text: "The markup and CSS Naos generated. The part attribute is a deliberate door for outside styling.",
  },
]

/** Exploded view of a Custom Element plus a style-isolation toggle. */
export function ShadowLayers() {
  const [exploded, setExploded] = useState(true)
  const [pageStyle, setPageStyle] = useState(false)

  return (
    <div className="nx-shadow">
      <div className="nx-controls">
        <Control onClick={() => setExploded(!exploded)} pressed={exploded}>
          {exploded ? "Stack the layers" : "Pull the layers apart"}
        </Control>
        <Control onClick={() => setPageStyle(!pageStyle)} pressed={pageStyle}>
          {pageStyle ? "Remove page style" : "Add page style: all buttons red"}
        </Control>
      </div>
      <div className="nx-shadow-stage" data-exploded={exploded}>
        {layers.map((layer, index) => (
          <div
            key={layer.name}
            className="nx-shadow-layer"
            style={{ ["--layer" as string]: index }}
            data-depth={index}
          >
            <p className="nx-shadow-name">
              <span className="nx-shadow-num">{index + 1}</span> {layer.name}
            </p>
            <code>{layer.code}</code>
            <p className="nx-shadow-text">{layer.text}</p>
          </div>
        ))}
      </div>
      <div className="nx-shadow-demo" data-page-style={pageStyle}>
        <div className="nx-shadow-demo-col">
          <p className="nx-race-sub">A plain button on the page</p>
          <button type="button" className="nx-demo-button is-light" tabIndex={-1}>
            Page button
          </button>
        </div>
        <div className="nx-shadow-demo-col">
          <p className="nx-race-sub">The button inside the shadow root</p>
          <button type="button" className="nx-demo-button is-shadow" tabIndex={-1}>
            Clicks: 0
          </button>
        </div>
      </div>
      <Announce>
        {pageStyle
          ? "The page style turned the page button red. The button inside the shadow root kept its own style."
          : ""}
      </Announce>
    </div>
  )
}

const hydrationSteps = [
  {
    title: "HTML arrives",
    text: "The server sends finished HTML, shadow root included, using Declarative Shadow DOM. The browser can paint the component before any JavaScript runs.",
  },
  {
    title: "JavaScript loads",
    text: "The component's class arrives and the browser upgrades the existing element. Nothing on screen changes.",
  },
  {
    title: "Naos hydrates",
    text: "Instead of rebuilding the DOM, Naos looks up a few marked nodes, keeps references to them and attaches listeners. From now on updates are direct writes.",
  },
]

/** Server-rendered HTML to interactive component, in three steps. */
export function HydrationSteps() {
  const [step, setStep] = useState(0)
  const current = hydrationSteps[step]!
  return (
    <div className="nx-hydration">
      <ol className="nx-hydration-steps">
        {hydrationSteps.map((item, index) => (
          <li key={item.title} data-active={index === step} data-done={index < step}>
            <button
              type="button"
              onClick={() => setStep(index)}
              aria-current={index === step ? "step" : undefined}
            >
              <span className="nx-pipeline-index">{index + 1}</span>
              {item.title}
            </button>
          </li>
        ))}
      </ol>
      <div className="nx-hydration-view">
        <div className="nx-hydration-screen" data-step={step}>
          <span className="nx-hydration-button">Clicks: 0</span>
          <span className="nx-hydration-badge">
            {step === 0
              ? "visible, not interactive yet"
              : step === 1
                ? "upgrading…"
                : "interactive"}
          </span>
        </div>
        <p>{current.text}</p>
      </div>
      <div className="nx-controls">
        <Control onClick={() => setStep(Math.max(0, step - 1))} disabled={step === 0}>
          Back
        </Control>
        <Control
          onClick={() => setStep(Math.min(hydrationSteps.length - 1, step + 1))}
          disabled={step === hydrationSteps.length - 1}
        >
          Next
        </Control>
      </div>
      <Announce>
        Step {step + 1}: {current.title}. {current.text}
      </Announce>
    </div>
  )
}
