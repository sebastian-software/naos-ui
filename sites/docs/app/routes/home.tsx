import { useState } from "ardo/react"
import sebastianConsultingLogo from "kerameikos/brands/sebastian-consulting.svg"
import sebastianSoftwareLogo from "kerameikos/brands/sebastian-software.svg"
import markUrl from "kerameikos/marks/naos/mark.svg"
import type { ArdoMetaDescriptor } from "ardo/runtime"
import { ArrowRight, ArrowUpRight, Check, Copy } from "lucide-react"
import config from "virtual:ardo/config"

function withBase(path: string): string {
  const base = config.base?.replace(/\/?$/, "/") ?? "/"
  return `${base}${path.replace(/^\//, "")}`
}

const HOME_TITLE = "Naos: React-like TSX for native Web Components"
const HOME_DESCRIPTION =
  "Naos compiles typed TSX components into native Custom Elements with Shadow DOM, slots, form association, and Declarative Shadow DOM output, on a small shared runtime."

/** The home page is a TSX route, so it states the tags Ardo writes for Markdown pages itself. */
export function meta(): ArdoMetaDescriptor[] {
  const siteUrl = config.siteUrl ?? ""
  const url = new URL(withBase(""), siteUrl).href
  const image = new URL(withBase("og-image.png"), siteUrl).href
  return [
    { title: HOME_TITLE },
    { name: "description", content: HOME_DESCRIPTION },
    { tagName: "link", rel: "canonical", href: url },
    { property: "og:type", content: "website" },
    { property: "og:site_name", content: "Naos" },
    { property: "og:title", content: HOME_TITLE },
    { property: "og:description", content: HOME_DESCRIPTION },
    { property: "og:url", content: url },
    { property: "og:image", content: image },
    { property: "og:image:width", content: "1200" },
    { property: "og:image:height", content: "630" },
    {
      property: "og:image:alt",
      content: "Naos mark and the line: React-like TSX in, native elements out.",
    },
    { name: "twitter:card", content: "summary_large_image" },
    { name: "twitter:title", content: HOME_TITLE },
    { name: "twitter:description", content: HOME_DESCRIPTION },
    { name: "twitter:image", content: image },
  ]
}

const INSTALL_COMMAND = "pnpm add @naos-ui/core @naos-ui/runtime"

type CodeToken = [cls: string | null, text: string]

const counterCode: CodeToken[][] = [
  [
    ["k", "import"],
    [null, " { event, state } "],
    ["k", "from"],
    ["s", ' "@naos-ui/core"'],
  ],
  [],
  [
    ["k", "export function"],
    ["f", " Counter"],
    [null, "({ "],
    ["a", "label"],
    [null, " = "],
    ["s", '"Count"'],
    [null, " } = {}) {"],
  ],
  [
    ["k", "  const"],
    [null, " count = "],
    ["f", "state"],
    [null, "("],
    ["n", "0"],
    [null, ")"],
  ],
  [
    ["k", "  const"],
    [null, " change = "],
    ["f", "event"],
    [null, "<"],
    ["y", "number"],
    [null, ">("],
    ["s", '"change"'],
    [null, ")"],
  ],
  [],
  [
    ["k", "  return"],
    [null, " ("],
  ],
  [
    [null, "    <"],
    ["t", "button"],
  ],
  [
    ["a", "      part"],
    [null, "="],
    ["s", '"button"'],
  ],
  [
    ["a", "      onClick"],
    [null, "={() => {"],
  ],
  [
    [null, "        count."],
    ["f", "update"],
    [null, "((value) => value + "],
    ["n", "1"],
    [null, ")"],
  ],
  [
    [null, "        change."],
    ["f", "emit"],
    [null, "(count())"],
  ],
  [[null, "      }}"]],
  [[null, "    >"]],
  [[null, "      {label}: {count()}"]],
  [
    [null, "    </"],
    ["t", "button"],
    [null, ">"],
  ],
  [[null, "  )"]],
  [[null, "}"]],
]

const hostCode: CodeToken[][] = [
  [["c", "<!-- any framework — or no framework at all -->"]],
  [
    [null, "<"],
    ["t", "app-counter"],
    ["a", " label"],
    [null, "="],
    ["s", '"Clicks"'],
    [null, "></"],
    ["t", "app-counter"],
    [null, ">"],
  ],
  [["c", "<!-- bundled, or via an import map -->"]],
  [
    [null, "<"],
    ["t", "script"],
    ["a", " type"],
    [null, "="],
    ["s", '"module"'],
    ["a", " src"],
    [null, "="],
    ["s", '"/counter.js"'],
    [null, "></"],
    ["t", "script"],
    [null, ">"],
  ],
]

const pipeline = [
  {
    num: "01",
    title: "Author",
    text: "Write typed PascalCase component functions with state(), computed(), and typed events — a strict, React-like TSX subset.",
  },
  {
    num: "02",
    title: "Compile",
    text: "The Rust/OXC compiler analyzes your TSX and generates native Custom Element modules. No virtual DOM anywhere in the output.",
  },
  {
    num: "03",
    title: "Ship",
    text: "Deliver real Custom Elements with Shadow DOM, slots, and Declarative Shadow DOM prerendering. Consumers share a small runtime kernel, not a framework.",
  },
]

const features = [
  {
    title: "Native Custom Elements",
    text: "Shadow DOM, slots, part, CSS custom properties, and ElementInternals form association. One tag that works wherever HTML works.",
  },
  {
    title: "Small shared runtime",
    text: "A tree-shakeable kernel handles lifecycle, updates, styles, and DOM spreads. The complete internal kernel is about 6 kB gzip — not a framework runtime.",
  },
  {
    title: "Signals reactivity",
    text: "state(), computed(), and effect() update exactly what changed. No re-render cycles, no virtual-DOM diffing passes.",
  },
  {
    title: "Rust-powered compiler",
    text: "A Rust/OXC core behind a thin TypeScript surface: fast parses, precise diagnostics, and a typed N-API boundary.",
  },
  {
    title: "Prerender & DSD",
    text: "Opt-in static HTML with <template shadowrootmode> from the prerender API — markup that renders before JavaScript and hydrates in place on upgrade.",
  },
  {
    title: "Every stack welcome",
    text: "React, Vue, Angular, CMS pages, plain HTML. Author a component once, consume it as a native element everywhere.",
  },
]

const showcaseApps = [
  {
    href: "showcase/",
    kicker: "App 01 · Router & Data",
    name: "Relay — Issue Workspace",
    line: "Client-side @naos-ui/router with lazy routes and loaders, optimistic @naos-ui/data mutations with error rollback, FLIP sprint reordering, and a 10,000-row virtual backlog.",
  },
  {
    href: "showcase/?app=launchpad",
    kicker: "App 02 · Forms & Tokens",
    name: "Launchpad — Native Form Studio",
    line: "Native controls and a formControl() star rating inside one <form> with live FormData inspection, <fieldset disabled>, native reset, and live --naos-* Shadow DOM themes.",
  },
  {
    href: "showcase/?app=pulse",
    kicker: "App 03 · Streams & Virtual",
    name: "Pulse — Live Ops Console",
    line: "Streaming telemetry via subscriptionResource(), a 100,000-row virtualized log console with zero width shift, and a bottom-anchored incident chat with history prepend.",
  },
  {
    href: "showcase/hydration.html",
    kicker: "App 04 · DSD & Splitting",
    name: "Hydration — DSD + Code Splitting",
    line: 'Interactive walkthrough of prerendered <template shadowrootmode="open"> HTML, #naos-snapshot cache hydration, in-place Custom Element upgrade, and on-demand route chunks.',
  },
  {
    href: "playground/",
    kicker: "Browser Compiler",
    name: "Playground 2.0 — Live Studio",
    line: "Preview-first browser compiler with live theme and mobile toggles, an Events & FormData inspector, and optional compiled JS inspection.",
  },
  {
    href: "reference/components/",
    kicker: "Design-System Primitives",
    name: "Headless Overlay Primitives",
    line: "Accessible dialogs, popovers, dropdowns, menus, tooltips, hover cards, and toasts — headless overlay infrastructure, authored in Naos TSX.",
  },
]

const comparisons = [
  {
    slug: "stencil",
    name: "vs. Stencil",
    line: "The closest neighbor — but Naos drops the virtual DOM entirely and authors with functions and signals instead of classes and decorators.",
  },
  {
    slug: "lit",
    name: "vs. Lit",
    line: "Same native-element output, with a small shared kernel instead of a template runtime: JSX and signals instead of tagged templates and reactive properties.",
  },
  {
    slug: "solid",
    name: "vs. Solid",
    line: "The same signals you would reach for in Solid — except the Custom Element is the primary output, not an app rendered into a page.",
  },
  {
    slug: "gea",
    name: "vs. Gea",
    line: "Nearly the same pitch, opposite core: Gea patches plain DOM as an app framework; Naos compiles to real Custom Elements.",
  },
  {
    slug: "react",
    name: "vs. React",
    line: "Not a rival — a complement. Build components in Naos, consume them in React (and everything else), with a small shared kernel instead of a framework runtime.",
  },
]

function CodeLines({ lines }: { lines: CodeToken[][] }) {
  return (
    <pre className="kr-listing naos-listing-pre">
      <code>
        {lines.map((line, lineIndex) => (
          <span key={lineIndex} className="naos-code-line">
            {line.map(([cls, text], tokenIndex) =>
              cls === null ? (
                text
              ) : (
                <span key={tokenIndex} className={`tk-${cls}`}>
                  {text}
                </span>
              ),
            )}
            {"\n"}
          </span>
        ))}
      </code>
    </pre>
  )
}

function CodeSpecimen({
  file,
  lines,
  badge,
}: {
  file: string
  lines: CodeToken[][]
  badge?: string
}) {
  return (
    <figure className="naos-specimen">
      <figcaption className="naos-specimen-bar">
        <span className="naos-specimen-file">{file}</span>
        {badge === undefined ? null : <span className="kr-badge kr-badge-accent">{badge}</span>}
      </figcaption>
      <CodeLines lines={lines} />
    </figure>
  )
}

function InstallCommand() {
  const [copied, setCopied] = useState(false)

  return (
    <div className="naos-install">
      <span className="naos-install-prompt" aria-hidden="true">
        $
      </span>
      <code>{INSTALL_COMMAND}</code>
      <button
        type="button"
        className="naos-install-copy"
        aria-label={copied ? "Copied" : "Copy install command"}
        onClick={() => {
          void navigator.clipboard
            ?.writeText(INSTALL_COMMAND)
            .then(() => {
              setCopied(true)
              window.setTimeout(() => {
                setCopied(false)
              }, 2000)
            })
            .catch(() => {
              /* Permission denied — the command stays selectable for manual copy. */
            })
        }}
      >
        {copied ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}
      </button>
    </div>
  )
}

export default function HomePage() {
  return (
    <div className="naos-home kr-page">
      <section className="kr-band naos-hero">
        <div className="kr-wrap naos-hero-inner">
          <div className="naos-hero-copy">
            <div className="naos-hero-mark-row">
              {/* One file for both schemes: .naos-mark paints the paper disc in dark mode. */}
              <img
                src={markUrl}
                alt="Naos mark — a master builder setting a block into a wall"
                className="naos-hero-mark naos-mark"
                width={72}
                height={72}
              />
              <div>
                <p className="kr-kicker">Naos · Rust/OXC Compiler</p>
                <p className="kr-eyebrow">Uniform building blocks that fit any stack</p>
              </div>
            </div>

            <h1 className="kr-display naos-hero-title">
              <span className="naos-nowrap">React-like</span> TSX in.
              <br />
              Native elements out.
            </h1>

            <p className="kr-lede">
              Naos compiles typed component functions into platform-native Web Components — Shadow
              DOM, slots, ElementInternals forms, and Declarative Shadow DOM HTML when you
              prerender. No virtual DOM. A small shared runtime kernel, not a framework runtime.
            </p>

            <div className="naos-hero-actions">
              <a className="kr-action" href={withBase("guide/getting-started/")}>
                Get started
                <ArrowRight size={16} aria-hidden="true" />
              </a>
              <a className="kr-action kr-action-quiet" href={withBase("showcase/")}>
                Explore showcase apps
              </a>
              <a className="kr-action kr-action-quiet" href={withBase("playground/")}>
                Playground
              </a>
            </div>

            <InstallCommand />

            <dl className="naos-hero-stats kr-grid">
              <div className="naos-stat-cell">
                <dt className="kr-nums">≈6 kB</dt>
                <dd>gzip for the complete shared runtime kernel</dd>
              </div>
              <div className="naos-stat-cell">
                <dt className="kr-nums">1×</dt>
                <dd>authored — runs in every stack, or none</dd>
              </div>
              <div className="naos-stat-cell">
                <dt className="kr-nums">100%</dt>
                <dd>platform output: real Custom Elements</dd>
              </div>
            </dl>
          </div>

          <div className="naos-hero-code">
            <CodeSpecimen file="counter.wc.tsx" lines={counterCode} badge="TSX input" />
            <CodeSpecimen file="index.html" lines={hostCode} badge="Native output" />
          </div>
        </div>
      </section>

      <section className="kr-band kr-band-parchment" aria-label="How Naos works">
        <div className="kr-wrap">
          <header className="kr-band-header">
            <p className="kr-kicker">How it works</p>
            <h2 className="kr-headline">From typed functions to platform code.</h2>
          </header>

          <ol className="kr-grid kr-grid-columns naos-grid-3">
            {pipeline.map((step) => (
              <li key={step.title} className="naos-cell">
                <span className="kr-kicker kr-nums">{step.num}</span>
                <h3>{step.title}</h3>
                <p>{step.text}</p>
              </li>
            ))}
          </ol>

          <p className="naos-band-more">
            <a className="kr-action kr-action-quiet" href={withBase("how-it-works/overview/")}>
              See how Naos works, step by step
              <ArrowRight size={16} aria-hidden="true" />
            </a>
          </p>
        </div>
      </section>

      <section className="kr-band" aria-label="Live Showcase Applications">
        <div className="kr-wrap">
          <header className="kr-band-header">
            <p className="kr-kicker">Built with Naos</p>
            <h2 className="kr-headline">Real applications, zero framework runtime.</h2>
            <p className="kr-lede">
              Explore complete applications authored strictly in Naos Custom Elements — with live
              DOM diagnostics, Declarative Shadow DOM hydration, and route-level code splitting.
            </p>
          </header>

          <div className="kr-grid kr-grid-columns naos-grid-3">
            {showcaseApps.map((app) => (
              <a key={app.name} className="naos-link-cell" href={withBase(app.href)}>
                <span className="kr-eyebrow">{app.kicker}</span>
                <span className="naos-link-head">
                  <span className="naos-link-name">{app.name}</span>
                  <ArrowUpRight size={16} aria-hidden="true" />
                </span>
                <span className="naos-link-line">{app.line}</span>
              </a>
            ))}
          </div>
        </div>
      </section>

      <section className="kr-band kr-band-parchment" aria-label="Why Naos">
        <div className="kr-wrap">
          <header className="kr-band-header">
            <p className="kr-kicker">Why Naos</p>
            <h2 className="kr-headline">The platform is the framework.</h2>
            <p className="kr-lede">
              Everything Naos generates is standard browser technology. Your components do not
              depend on Naos being fashionable in five years — only on the web platform still
              existing.
            </p>
          </header>

          <div className="kr-grid kr-grid-columns naos-grid-3">
            {features.map((feature) => (
              <article key={feature.title} className="naos-cell">
                <h3>{feature.title}</h3>
                <p>{feature.text}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section className="kr-band" aria-label="How Naos compares to other tools">
        <div className="kr-wrap">
          <header className="kr-band-header">
            <p className="kr-kicker">Where Naos fits</p>
            <h2 className="kr-headline">Familiar words, a different core bet.</h2>
            <p className="kr-lede">
              Naos shares the &ldquo;compiler-first, no virtual DOM&rdquo; vocabulary of modern
              tools — but it compiles to native Custom Elements, ships a small shared kernel rather
              than a framework runtime, and updates with signals.
            </p>
          </header>

          <div className="kr-grid kr-grid-columns naos-grid-3">
            {comparisons.map((item) => (
              <a
                key={item.slug}
                className="naos-link-cell"
                href={withBase(`comparisons/${item.slug}/`)}
              >
                <span className="naos-link-head">
                  <span className="naos-link-name">{item.name}</span>
                  <ArrowUpRight size={16} aria-hidden="true" />
                </span>
                <span className="naos-link-line">{item.line}</span>
              </a>
            ))}
            <a
              className="naos-link-cell naos-link-cell--wash"
              href={withBase("comparisons/overview/")}
            >
              <span className="naos-link-head">
                <span className="naos-link-name">All comparisons</span>
                <ArrowUpRight size={16} aria-hidden="true" />
              </span>
              <span className="naos-link-line">
                Side-by-side tables and sourced claims — every statement backed by the other
                tool&apos;s own documentation.
              </span>
            </a>
          </div>
        </div>
      </section>

      <section className="kr-band kr-dark naos-closing" aria-label="Get started with Naos">
        <div className="kr-wrap naos-closing-inner">
          <div className="naos-closing-copy">
            <p className="kr-kicker">Start building</p>
            <h2 className="kr-headline">Build components that outlive the framework.</h2>
            <p className="kr-lede">
              If a component should outlive the framework that renders it, author it once in Naos
              and ship it as a native element — instead of rebuilding it for React, Vue, and Angular
              in turn.
            </p>
            <div className="naos-hero-actions">
              <a className="kr-action" href={withBase("guide/getting-started/")}>
                Get started
                <ArrowRight size={16} aria-hidden="true" />
              </a>
              <a className="kr-action kr-action-quiet" href={withBase("showcase/")}>
                Explore showcase apps
              </a>
              <a className="kr-action kr-action-quiet" href={withBase("comparisons/overview/")}>
                Read the comparisons
              </a>
            </div>
          </div>

          <ul className="kr-workshop" aria-label="Sebastian Software">
            <li>
              <a className="kr-workshop-card kr-light" href="https://www.sebastian-software.com/">
                <img
                  className="kr-workshop-logo"
                  src={sebastianSoftwareLogo}
                  width={513}
                  height={100}
                  loading="lazy"
                  decoding="async"
                  alt="Sebastian Software"
                />
                <span>Open-source developer tools and compilers from Mainz, Germany.</span>
              </a>
            </li>
            <li>
              <a className="kr-workshop-card kr-light" href="https://www.sebastian-consulting.com/">
                <img
                  className="kr-workshop-logo"
                  src={sebastianConsultingLogo}
                  width={530}
                  height={100}
                  loading="lazy"
                  decoding="async"
                  alt="Sebastian Consulting"
                />
                <span>Frontend architecture, design systems, and Web Component engineering.</span>
              </a>
            </li>
          </ul>
        </div>
      </section>
    </div>
  )
}
