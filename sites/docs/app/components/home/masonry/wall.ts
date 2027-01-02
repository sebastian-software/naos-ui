// A wall of limestone courses that is laid block by block, each course in the other direction, to a
// line that moves up with it.
//
// The wall stands on y = 0 and grows upward, so everything on it has a negative y.

import { StrungLine } from "./cord"
import { chance, clamp, ease } from "./motion"
import { Plumb } from "./plumb"
import type { Quarry } from "./quarry"

export interface Doorway {
  courses: number
  from: number
  to: number
}

export interface WallPlan {
  /** The height of one course. */
  course: number
  courses: number
  door?: Doorway
  /** Words on one long block that is lowered into the top course last. */
  tag?: string
  width: number
}

/** Where the window is, seen from the ground the wall stands on. */
export interface View {
  bottom: number
  /** How hard the page just sped up or stopped. */
  pull: number
  top: number
}

interface Block {
  /** How high it hangs above its place. */
  lift: number
  part: number
  row: number
  seed: number
  /** How far it is in sight, from 0 to 1. */
  shown: number
  speed: number
  state: "landed" | "moving" | "waiting"
  text?: string
  width: number
  x: number
}

interface Dust {
  age: number
  color: string
  life: number
  right: number
  size: number
  up: number
  x: number
  y: number
}

const JOINT = 1
const GRAVITY = 2300

/** How wide the blocks are: about two and a third times their height, and they fill the width. */
export function unitOf(width: number, course: number): number {
  return width / Math.max(3, Math.round(width / (course * 2.35)))
}

function lay({ course, courses, door, tag, width }: WallPlan): Block[] {
  const unit = unitOf(width, course)
  const blocks: Block[] = []
  let last: Block | undefined

  for (let row = 0; row < courses; row += 1) {
    const start = row % 2 ? -unit / 2 : 0
    const end = row % 2 ? width + unit / 2 : width
    const places: { from: number; text?: string; to: number }[] = []
    const fill = (from: number, to: number) => {
      let x = from
      while (x < to - 1) {
        const next = start + (Math.floor((x - start) / unit + 0.01) + 1) * unit
        places.push({ from: x, to: Math.min(next, to) })
        x = Math.min(next, to)
      }
    }
    if (door && row < door.courses) {
      fill(start, door.from)
      fill(door.to, end)
    } else if (door && row === door.courses) {
      // The lintel rests on both sides of the door.
      const lintel = { from: door.from - unit / 2, to: door.to + unit / 2 }
      fill(start, lintel.from)
      places.push(lintel)
      fill(lintel.to, end)
    } else if (tag && row === courses - 1) {
      const from = start + Math.round((width / 2 - unit - start) / unit) * unit
      fill(start, from)
      places.push({ from, text: tag, to: from + unit * 2 })
      fill(from + unit * 2, end)
    } else {
      fill(start, end)
    }

    const laid = places.map(({ from, text, to }, index) => {
      const face = (row * 3 + index * 5) % 8
      const turned = (row + index) % 3 === 0 ? 1 : 0
      return {
        lift: 0,
        part: index % 2,
        row,
        seed: text ? 7 : face + 8 * turned + 16 * ((row * 7 + index) % 4),
        shown: 0,
        speed: 0,
        state: "waiting" as const,
        text,
        width: to - from,
        x: from,
      }
    })
    if (row % 2) laid.reverse()
    for (const block of laid) {
      if (block.text) last = block
      else blocks.push(block)
    }
  }
  if (last) blocks.push(last)
  return blocks
}

export class Wall {
  readonly #blocks: Block[]
  #dust: Dust[] = []
  /** The line the masons work to. */
  readonly #line = new StrungLine()
  readonly plan: WallPlan
  readonly #plumb = new Plumb(this.#line)
  #quarry: Quarry
  #rest = 0
  readonly unit: number

  constructor(plan: WallPlan, quarry: Quarry) {
    this.plan = plan
    this.#quarry = quarry
    this.unit = unitOf(plan.width, plan.course)
    this.#blocks = lay(plan)
    this.reset()
  }

  /** Where the line is tied, and where on it the bob hangs. */
  string(from: number, to: number, bob: number) {
    Object.assign(this.#line, { from, to })
    this.#plumb.x = bob
    this.#plumb.settle()
  }

  /** Takes the wall down again, so that it is built anew for the next time it is seen. */
  reset() {
    this.#line.span = 0
    this.#dust = []
    this.#rest = 0
    for (const block of this.#blocks) {
      block.state = "waiting"
      block.shown = 0
      block.speed = 0
      block.lift = block.text ? 150 : this.plan.course * 1.7
    }
    this.#line.y = this.#level
    this.#plumb.settle()
  }

  finish() {
    for (const block of this.#blocks) {
      block.state = "landed"
      block.shown = 1
      block.lift = 0
    }
    this.#dust = []
    this.#line.span = 1
    this.#line.y = this.#level
    this.#plumb.settle()
  }

  get #untouched(): boolean {
    return this.#line.span === 0 && this.#blocks[0].state === "waiting"
  }

  get #finished(): boolean {
    return this.#blocks.every((block) => block.state === "landed")
  }

  /** Where the line belongs: at the upper edge of the course that is being laid. */
  get #level(): number {
    const open = this.#blocks.find((block) => block.state === "waiting" && !block.text)
    return -(open ? open.row + 1 : this.plan.courses) * this.plan.course - 2
  }

  /** The courses that are complete on both sides of the door. */
  get complete(): number {
    const open = this.#blocks.find((block) => block.state !== "landed")
    return open ? open.row : this.plan.courses
  }

  /**
   * Lets time pass while the reader has come far enough for `due` (0 to 1) of the blocks. Returns
   * whether there is anything new to see.
   */
  work(seconds: number, view: View, due: number): boolean {
    const { course, courses } = this.plan
    if (view.bottom < -course * courses - 120) {
      // Out of sight again below the window: the next time it is built anew.
      if (this.#untouched) return false
      this.reset()
      return true
    }
    if (view.top > 40) {
      if (this.#finished) return false
      this.finish()
      return true
    }
    const line = this.#line
    const strung = line.step(seconds, view.bottom > -course - 30 || due > 0)
    const laid = this.#lay(seconds, clamp(due))
    const way = this.#level - line.y
    line.y = Math.abs(way) < 0.2 ? this.#level : line.y + way * (1 - Math.exp(-seconds * 14))
    const swung = this.#plumb.step(seconds, view.pull)
    return strung || laid || swung || way !== 0
  }

  #lay(seconds: number, wanted: number): boolean {
    const blocks = this.#blocks
    const due = wanted * blocks.length
    let moving = false
    this.#rest -= seconds
    for (const [index, block] of blocks.entries()) {
      if (block.state === "landed") continue
      if (block.state === "waiting") {
        const before = blocks[index - 1]
        const free = !block.text || (wanted >= 1 && before?.state === "landed")
        if (index >= due || this.#rest > 0 || !free) break
        block.state = "moving"
        this.#rest = clamp(1.2 / blocks.length, 0.02, 0.06)
      }
      moving = true
      block.shown = clamp(block.shown + seconds * (block.text ? 4 : 7))
      if (block.text) {
        // The long block comes down on a rope, and slower the closer it gets.
        block.lift -= Math.max(46, block.lift * 2.1) * seconds
      } else {
        block.speed += GRAVITY * seconds
        block.lift -= block.speed * seconds
      }
      if (block.lift <= 0) {
        block.lift = 0
        block.state = "landed"
        this.#land(block)
      }
    }
    for (const dust of this.#dust) {
      dust.age += seconds / dust.life
      dust.x += dust.right * seconds
      dust.y += dust.up * seconds
      dust.right *= 1 - 3 * seconds
      dust.up = dust.up * (1 - 3 * seconds) - 6 * seconds
    }
    if (this.#dust.length > 0) {
      moving = true
      this.#dust = this.#dust.filter((dust) => dust.age < 1)
    }
    return moving
  }

  #land(block: Block) {
    const { from, string, to } = this.#line
    const middle = block.x + block.width / 2
    string.strike(clamp((middle - from) / (to - from || 1), 0.1, 0.9), block.text ? 7 : 2)
    const grains = block.text ? 26 : 8
    for (let index = 0; index < grains; index += 1) {
      const side = index % 2 ? 1 : -1
      const seed = block.seed + block.x + index * 3.1
      const out = (chance(seed) * block.width) / 4
      this.#dust.push({
        age: 0,
        color: index % 3 ? "#cdb48a" : "#a98b5e",
        life: 0.45 + chance(seed + 2) * 0.6,
        right: side * (12 + chance(seed + 3) * 46),
        size: 1.6 + chance(seed + 7) * 3.4,
        up: -6 - chance(seed + 5) * 26,
        x: middle + side * (block.width / 2 - out),
        y: -block.row * this.plan.course - 2,
      })
    }
  }

  paint(ctx: CanvasRenderingContext2D, density: number, bob: HTMLCanvasElement) {
    const { course } = this.plan
    // What the wall throws on the ground in front of it.
    for (const block of this.#blocks) {
      if (block.row > 0 || block.shown === 0) continue
      const near = block.shown * clamp(1 - block.lift / 90)
      const shade = ctx.createLinearGradient(0, -2, 0, 15)
      shade.addColorStop(0, `rgb(70 46 20 / ${42 * near}%)`)
      shade.addColorStop(1, "rgb(70 46 20 / 0%)")
      ctx.fillStyle = shade
      ctx.fillRect(block.x, -2, block.width, 17)
    }
    for (const block of this.#blocks) {
      if (block.shown === 0) continue
      const y = -(block.row + 1) * course - block.lift
      ctx.globalAlpha = block.shown
      if (block.lift === 0) {
        ctx.fillStyle = "#5f4a2c"
        ctx.fillRect(block.x, y, block.width, course)
      } else {
        const near = clamp(1 - block.lift / 60)
        ctx.fillStyle = `rgb(70 46 20 / ${34 * near * near}%)`
        ctx.fillRect(block.x + 4, -block.row * course - 5, block.width - 8, 5)
        if (block.text) this.#paintRopes(ctx, block, y)
      }
      const width = block.width - JOINT
      const height = course - JOINT
      const { part, seed, text } = block
      const picture = this.#quarry.cut({ height, part, seed, text, width }, density)
      ctx.drawImage(picture, block.x + JOINT / 2, y + JOINT / 2, width, height)
    }
    for (const { age, color, size, x, y } of this.#dust) {
      ctx.globalAlpha = 0.34 * (1 - age) * clamp(age * 10)
      ctx.fillStyle = color
      ctx.beginPath()
      ctx.arc(x, y, size * (1 + age * 2.2), 0, Math.PI * 2)
      ctx.fill()
    }
    ctx.globalAlpha = 1
    this.#line.paint(ctx)
    this.#plumb.paint(ctx, bob)
  }

  #paintRopes(ctx: CanvasRenderingContext2D, { lift, width, x }: Block, y: number) {
    const fade = ctx.createLinearGradient(0, y - 120, 0, y)
    const strong = ease(clamp(lift / 24))
    fade.addColorStop(0, "rgb(124 54 29 / 0%)")
    fade.addColorStop(1, `rgb(124 54 29 / ${90 * strong}%)`)
    ctx.strokeStyle = fade
    ctx.lineWidth = 2.4
    ctx.beginPath()
    for (const place of [0.22, 0.78]) {
      ctx.moveTo(x + width * place, y + 2)
      ctx.lineTo(x + width * (0.5 + (place - 0.5) * 0.25), y - 120)
    }
    ctx.stroke()
  }
}
