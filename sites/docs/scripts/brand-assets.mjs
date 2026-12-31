// Writes the site's brand files into public/ before each docs build:
//
// - favicon.ico, apple-touch-icon.png: the Naos icons Kerameikos renders from the mark
// - icon.svg: the small Naos mark on its paper disc, readable on light and dark tabs
// - og-image.png: the 1200×630 social preview card, rendered here from the Naos lockup
//   and the photo that opens the home page
//
// Without these files Ardo would emit its own owl icons. The card uses only
// that photo, the lockup paths and the Cinzel Hellenic font that Kerameikos ships,
// and resvg loads no system fonts, so the same inputs always render the same image.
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
  stone: "#f3eee3",
  ink: "#16242f",
  ink2: "#44515a",
  clay: "#a94b29",
  clayDeep: "#8a3d22",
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

function socialCardSvg(lockupSvg, photo) {
  const display = `font-family="Cinzel Hellenic"`
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
  <rect width="1200" height="630" fill="${COLORS.stone}"/>
  <svg x="690" y="0" width="510" height="630" viewBox="430 0 594 733" preserveAspectRatio="xMidYMid slice">
    <image href="data:image/jpeg;base64,${photo.toString("base64")}" width="1100" height="733"/>
  </svg>
  ${placeLockup(lockupSvg, { x: 72, y: 64, height: 104 })}
  <text ${display} font-size="70" letter-spacing="3">
    <tspan x="70" y="318" fill="${COLORS.ink}">WRITE TSX.</tspan>
    <tspan x="70" y="402" fill="${COLORS.clay}">PLACE A TAG.</tspan>
  </text>
  <rect x="72" y="446" width="92" height="3" fill="${COLORS.clay}"/>
  <text x="72" y="500" ${display} font-size="24" letter-spacing="1" fill="${COLORS.ink2}">React-style components for CMS pages</text>
  <text x="72" y="566" ${display} font-size="22" letter-spacing="2.4" fill="${COLORS.clayDeep}">naos-ui.dev</text>
</svg>`
}

async function renderSocialCard() {
  const lockup = await readFile(kerameikos("marks/naos/lockup.svg"), "utf8")
  const photo = await readFile(`${publicDir}home/photos/fitting-1100.jpg`)
  const resvg = new Resvg(socialCardSvg(lockup, photo), {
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
