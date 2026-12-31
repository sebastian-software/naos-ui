// The home page's own header and footer, from the Kerameikos family components.
// Their stylesheet, kerameikos/ui.css, is loaded by the home route.

import { Footer, GitHubMark, Header, Lockup, Sender, type FooterColumn } from "kerameikos/ui"
import emblem from "kerameikos/marks/naos/mark-on-dark.svg"

import core from "../../../../../packages/core/package.json" with { type: "json" }
import { REPOSITORY, withBase } from "../../site"

const LINKS = [
  { href: withBase("guide/getting-started/"), label: "Guide" },
  { href: withBase("guide/cms/"), label: "CMS" },
  { href: withBase("showcase/"), label: "Showcase" },
  { href: withBase("playground/"), label: "Playground" },
  { href: withBase("comparisons/overview/"), label: "Compare" },
]

const COLUMNS: FooterColumn[] = [
  {
    title: "Product",
    links: [
      { href: withBase("guide/getting-started/"), label: "Get started" },
      { href: withBase("guide/cms/"), label: "Naos in a CMS" },
      { href: withBase("reference/components/"), label: "Components" },
      { href: withBase("showcase/"), label: "Showcase" },
      { href: withBase("playground/"), label: "Playground" },
      { href: withBase("comparisons/overview/"), label: "Comparisons" },
    ],
  },
  {
    title: "Project",
    links: [
      { external: true, href: REPOSITORY, icon: <GitHubMark />, label: "GitHub" },
      { external: true, href: "https://www.npmjs.com/org/naos-ui", label: "npm" },
      { href: withBase("how-it-works/overview/"), label: "How it works" },
      { external: true, href: `${REPOSITORY}/tree/main/docs/adrs`, label: "Decisions" },
      { external: true, href: `${REPOSITORY}/releases`, label: "Releases" },
      {
        external: true,
        href: `${REPOSITORY}/blob/main/LICENSE`,
        label: "License",
        note: "Apache-2.0",
      },
    ],
  },
]

const lockup = (size: "footer" | "header") => (
  <Lockup size={size} name="Naos" label="Naos, home" emblem={emblem} href={withBase("")} />
)

export const homeHeader = (
  <Header
    island="bold"
    navLabel="Naos"
    lockup={lockup("header")}
    links={LINKS}
    github={{ href: REPOSITORY }}
  />
)

export const homeFooter = (
  <>
    <Sender
      statement="Naos is built and maintained by Sebastian Software GmbH. If you'd like help fitting components into a site you already run, Sebastian Consulting is where to ask."
      software={{
        link: { href: "https://oss.sebastian-software.com", label: "Open-source projects" },
      }}
      consulting={{
        link: { href: "https://sebastian-consulting.com/", label: "Work with us" },
        note: "TypeScript, React, Rust, and agentic software development.",
      }}
    />
    <Footer
      lockup={lockup("footer")}
      line="Write TSX, ship native HTML elements."
      family={
        <>
          Naos {core.version}. Part of the{" "}
          <a href="https://kerameikos.design/">Kerameikos product family</a>.
        </>
      }
      columns={COLUMNS}
      copyright={`© ${new Date().getFullYear()} Sebastian Software GmbH, Mainz`}
      legal={[
        { href: "https://sebastian-software.com/imprint", label: "Imprint" },
        { href: "https://sebastian-software.com/privacy-policy", label: "Privacy" },
      ]}
    />
  </>
)
