import type { ReactNode } from "ardo/react"
import config from "virtual:ardo/config"

/** Absolute link to an explainer page that respects the site base path. */
function explainerHref(slug: string): string {
  const base = config.base?.replace(/\/?$/, "/") ?? "/"
  return `${base}how-it-works/${slug}/`
}

/** The one-sentence answer at the top of every explainer page. */
export function Takeaway({ children }: { children: ReactNode }) {
  return (
    // MDX wraps multi-line children in <p>, so the wrappers here must be divs.
    <div className="nx-takeaway">
      <span className="nx-takeaway-label">In one sentence</span>
      <div className="nx-takeaway-text">{children}</div>
    </div>
  )
}

/** An everyday comparison that carries the idea without jargon. */
export function Analogy({ title, children }: { title: string; children: ReactNode }) {
  return (
    <aside className="nx-analogy" aria-label={`Analogy: ${title}`}>
      <p className="nx-analogy-title">{title}</p>
      <div className="nx-analogy-body">{children}</div>
    </aside>
  )
}

/** Frame for an interactive visual, with a caption that describes it in words. */
export function Figure({
  label,
  caption,
  children,
}: {
  label: string
  caption: ReactNode
  children: ReactNode
}) {
  return (
    <figure className="nx-figure" aria-label={label}>
      <div className="nx-figure-body">{children}</div>
      <figcaption className="nx-figure-caption">{caption}</figcaption>
    </figure>
  )
}

/** The measured effect, as one large number with context. */
export function Metric({
  value,
  label,
  detail,
}: {
  value: string
  label: string
  detail?: string
}) {
  return (
    <div className="nx-metric">
      <span className="nx-metric-value">{value}</span>
      <span className="nx-metric-label">{label}</span>
      {detail ? <span className="nx-metric-detail">{detail}</span> : null}
    </div>
  )
}

export function Metrics({ children }: { children: ReactNode }) {
  return <div className="nx-metrics">{children}</div>
}

/** Collapsible deep dive with the real code for readers who want it. */
export function Curious({
  title = "For the curious",
  children,
}: {
  title?: string
  children: ReactNode
}) {
  return (
    <details className="nx-curious">
      <summary>{title}</summary>
      <div className="nx-curious-body">{children}</div>
    </details>
  )
}

/**
 * A glossary term. The definition shows on hover and on keyboard focus, and
 * screen readers get it through the title-free description element.
 */
export function Term({ children, means }: { children: ReactNode; means: string }) {
  return (
    <span className="nx-term" tabIndex={0}>
      <dfn>{children}</dfn>
      <span className="nx-term-tip" role="tooltip">
        {means}
      </span>
    </span>
  )
}

/** Shared button style for explainer controls. */
export function Control({
  children,
  onClick,
  pressed,
  disabled,
}: {
  children: ReactNode
  onClick: () => void
  pressed?: boolean
  disabled?: boolean
}) {
  return (
    <button
      type="button"
      className="nx-control"
      onClick={onClick}
      aria-pressed={pressed}
      disabled={disabled}
    >
      {children}
    </button>
  )
}

/** Visually hidden live region so screen readers hear what a visual just did. */
export function Announce({ children }: { children: ReactNode }) {
  return (
    <p className="nx-sr-only" aria-live="polite">
      {children}
    </p>
  )
}

/** Links to the other explainer pages, shown at the bottom of each page. */
export const explainerPages = [
  { slug: "overview", title: "From TSX to the screen" },
  { slug: "surgical-updates", title: "No virtual DOM: surgical updates" },
  { slug: "keyed-lists", title: "Lists that only move what changed" },
  { slug: "batching", title: "One update instead of many" },
  { slug: "kernel", title: "Doing less work you can't see" },
  { slug: "web-components", title: "Web Components and Shadow DOM" },
  { slug: "measuring", title: "Measuring honestly" },
] as const

type ExplainerSlug = (typeof explainerPages)[number]["slug"]

/** Previous/next navigation plus the full list of explainer pages. */
export function NextPages({ current }: { current: ExplainerSlug }) {
  const index = explainerPages.findIndex((page) => page.slug === current)
  const next = explainerPages[index + 1]
  return (
    <nav className="nx-next" aria-label="How Naos works pages">
      {next ? (
        <a className="nx-next-primary" href={explainerHref(next.slug)}>
          <span className="nx-next-kicker">Next</span>
          <span>{next.title}</span>
        </a>
      ) : null}
      <ol className="nx-next-list">
        {explainerPages.map((page) => (
          <li key={page.slug}>
            {page.slug === current ? (
              <span aria-current="page">{page.title}</span>
            ) : (
              <a href={explainerHref(page.slug)}>{page.title}</a>
            )}
          </li>
        ))}
      </ol>
    </nav>
  )
}
