import { Sign, Surface } from "kerameikos/ui"
import { useState } from "ardo/react"

import { REPOSITORY, withBase } from "../../site"
import { Photo } from "./parts"

const PROMPT = "Create a Naos project. Follow https://naos-ui.dev/agents.md"

function Prompt() {
  const [copied, setCopied] = useState(false)
  return (
    <div className="prompt">
      <p className="label">Tell your coding agent</p>
      <p>
        <code>{PROMPT}</code>
      </p>
      <button
        type="button"
        className="btn btn--small"
        onClick={() => {
          void navigator.clipboard.writeText(PROMPT).then(() => setCopied(true))
        }}
      >
        {copied ? "Copied" : "Copy the prompt"}
      </button>
    </div>
  )
}

export function Close() {
  return (
    <Surface as="section" tone="forestDark" className="close" aria-labelledby="close-title">
      <div className="close__inner">
        <h2 id="close-title">
          Cut one block. <em>Set it on a page you already have.</em>
        </h2>
        <div className="close__act">
          <Prompt />
          <p className="actions">
            <a className="btn" href={withBase("guide/getting-started/")}>
              Set it up yourself
            </a>
            <a className="btn btn--quiet" href={withBase("playground/")}>
              Try it in the browser
            </a>
          </p>
        </div>
        <nav aria-label="Starting points" className="starts">
          <p className="label">Or start where you are</p>
          <ul>
            <li>
              <Sign href={withBase("guide/cms/")}>
                I have a WordPress, TYPO3, Drupal, or Shopify site
              </Sign>
            </li>
            <li>
              <Sign href={withBase("comparisons/react/")}>
                I know React and want the differences
              </Sign>
            </li>
            <li>
              <Sign href={withBase("showcase/")}>I’d like to see bigger things running</Sign>
            </li>
            <li>
              <Sign href={withBase("reference/components/")}>I need a dialog or a menu, now</Sign>
            </li>
            <li>
              <Sign href={REPOSITORY} direction="out">
                I read the source first
              </Sign>
            </li>
          </ul>
        </nav>
      </div>
    </Surface>
  )
}

export function Why() {
  return (
    <section className="why" aria-labelledby="why-title">
      <Photo
        name="relief"
        widths={[1100]}
        height={733}
        alt="A weathered limestone relief: masons cut, carry, and set blocks around the doorway of a small temple, with olive trees on both sides."
      />
      <div>
        <h2 id="why-title">Why Naos?</h2>
        <p>
          The <i lang="grc-Latn">naós</i> (say NAH-oss) is the inner room of a Greek temple, the
          part that columns and façade are built around. Its walls were made of stone blocks cut to
          one size and laid without mortar. They held because every block fit.
        </p>
        <p>
          That’s the idea here: small parts, cut precisely, that hold in a building somebody else
          drew. The emblem shows a builder setting the next one.
        </p>
        <p>
          <Sign href="https://kerameikos.design/marks/naos" direction="out">
            The emblem and how it was drawn
          </Sign>
        </p>
      </div>
    </section>
  )
}
