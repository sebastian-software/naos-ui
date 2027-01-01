// Cuts limestone blocks to size. The faces come from the page's own photo of the first two courses
// (public/home/stones.avif); each block gets its own chipped edges here.

import { chance } from "./motion"

/** How the faces lie in the picture. */
const FACES = { across: 2, count: 8, height: 168, width: 360 }

/** How much of a face fades into the next one on a long block. */
const SEAM = 0.2

/** Up to this many times its length, one face is enough: it's enlarged a little instead. */
const STRETCH = 1.35

export interface Cut {
  height: number
  /** Which part of a face a narrower block takes, from 0 (left) to 1 (right). */
  part?: number
  /** Picks the face and its edges. */
  seed: number
  text?: string
  width: number
}

/** The outline of a dressed block: straight, with a little broken off here and there. */
function outline(width: number, height: number, seed: number): Path2D {
  const path = new Path2D()
  const corners = [0, 1, 2, 3].map((index) => 1 + chance(seed + index) * 1.9)
  let count = 0
  const chip = () => {
    count += 1
    const deep = chance(seed * 3.7 + count)
    return 0.3 + deep * 0.45 + (deep > 0.9 ? 1.3 : 0)
  }
  const points: [number, number][] = []
  const side = (
    length: number,
    place: (along: number, in_: number) => [number, number],
    a: number,
    b: number,
  ) => {
    const steps = Math.max(3, Math.round(length / 13))
    for (let step = 0; step <= steps; step += 1) {
      points.push(place(a + ((length - a - b) * step) / steps, chip()))
    }
  }
  side(width, (along, in_) => [along, in_], corners[0], corners[1])
  side(height, (along, in_) => [width - in_, along], corners[1], corners[2])
  side(width, (along, in_) => [width - along, height - in_], corners[2], corners[3])
  side(height, (along, in_) => [in_, height - along], corners[3], corners[0])
  for (const [x, y] of points) path.lineTo(x, y)
  path.closePath()
  return path
}

/** Letters cut into the stone: dark in the cut, light on its lower edge. */
function engrave(ctx: CanvasRenderingContext2D, text: string, width: number, height: number) {
  const family = getComputedStyle(document.documentElement).getPropertyValue("--kr-font-code")
  const font = (size: number) => `600 ${size}px ${family || "monospace"}`
  ctx.font = font(20)
  const size = Math.min(height * 0.34, (20 * (width - 26)) / ctx.measureText(text).width)
  ctx.font = font(size)
  ctx.textAlign = "center"
  ctx.textBaseline = "middle"
  const x = width / 2
  const y = height * 0.52
  ctx.fillStyle = "rgb(255 249 232 / 85%)"
  ctx.fillText(text, x + 0.7, y + 0.9)
  ctx.fillStyle = "#57401f"
  ctx.fillText(text, x, y)
}

export class Quarry {
  #faces: ImageBitmap
  #cut = new Map<string, HTMLCanvasElement>()

  constructor(faces: ImageBitmap) {
    this.#faces = faces
  }

  static async open(url: string): Promise<Quarry> {
    const faces = new Image()
    faces.src = url
    await faces.decode()
    // As a bitmap it stays decoded, and cutting the first block of a wall isn't a hitch.
    return new Quarry(await createImageBitmap(faces))
  }

  /** A block as a picture, `density` pixels per CSS pixel. */
  cut({ height, part = 0, seed, text, width }: Cut, density: number): HTMLCanvasElement {
    const key = [width, height, part, seed, density, text].join("/")
    const known = this.#cut.get(key)
    if (known) return known

    const block = document.createElement("canvas")
    block.width = Math.ceil(width * density)
    block.height = Math.ceil(height * density)
    this.#cut.set(key, block)
    const ctx = block.getContext("2d")
    if (!ctx) return block
    ctx.scale(density, density)
    const edge = outline(width, height, seed)
    ctx.save()
    ctx.clip(edge)

    // Every other block is turned round, so that the eight faces don't repeat early.
    ctx.save()
    if (Math.floor(seed / FACES.count) % 2) {
      ctx.translate(width, height)
      ctx.scale(-1, -1)
    }
    this.#dress(ctx, { height, part, seed, width })
    ctx.restore()

    const tone = chance(seed + 40) - 0.5
    ctx.fillStyle =
      tone > 0 ? `rgb(255 248 230 / ${tone * 34}%)` : `rgb(120 84 40 / ${-tone * 24}%)`
    ctx.fillRect(0, 0, width, height)
    const fall = ctx.createLinearGradient(0, 0, width * 0.12, height)
    fall.addColorStop(0, "rgb(255 250 235 / 16%)")
    fall.addColorStop(1, "rgb(92 62 26 / 20%)")
    ctx.fillStyle = fall
    ctx.fillRect(0, 0, width, height)
    if (text) engrave(ctx, text, width, height)

    // Light on the upper and left edge, shade on the lower and right one.
    for (const [shift, color, line] of [
      [-1.2, "rgb(96 66 30 / 26%)", 4],
      [-0.4, "rgb(70 44 16 / 40%)", 1.3],
      [0.7, "rgb(255 251 238 / 46%)", 1.5],
    ] as const) {
      ctx.save()
      ctx.translate(shift * 0.8, shift)
      ctx.strokeStyle = color
      ctx.lineWidth = line
      ctx.stroke(edge)
      ctx.restore()
    }
    ctx.restore()
    return block
  }

  /** Puts the face on. A long block takes several, each fading into the next, at their own grain. */
  #dress(ctx: CanvasRenderingContext2D, { height, part = 0, seed, width }: Cut) {
    const scale = height / FACES.height
    const length = FACES.width * scale
    const pieces = width > length * STRETCH ? Math.ceil((width / length - SEAM) / (1 - SEAM)) : 1
    const pitch = pieces > 1 ? (width - length) / (pieces - 1) : 0
    for (let piece = pieces - 1; piece >= 0; piece -= 1) {
      const face = (Math.floor(seed) + piece * 3) % FACES.count
      const left = (face % FACES.across) * FACES.width
      const top = Math.floor(face / FACES.across) * FACES.height
      if (pieces === 1) {
        const wide = Math.min(FACES.width, width / scale)
        const high = (wide * height) / width
        const from = left + (FACES.width - wide) * part
        const down = top + (FACES.height - high) / 2
        ctx.drawImage(this.#faces, from, down, wide, high, 0, 0, width, height)
      } else {
        const faded = document.createElement("canvas")
        faded.width = FACES.width
        faded.height = FACES.height
        const soft = faded.getContext("2d")
        if (!soft) return
        soft.drawImage(this.#faces, -left, -top)
        if (piece < pieces - 1) {
          const end = soft.createLinearGradient(FACES.width * (1 - SEAM), 0, FACES.width, 0)
          end.addColorStop(0, "#000")
          end.addColorStop(1, "transparent")
          soft.globalCompositeOperation = "destination-in"
          soft.fillStyle = end
          soft.fillRect(0, 0, FACES.width, FACES.height)
        }
        ctx.drawImage(faded, piece * pitch, 0, length, height)
      }
    }
  }
}
