// The plumb bob that follows the reader down the page, and the course of the cord it hangs from.

import { drawBob, drawCord, drawPin, type StrungLine, TautString, type Tone } from "./cord"
import { clamp, mix, type Point } from "./motion"

/** Where the cord changes sides, along a line strung across the page. */
export interface Crossing {
  from: number
  line: StrungLine
  to: number
}

/** An unbroken stretch of cord, from where it is tied to where it ends. */
export interface Lane {
  crossings: Crossing[]
  end: number
  /** Whether there are pins at its ends, or it comes out from behind something. */
  pinned: { end: boolean; start: boolean }
  start: Point
  /** The cord's color, from a height down to the next. */
  tones: { from: number; tone: Tone }[]
}

interface View {
  bottom: number
  top: number
}

/** The part of the window that the page's header covers. */
const HEADER = 72

export class Plumb {
  #anchor = 0
  #anchorSpeed = 0
  lane: Lane
  /** How many crossings lie above the bob. */
  #passed = 0
  #rail = new TautString()
  #speed = 0
  #swing = 0
  #swingSpeed = 0
  y: number

  constructor(lane: Lane) {
    this.lane = lane
    this.#anchor = lane.start.x
    this.y = lane.start.y
  }

  /** Where the bob hangs: below the last pin it has passed. */
  get #tie(): Point {
    const { crossings, start } = this.lane
    const last = crossings[this.#passed - 1]
    return last ? { x: last.to, y: last.line.y } : start
  }

  /** Puts the bob straight to where it belongs, without a swing. */
  settle(goal: number) {
    const { crossings, end, start } = this.lane
    this.y = clamp(goal, start.y, end)
    this.#passed = crossings.filter(({ line }) => line.y < this.y - 20).length
    this.#anchor = this.#tie.x
    this.#speed = this.#swing = this.#swingSpeed = this.#anchorSpeed = 0
  }

  /**
   * Lets time pass. The bob wants to hang at `goal`, and `pull` is how hard the page just sped up
   * or stopped. It only takes its time to change sides where that shows in `view`. Returns
   * whether it still moves.
   */
  step(seconds: number, goal: number, pull: number, view: View): boolean {
    const { crossings, end, start } = this.lane
    let wanted = clamp(goal, start.y, end)
    if (Math.abs(this.y - wanted) > innerHeight * 1.5) this.settle(goal)

    let side = this.#tie.x
    const shows = ({ line }: Crossing) =>
      line.y > view.top + HEADER && line.y < view.bottom && this.y < view.bottom
    const next = crossings[this.#passed]
    const last = crossings[this.#passed - 1]
    if (next && next.line.span === 1 && this.y > next.line.y + 24) {
      // Past the next line: the cord runs along it to the other side and takes the bob with it.
      this.#passed += 1
      this.#anchor = shows(next) ? next.from : next.to
      this.#anchorSpeed = 0
      side = next.to
      next.line.string.strike(0.2, 6)
    } else if (last && wanted < last.line.y + 20) {
      // Back up: first to the side it came from, then past the line.
      if (!shows(last) || Math.abs(this.#anchor - last.from) < 3) {
        this.#passed -= 1
        this.#anchorSpeed = 0
        side = this.#tie.x
        this.#anchor = side
      } else {
        side = last.from
        wanted = last.line.y + 46
      }
    }

    this.#speed += (-150 * (this.y - wanted) - 19 * this.#speed) * seconds
    this.y += this.#speed * seconds
    // The further the cord already hangs down, the quicker it goes over, out of the reader's way.
    const haste = 1 + clamp((this.y - this.#tie.y - 120) / 300)
    this.#anchorSpeed +=
      (-52 * haste ** 2 * (this.#anchor - side) - 13.5 * haste * this.#anchorSpeed) * seconds
    const slid = this.#anchorSpeed * seconds
    this.#anchor += slid
    // The bob stays behind where its cord goes, and swings on when that stops.
    const jolt = clamp(pull, -2600, 2600)
    this.#swingSpeed += (-34 * this.#swing - 1.5 * this.#swingSpeed) * seconds + jolt * 0.055
    this.#swingSpeed -= clamp(slid, -14, 14) * 2
    this.#swing += this.#swingSpeed * seconds
    if (Math.abs(this.#anchor - side) < 30) this.#keepClear()
    if (Math.abs(pull) > 240) this.#rail.strike(0.37, clamp(pull, -2400, 2400) * 0.0007)

    const shaking = this.#rail.step(seconds)
    const motion = [
      this.#swing,
      this.#swingSpeed,
      this.#speed,
      this.#anchorSpeed,
      this.#anchor - side,
      this.y - wanted,
    ]
    return shaking || motion.reduce((sum, value) => sum + Math.abs(value), 0) > 0.8
  }

  /** The bob knocks against the window's edge on one side and keeps off the text on the other. */
  #keepClear() {
    const room = this.#anchor - 10
    const beyond = document.documentElement.clientWidth - this.#anchor - 10
    const gap = innerWidth > 900 ? 46 : 30
    const left = -Math.min(room, gap)
    const right = Math.min(beyond, gap)
    if (this.#swing < left) {
      this.#swing = left
      this.#swingSpeed *= -0.35
    } else if (this.#swing > right) {
      this.#swing = right
      this.#swingSpeed *= -0.35
    }
  }

  knock(force: number) {
    this.#rail.strike(0.8, force)
  }

  /** Draws the cord as far as it is paid out, and the bob at its end. */
  paint(ctx: CanvasRenderingContext2D, bob: HTMLCanvasElement, width: number, view: View) {
    const { crossings, pinned, start, tones } = this.lane
    const passed = crossings.slice(0, this.#passed)
    // Down the page, and along the lines the cord has passed, as far as it has come on the last one.
    const taut: Point[] = [start]
    for (const [index, { from, line, to }] of passed.entries()) {
      const until = index === passed.length - 1 ? this.#anchor : to
      for (let step = 0; step <= 24; step += 1) {
        const x = mix(from, until, step / 24)
        taut.push({ x, y: line.heightAt(x) })
      }
    }
    const tie = taut[taut.length - 1]
    const loose = Array.from({ length: 25 }, (_, index) => {
      const t = index / 24
      const bend = Math.sin(t * Math.PI) * this.#swingSpeed * 0.02
      const shake = this.#rail.at(t) * 0.6 * (1 - t)
      return {
        x: this.#anchor + this.#swing * t ** 1.25 + bend + shake,
        y: tie.y + (this.y - tie.y) * t,
      }
    })
    const points = [...taut, ...loose.slice(1)]

    tones.forEach(({ from, tone }, index) => {
      const top = Math.max(view.top, index ? from : Number.NEGATIVE_INFINITY)
      const bottom = Math.min(view.bottom, tones[index + 1]?.from ?? Number.POSITIVE_INFINITY)
      if (bottom <= top) return
      ctx.save()
      ctx.beginPath()
      ctx.rect(0, top, width, bottom - top)
      ctx.clip()
      drawCord(ctx, points, tone, { bottom, top })
      if (index === 0 && pinned.start) drawPin(ctx, start, tone)
      for (const { from: side, line, to } of passed) {
        drawPin(ctx, { x: side, y: line.y }, tone)
        drawPin(ctx, { x: to, y: line.heightAt(to) }, tone)
      }
      ctx.restore()
    })
    const away = Math.max(60, this.y - tie.y)
    const angle = -Math.atan2(this.#swing * 1.25, away) - this.#swingSpeed * 0.0008
    if (this.y > view.top - 60 && this.y < view.bottom + 60) {
      drawBob(ctx, bob, { x: this.#anchor + this.#swing, y: this.y }, angle)
    }
  }
}
