// The wall with the door. The stage stays in the window while the wall is finished, and then the
// reader goes through the door into the photo behind it.

import { clamp, ease, fitCanvas, mix } from "./motion"
import type { Quarry } from "./quarry"
import { unitOf, Wall } from "./wall"

/** Where the photo has its own door, and how it is cropped (`object-position` in the stylesheet). */
const PHOTO = { crop: 0.32, door: 0.385, ratio: 3 / 2 }
/** The part of the extra scrolling in which the wall is finished and the bob comes to rest. */
const HOLD = 0.36
/** How thick the wall is, seen from where the reader starts. */
const DEPTH = 0.075

/** How large the wall looks at a depth between 0, its front, and 1, its back. */
const sizeAt = (front: number, depth: number) => 1 / (1 / front + DEPTH * depth)

export class Gate {
  readonly #canvas: HTMLCanvasElement
  #density = 1
  /** The height of the photo that shows in the door, as the wall grows around it. */
  #open = 0
  /** How far the reader had gone when the stage was last drawn. */
  #painted = Number.NaN
  readonly #photo: HTMLElement
  /** The stones at the side of the door, from the front of the wall to its back. */
  readonly #reveal: HTMLCanvasElement
  readonly height: number
  /** How many pixels the stage stays where it is. */
  readonly runway: number
  /** Where the stage begins in the page. */
  top = 0
  readonly #wall: Wall
  readonly width: number

  constructor(element: HTMLElement, quarry: Quarry) {
    const stage = element.querySelector<HTMLElement>(".gate__stage")!
    this.#photo = element.querySelector<HTMLElement>(".gate__photo")!
    this.#canvas = element.querySelector("canvas")!
    this.width = stage.clientWidth
    this.height = stage.clientHeight
    this.runway = element.offsetHeight - this.height

    const { height, width } = this
    const wide = Math.max(width, height * PHOTO.ratio)
    const goal = (width - wide) * PHOTO.crop + wide * PHOTO.door
    const course = height / (width > height ? 11 : 13)
    const unit = unitOf(width, course)
    const across = width > height ? 1.5 : 1
    const from = Math.round((goal / unit - across / 2) * 2) * (unit / 2)
    this.#wall = new Wall(
      {
        course,
        courses: width > height ? 8 : 9,
        door: { courses: 5, from, to: from + across * unit },
        width,
      },
      quarry,
    )
    const edge = Number.parseFloat(getComputedStyle(stage, "::before").left)
    this.#wall.string(edge, width - edge, this.#plumb)
    this.#density = fitCanvas(this.#canvas, width, height, 9_000_000)

    const courses = this.#wall.plan.door!.courses
    this.#reveal = document.createElement("canvas")
    const stones = Array.from({ length: courses }, (_, row) =>
      quarry.cut({ height: course, seed: row * 11 + 1, width: course * 1.6 }, this.#density),
    )
    this.#reveal.width = stones[0].width
    this.#reveal.height = stones[0].height * courses
    const ctx = this.#reveal.getContext("2d")
    stones.forEach((stone, row) => ctx?.drawImage(stone, 0, row * stone.height))
  }

  /** Where the bob hangs: in the door, along its right side. */
  get #plumb(): number {
    return this.#wall.plan.door!.to - 17
  }

  /** The middle of the door. */
  get #middle(): number {
    const { from, to } = this.#wall.plan.door!
    return (from + to) / 2
  }

  /** How far the reader has gone through the door, when the window's upper edge is at `y`. */
  #entered(y: number): number {
    return clamp((y - this.top - this.runway * HOLD) / (this.runway * (1 - HOLD)))
  }

  /** Lets time pass. Returns whether there is anything new to see. */
  work(y: number, seconds: number, pull: number): boolean {
    const past = y - this.top
    // Where the window is for somebody who stands on the stage.
    const top = past - clamp(past, 0, this.runway) - this.height
    const before = innerHeight * 0.45
    const due = (past + before) / (before + this.runway * HOLD * 0.7)
    const moved = this.#wall.work(seconds, { bottom: top + innerHeight, pull, top }, due)

    const { course, door } = this.#wall.plan
    const goal = Math.min(this.#wall.complete, door!.courses) * course
    const rising = this.#open !== goal
    this.#open =
      Math.abs(goal - this.#open) < 0.5 ? goal : mix(this.#open, goal, 1 - Math.exp(-seconds * 12))
    return moved || rising || this.#entered(y) !== this.#painted
  }

  /** Draws the wall and sets the photo behind it. */
  paint(y: number, bob: HTMLCanvasElement) {
    const { height, width } = this
    const middle = this.#middle
    const wall = this.#wall
    const door = wall.plan.door!
    const ctx = this.#canvas.getContext("2d")
    if (!ctx) return
    const way = this.#entered(y)
    this.#painted = way
    const half = (door.to - door.from) / 2
    const tall = door.courses * wall.plan.course

    // So near that nothing but the photo is left, and the bob has gone by as well.
    const beside = Math.max(middle, width - middle)
    const filled = Math.max(beside / half, height / tall) * 1.02
    const nearest = Math.max(
      1 / (1 / filled - DEPTH),
      (width - middle) / (this.#plumb - middle - 16),
    )
    const front = nearest ** ease(way)
    const back = sizeAt(front, 1)

    // The photo comes nearer more slowly than the wall, but always fills the door.
    const least = Math.max((tall * back) / height, (half * back) / Math.min(middle, width - middle))
    const near = Math.min(1, Math.max(0.42 ** (1 - ease(way)), least * 1.03))
    const show = way < 1
    this.#canvas.style.visibility = show ? "" : "hidden"
    const { style } = this.#photo
    style.transformOrigin = `${middle}px ${height}px`
    style.transform = show ? `scale(${near})` : ""
    const side = (half * back) / near
    const edges = [height - (this.#open * back) / near, width - middle - side, 0, middle - side]
    style.clipPath = show ? `inset(${edges.map((edge) => `${edge.toFixed(2)}px`).join(" ")})` : ""
    if (!show) return

    ctx.setTransform(this.#density, 0, 0, this.#density, 0, 0)
    ctx.clearRect(0, 0, width, height)
    this.#paintReveal(ctx, front)
    ctx.translate(middle, height)
    ctx.scale(front, front)
    ctx.translate(-middle, 0)
    wall.paint(ctx, this.#density * 1.5, bob)
  }

  /** The thickness of the wall: the stones on both sides of the door and the lintel's underside. */
  #paintReveal(ctx: CanvasRenderingContext2D, front: number) {
    const { height } = this
    const middle = this.#middle
    const { course, door } = this.#wall.plan
    const high = this.#open
    if (!door || high < 1) return
    const half = (door.to - door.from) / 2
    const back = sizeAt(front, 1)
    const jamb = this.#reveal
    const grain = jamb.height / (door.courses * course)
    const pixel = 1 / this.#density

    if (high >= door.courses * course - 1) {
      // From behind the jambs and the photo, so that no light comes through between them.
      const shade = ctx.createLinearGradient(0, height - high * front, 0, height - high * back)
      shade.addColorStop(0, "hsl(33 38% 19%)")
      shade.addColorStop(1, "hsl(33 38% 11%)")
      ctx.fillStyle = shade
      const upper = height - high * front
      ctx.fillRect(middle - half * front, upper, half * front * 2, high * (front - back) + pixel)
    }

    for (const way of [-1, 1]) {
      const near = middle + way * half * front
      const far = middle + way * half * back
      ctx.save()
      ctx.beginPath()
      ctx.moveTo(near, height - high * front)
      ctx.lineTo(far, height - high * back)
      ctx.lineTo(far, height)
      ctx.lineTo(near, height)
      ctx.closePath()
      ctx.clip()
      // In upright strips two pixels wide, each as far away as its place says.
      const step = pixel * 2
      const from = Math.floor(Math.min(near, far) / step) * step
      for (let x = from; x < Math.max(near, far); x += step) {
        const size = clamp((way * (x + pixel - middle)) / half / front) * front
        const depth = clamp((1 / size - 1 / front) / DEPTH)
        ctx.drawImage(
          jamb,
          Math.min(depth * jamb.width, jamb.width - 1),
          jamb.height - high * grain,
          1,
          high * grain,
          x,
          height - high * size,
          step,
          high * size,
        )
      }
      // The light falls in from the left, so the left side lies in its own shade.
      const shade = ctx.createLinearGradient(near, 0, far, 0)
      shade.addColorStop(0, way < 0 ? "rgb(38 26 12 / 52%)" : "rgb(60 42 18 / 10%)")
      shade.addColorStop(1, way < 0 ? "rgb(38 26 12 / 78%)" : "rgb(60 42 18 / 44%)")
      ctx.fillStyle = shade
      ctx.fillRect(Math.min(near, far), 0, Math.abs(near - far), height)
      ctx.restore()
    }
  }
}
