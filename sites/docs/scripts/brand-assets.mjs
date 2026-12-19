// Writes the site's brand files into public/ before each docs build:
//
// - favicon.ico, apple-touch-icon.png: the Naos icons Kerameikos renders from the mark
// - icon.svg: the small Naos mark on its paper disc, readable on light and dark tabs
// - og-image.png: the 1200×630 social preview card, rendered here from the Naos lockup
//
// Without these files Ardo would emit its own owl icons. The card uses only the
// lockup paths and the Cinzel Hellenic font that Kerameikos ships, and resvg
// loads no system fonts, so the same inputs always render the same image.
//
// Run: node sites/docs/scripts/brand-assets.mjs (the docs dev and build scripts do).

import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises"
import { fileURLToPath } from "node:url"

import { Resvg } from "@resvg/resvg-js"

const publicDir = fileURLToPath(new URL("../public/", import.meta.url))

/** Absolute path of a file that the kerameikos package exports. */
function kerameikos(subpath) {
  return fileURLToPath(import.meta.resolve(`kerameikos/${subpath}`))
}

const COLORS = {
  paper: "#faf9f4",
  parchment: "#f3efe3",
  hair: "#ddd6c6",
  ink: "#0e2a4d",
  ink2: "#3f5471",
  accent: "#866026",
}

/** The lockup's outer <svg> element, placed at x/y and scaled to the given height. */
function placeLockup(svg, { x, y, height }) {
  const viewBox = /viewBox="([^"]+)"/u.exec(svg)?.[1]
  if (viewBox == null) throw new Error("The Naos lockup has no viewBox.")
  const [, , width, viewHeight] = viewBox.split(/\s+/u).map(Number)
  const scaledWidth = (width / viewHeight) * height
  const inner = svg.replace(/^[\s\S]*?<svg[^>]*>/u, "").replace(/<\/svg>\s*$/u, "")
  return `<svg x="${x}" y="${y}" width="${scaledWidth}" height="${height}" viewBox="${viewBox}">${inner}</svg>`
}

function socialCardSvg(lockupSvg) {
  const display = `font-family="Cinzel Hellenic"`
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
  <rect width="1200" height="630" fill="${COLORS.paper}"/>
  ${placeLockup(lockupSvg, { x: 96, y: 72, height: 120 })}
  <text x="96" y="276" ${display} font-size="22" letter-spacing="4.8" fill="${COLORS.accent}">RUST/OXC COMPILER FOR WEB COMPONENTS</text>
  <text ${display} font-size="74" fill="${COLORS.ink}">
    <tspan x="92" y="372">React-like TSX in.</tspan>
    <tspan x="92" y="460">Native elements out.</tspan>
  </text>
  <rect y="528" width="1200" height="102" fill="${COLORS.parchment}"/>
  <rect y="528" width="1200" height="1" fill="${COLORS.hair}"/>
  <text x="96" y="589" ${display} font-size="22" letter-spacing="3" fill="${COLORS.ink2}">naos-ui.dev</text>
  <text x="1104" y="589" ${display} font-size="22" letter-spacing="3" fill="${COLORS.ink2}" text-anchor="end">Part of the Kerameikos family</text>
</svg>`
}

async function renderSocialCard() {
  const lockup = await readFile(kerameikos("marks/naos/lockup.svg"), "utf8")
  const resvg = new Resvg(socialCardSvg(lockup), {
    fitTo: { mode: "width", value: 1200 },
    font: {
      loadSystemFonts: false,
      fontFiles: [kerameikos("fonts/CinzelHellenic-Regular.ttf")],
      defaultFontFamily: "Cinzel Hellenic",
    },
  })
  return resvg.render().asPng()
}

await mkdir(publicDir, { recursive: true })
await Promise.all([
  copyFile(kerameikos("marks/naos/icons/favicon.ico"), `${publicDir}favicon.ico`),
  copyFile(kerameikos("marks/naos/icons/apple-touch-icon.png"), `${publicDir}apple-touch-icon.png`),
  copyFile(kerameikos("marks/naos/mark-small-on-dark.svg"), `${publicDir}icon.svg`),
  renderSocialCard().then((png) => writeFile(`${publicDir}og-image.png`, png)),
])
