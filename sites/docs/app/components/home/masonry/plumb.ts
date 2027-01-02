// The plumb bob on the masons' line. It goes along when the line is pulled across the page, swings
// out, and hangs down to the foot of the wall while the line moves up with every course.
//
// Like its wall, it knows no page: y = 0 is the ground the wall stands on.

import { drawBob, drawCord, type StrungLine, TautString } from "./cord"
import { clamp, type Point } from "./motion"

/** Where the bob hangs, so that its tip stays just above the ground. */
const GROUND = -44
/** The shortest piece of cord between the line and the bob. */
const SHORT = 6

export class Plumb {
  /** How far the cord leans, in radians. */
  #lean = 0
  #leanSpeed = 0
  #length = SHORT
  readonly #line: StrungLine
  #payout = 0
  readonly #shake = new TautString()
  #tied = Number.NaN
  /** Where on the line it hangs. */
  x = 0

  constructor(line: StrungLine) {
    this.#line = line
  }

  /** Where it's tied: at the end of the line on the way across, and then where it belongs. */
  get #tie(): Point {
    const { end, from, to } = this.#line
    const x = to > from ? Math.min(end, this.x) : Math.max(end, this.x)
    return { x, y: this.#line.heightAt(x) }
  }

  /** Lets it hang still. */
  settle() {
    const { x, y } = this.#tie
    this.#tied = x
    this.#length = Math.max(SHORT, GROUND - y)
    this.#lean = this.#leanSpeed = this.#payout = 0
  }

  /**
   * Lets time pass. `pull` is how hard the page just sped up or stopped. Returns whether it still
   * moves.
   */
  step(seconds: number, pull: number): boolean {
    if (this.#line.span === 0) {
      this.settle()
      return false
    }
    const { x, y } = this.#tie
    const wanted = Math.max(SHORT, GROUND - y)
    this.#payout += (-150 * (this.#length - wanted) - 19 * this.#payout) * seconds
    this.#length += this.#payout * seconds

    // A short cord swings fast, and slower as the wall grows and the cord with it.
    const reach = this.#length + 54
    const slid = clamp(x - this.#tied, -14, 14)
    this.#tied = x
    this.#leanSpeed += (-(6400 / reach) * Math.sin(this.#lean) - 1.5 * this.#leanSpeed) * seconds
    this.#leanSpeed += (clamp(pull, -2600, 2600) * 0.05 - slid * 1.1) / reach
    this.#lean = clamp(this.#lean + this.#leanSpeed * seconds, -0.85, 0.85)
    if (Math.abs(pull) > 240) this.#shake.strike(0.37, clamp(pull, -2400, 2400) * 0.0007)

    const shaking = this.#shake.step(seconds)
    const motion =
      (Math.abs(this.#lean) + Math.abs(this.#leanSpeed) / 6) * reach +
      Math.abs(this.#length - wanted) +
      Math.abs(this.#payout)
    return shaking || motion > 0.8
  }

  paint(ctx: CanvasRenderingContext2D, bob: HTMLCanvasElement) {
    const { span } = this.#line
    if (span === 0) return
    const tie = this.#tie
    const right = Math.sin(this.#lean)
    const down = Math.cos(this.#lean)
    const points = Array.from({ length: 17 }, (_, index) => {
      const t = index / 16
      const off = this.#shake.at(t) * 0.6 * Math.min(1, this.#length / 120)
      return {
        x: tie.x + right * this.#length * t + off,
        y: tie.y + down * this.#length * t,
      }
    })
    ctx.save()
    ctx.globalAlpha = clamp(span * 5)
    drawCord(ctx, points)
    drawBob(ctx, bob, points[16], -this.#lean * 1.15)
    ctx.restore()
  }
}
