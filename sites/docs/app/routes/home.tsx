import "kerameikos/ui.css"
import "../components/home/home.css"

import { FONT_HOST } from "kerameikos/ui"
import type { ArdoMetaDescriptor } from "ardo/runtime"
import config from "virtual:ardo/config"

import { BuildingSite, Wall } from "../components/home/BuildingSite"
import { Close, Why } from "../components/home/Close"
import { FirstHalf, Opening } from "../components/home/FirstHalf"
import { SecondHalf } from "../components/home/SecondHalf"
import { withBase } from "../site"

export const handle = { layout: "bare" }

const HOME_TITLE = "Naos: React-style components for classic CMS pages"
const HOME_DESCRIPTION =
  "Write TSX, place a tag. Naos compiles typed components into native HTML elements that editors use in WordPress, TYPO3, Drupal, Shopify, or any HTML page, without a framework to download."

/** The home page is a TSX route, so it states the tags Ardo writes for Markdown pages itself. */
export function meta(): ArdoMetaDescriptor[] {
  const siteUrl = config.siteUrl ?? ""
  const url = new URL(withBase(""), siteUrl).href
  const image = new URL(withBase("og-image.png"), siteUrl).href
  return [
    { title: HOME_TITLE },
    { name: "description", content: HOME_DESCRIPTION },
    { tagName: "link", rel: "canonical", href: url },
    // Elena, the voice face of the Kerameikos family, comes from the Sebastian Software asset host.
    { tagName: "link", rel: "preconnect", href: FONT_HOST, crossOrigin: "anonymous" },
    { property: "og:type", content: "website" },
    { property: "og:site_name", content: "Naos" },
    { property: "og:title", content: HOME_TITLE },
    { property: "og:description", content: HOME_DESCRIPTION },
    { property: "og:url", content: url },
    { property: "og:image", content: image },
    { property: "og:image:width", content: "1200" },
    { property: "og:image:height", content: "630" },
    { property: "og:image:alt", content: "Naos mark and the line: Write TSX. Place a tag." },
    { name: "twitter:card", content: "summary_large_image" },
    { name: "twitter:title", content: HOME_TITLE },
    { name: "twitter:description", content: HOME_DESCRIPTION },
    { name: "twitter:image", content: image },
  ]
}

/*
 * One component, followed: from the file it's written in, through the compiler, onto a page that
 * belongs to a CMS, to the visitor who uses it, and then through what a team asks before it builds
 * on Naos. The page reads completely without script.
 */
export default function Home() {
  return (
    <BuildingSite>
      <Opening />
      <FirstHalf />
      <SecondHalf />
      <Wall courses={3} plumb="right" tag="<acme-wall-calculator>" />
      <Close />
      <Why />
    </BuildingSite>
  )
}
