// The live element of the story, next to the fields an editor would fill in.
//
// It runs the way it would on a CMS page: the prerendered markup is part of this page's HTML, and
// the standalone module from public/home/ upgrades it. React only sets attributes on the tag.

import { useEffect, useRef, useState, type CSSProperties } from "ardo/react"

import element from "../../data/home-element.json"
import { withBase } from "../../site"

const ACCENTS = [
  { color: "#a27c45", name: "Limestone" },
  { color: "#a94b29", name: "Terracotta" },
  { color: "#4c5a2c", name: "Olive" },
]

export function Workbench() {
  const host = useRef<HTMLDivElement>(null)
  const [heading, setHeading] = useState("Your garden wall")
  const [price, setPrice] = useState("7.5")
  const [accent, setAccent] = useState(ACCENTS[0].color)
  const [loud, setLoud] = useState(false)
  const [blocks, setBlocks] = useState<number | null>(null)

  useEffect(() => {
    const page = host.current
    const onChange = (event: Event) => setBlocks((event as CustomEvent<number>).detail)
    page?.addEventListener("blocks-change", onChange)
    return () => page?.removeEventListener("blocks-change", onChange)
  }, [])

  useEffect(() => {
    const calculator = host.current?.querySelector(element.tagName)
    calculator?.setAttribute("heading", heading)
    calculator?.setAttribute("price", price || "0")
  }, [heading, price])

  return (
    <div className="workbench">
      <script type="module" async src={withBase("home/wall-calculator.js")} />
      <div className="mock" data-loud={loud ? "" : undefined}>
        <p className="mock__bar" aria-hidden="true">
          acme-stoneyard.example/garden-walls
        </p>
        <div className="mock__page">
          <h3>Garden walls</h3>
          <p>
            Dry-laid limestone, cut to one size. Tell us how long and how high, and we’ll cut the
            blocks this week.
          </p>
          <div
            ref={host}
            style={{ "--acme-accent": accent } as CSSProperties}
            // The browser has already moved the template into a shadow root when React compares.
            suppressHydrationWarning
            dangerouslySetInnerHTML={{ __html: element.prerendered }}
          />
          <button type="button" className="mock__button">
            Order blocks
          </button>
        </div>
      </div>

      <form className="fields" onSubmit={(event) => event.preventDefault()}>
        <p className="fields__title">You’re the editor now</p>
        <label>
          Heading
          <input value={heading} onChange={(event) => setHeading(event.target.value)} />
        </label>
        <label>
          Price per block, in euros
          <input
            type="number"
            min="0"
            step="0.5"
            value={price}
            onChange={(event) => setPrice(event.target.value)}
          />
        </label>
        <fieldset>
          <legend>Brand color</legend>
          {ACCENTS.map(({ color, name }) => (
            <label key={color} className="fields__swatch">
              <input
                type="radio"
                name="accent"
                checked={accent === color}
                onChange={() => setAccent(color)}
              />
              <span style={{ background: color }} aria-hidden="true" />
              {name}
            </label>
          ))}
        </fieldset>
        <label className="fields__check">
          <input
            type="checkbox"
            checked={loud}
            onChange={(event) => setLoud(event.target.checked)}
          />
          Let a loud theme loose on this page
        </label>
        <p className="fields__result">
          <span>The tag in the page</span>
          <code>{`<acme-wall-calculator heading="${heading}" price="${price}">`}</code>
        </p>
        <p className="fields__result" aria-live="polite">
          <span>What the page heard</span>
          <code>{blocks === null ? "Move a slider." : `blocks-change → ${blocks}`}</code>
        </p>
      </form>
    </div>
  )
}

const STILL_PAGE = `<!doctype html><html lang="en"><meta name="color-scheme" content="light"><title>The calculator without script</title><body style="margin:0;background:#fffdf8">${element.prerendered}</body></html>`

/** The prerendered element in a frame that isn't allowed to run any script. */
export function WithoutScript() {
  return (
    <figure className="still">
      <iframe
        title="The calculator as prerendered HTML, with scripts blocked"
        sandbox=""
        srcDoc={STILL_PAGE}
      />
      <figcaption>
        The prerendered element in a frame that may not run any script. The total is still missing:
        it’s the one part that has to be computed.
      </figcaption>
    </figure>
  )
}
