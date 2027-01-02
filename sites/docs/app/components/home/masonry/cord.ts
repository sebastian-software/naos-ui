// The mason's cord and the plumb bob: how they swing and how they're drawn.

import { clamp, type Point } from "./motion"

export interface Tone {
  body: string
  pin: [string, string, string]
  shadow: string
  strand: string
}

export const CLAY: Tone = {
  body: "#bb5630",
  pin: ["#e39a72", "#a94b29", "#6d2e17"],
  shadow: "rgb(60 36 14 / 22%)",
  strand: "#7c361d",
}

/** The cord on a colored ground. */
export const LIGHT: Tone = {
  body: "#f3b793",
  pin: ["#fff1e2", "#f3b793", "#c07a52"],
  shadow: "rgb(20 10 4 / 30%)",
  strand: "#c9835b",
}

/** A taut string: its first tones, struck somewhere and dying away. */
export class TautString {
  #away = [0, 0, 0, 0]
  #speed = [0, 0, 0, 0]

  /** Strikes the string at a place between 0 and 1. */
  strike(place: number, force: number) {
    for (let tone = 0; tone < 4; tone += 1) {
      this.#speed[tone] += force * Math.sin((tone + 1) * Math.PI * place) * 62
    }
  }

  /** Lets time pass. Returns whether the string still moves enough to see. */
  step(seconds: number): boolean {
    let sum = 0
    // The highest tone is fast. In larger steps, as on a slow device, its swing would grow and grow.
    const turns = Math.ceil(seconds / 0.004)
    const part = seconds / turns
    for (let tone = 0; tone < 4; tone += 1) {
      const rate = 62 * (tone + 1) ** 0.8
      for (let turn = 0; turn < turns; turn += 1) {
        this.#speed[tone] +=
          (-rate * rate * this.#away[tone] - (5 + tone * 4) * this.#speed[tone]) * part
        this.#away[tone] += this.#speed[tone] * part
      }
      sum += Math.abs(this.#away[tone])
    }
    return sum > 0.05
  }

  /** How far the string is off its straight line at a place between 0 and 1. */
  at(place: number): number {
    return this.#away.reduce(
      (sum, away, tone) => sum + away * Math.sin((tone + 1) * Math.PI * place),
      0,
    )
  }
}

/** A line strung across the page. The masons lay the next course to it. */
export class StrungLine {
  from = 0
  /** How far it has been pulled across, from 0 to 1. */
  span = 0
  readonly string = new TautString()
  to = 0
  y = 0

  step(seconds: number, wanted: boolean): boolean {
    const goal = wanted ? 1 : 0
    let moving = this.string.step(seconds)
    if (this.span !== goal) {
      const before = this.span
      this.span = clamp(before + Math.sign(goal - before) * seconds * 3.2)
      if (before < 1 && this.span === 1) this.string.strike(0.42, 9)
      moving = true
    }
    return moving
  }

  points(): Point[] {
    const pulled = 1 - (1 - this.span) ** 2
    return Array.from({ length: 49 }, (_, index) => {
      const t = index / 48
      const x = this.from + (this.to - this.from) * t * pulled
      const sag = Math.sin(t * Math.PI) * 18 * (1 - pulled)
      return { x, y: this.span === 1 ? this.heightAt(x) : this.y + sag }
    })
  }

  /** Where the strung line is at `x`, as it still trembles. */
  heightAt(x: number): number {
    return this.y + this.string.at((x - this.from) / (this.to - this.from || 1))
  }
}

/** A cord through the points: its shadow, its body, and the turns of its strands. */
export function drawCord(
  ctx: CanvasRenderingContext2D,
  points: Point[],
  tone: Tone,
  { bottom, top, width = 3 }: { bottom: number; top: number; width?: number },
) {
  if (points.length < 2) return
  ctx.lineCap = "butt"
  ctx.lineJoin = "round"
  ctx.lineWidth = width
  for (const [right, down, color] of [
    [2, 2.5, tone.shadow],
    [0, 0, tone.body],
  ] as const) {
    ctx.beginPath()
    points.forEach(({ x, y }, index) => {
      if (index) ctx.lineTo(x + right, y + down)
      else ctx.moveTo(x + right, y + down)
    })
    ctx.strokeStyle = color
    ctx.stroke()
  }

  const half = width / 2
  const pitch = 4.4
  let next = 2
  ctx.beginPath()
  for (let index = 1; index < points.length; index += 1) {
    const a = points[index - 1]
    const b = points[index]
    const length = Math.hypot(b.x - a.x, b.y - a.y)
    if (length === 0) continue
    const right = (b.x - a.x) / length
    const down = (b.y - a.y) / length
    let along = next
    // Nothing to draw where the cord is out of sight.
    if (down > 0 && a.y + along * down < top) {
      along += Math.ceil((top - a.y - along * down) / down / pitch) * pitch
    }
    const end = down > 0 ? Math.min(length, (bottom - a.y) / down) : length
    for (; along < end; along += pitch) {
      const x = a.x + right * along
      const y = a.y + down * along
      ctx.moveTo(x - down * half - right * 1.3, y + right * half - down * 1.3)
      ctx.lineTo(x + down * half + right * 1.3, y - right * half + down * 1.3)
    }
    next = along < length ? 2 : (along - length) % pitch
  }
  ctx.lineWidth = 1.25
  ctx.strokeStyle = tone.strand
  ctx.stroke()
}

export function drawPin(ctx: CanvasRenderingContext2D, { x, y }: Point, tone: Tone) {
  ctx.fillStyle = tone.shadow
  ctx.beginPath()
  ctx.arc(x + 1.6, y + 2.2, 5.4, 0, Math.PI * 2)
  ctx.fill()
  const round = ctx.createRadialGradient(x - 1.6, y - 1.8, 0.5, x, y, 5.4)
  tone.pin.forEach((color, index) => round.addColorStop(index / 2, color))
  ctx.fillStyle = round
  ctx.beginPath()
  ctx.arc(x, y, 5.2, 0, Math.PI * 2)
  ctx.fill()
}

const BOB =
  "M-2.6 -4h5.2v5h3.2c3.4 1 4.4 4 4.2 8.4c-.2 8 -4 15 -7.4 21.6l-2.6 7.6l-2.6 -7.6c-3.4 -6.6 -7.2 -13.6 -7.4 -21.6c-.2 -4.4 .8 -7.4 4.2 -8.4h3.2z"
const BOB_BOX = { height: 72, left: 24, top: 12, width: 60 }

/** The brass bob with its steel tip, drawn once and kept, as its shadow is slow to draw. */
export function castBob(density: number): HTMLCanvasElement {
  const canvas = document.createElement("canvas")
  canvas.width = BOB_BOX.width * density
  canvas.height = BOB_BOX.height * density
  const ctx = canvas.getContext("2d")
  if (!ctx) return canvas
  ctx.scale(density, density)
  ctx.translate(BOB_BOX.left, BOB_BOX.top)
  const shape = new Path2D(BOB)
  const round = (left: number, right: number, stops: [number, string][]) => {
    const fill = ctx.createLinearGradient(left, 0, right, 0)
    for (const [place, color] of stops) fill.addColorStop(place, color)
    return fill
  }
  ctx.fillStyle = round(-10, 10, [
    [0, "#4b3210"],
    [0.2, "#9c7027"],
    [0.38, "#f6dc97"],
    [0.5, "#d7a548"],
    [0.75, "#96681f"],
    [1, "#3f290c"],
  ])
  ctx.shadowColor = "rgb(60 36 14 / 42%)"
  ctx.shadowBlur = 7 * density
  ctx.shadowOffsetX = 6 * density
  ctx.shadowOffsetY = 7 * density
  ctx.fill(shape)
  ctx.shadowColor = "transparent"
  ctx.clip(shape)
  ctx.fillStyle = "rgb(50 30 6 / 50%)"
  ctx.fillRect(-12, 7.4, 24, 1.3)
  ctx.fillRect(-12, 10.6, 24, 0.9)
  ctx.fillStyle = round(-5, 5, [
    [0, "#4a4e52"],
    [0.4, "#dfe3e4"],
    [1, "#3a3e42"],
  ])
  ctx.fillRect(-12, 31, 24, 10)
  return canvas
}

export function drawBob(
  ctx: CanvasRenderingContext2D,
  bob: HTMLCanvasElement,
  { x, y }: Point,
  angle: number,
) {
  ctx.save()
  ctx.translate(x, y + 3)
  ctx.rotate(angle)
  ctx.drawImage(bob, -BOB_BOX.left, -BOB_BOX.top, BOB_BOX.width, BOB_BOX.height)
  ctx.restore()
}
