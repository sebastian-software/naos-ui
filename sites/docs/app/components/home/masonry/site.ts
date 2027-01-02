// The building site behind the home page: the walls and the door, each with its line and its plumb
// bob, all moved by one loop that runs only while something moves.
//
// Every wall is drawn on a canvas of its own and knows nothing of the page. What it's told is where
// the window is, seen from its ground. Without this script and in print, no wall is there.

import { castBob } from "./cord"
import { Gate } from "./gate"
import { clamp, fitCanvas } from "./motion"
import type { Quarry } from "./quarry"
import { type View, Wall } from "./wall"

interface Standing {
  canvas: HTMLCanvasElement
  density: number
  /** Where its ground is in the page. */
  foot: number
  /** From the canvas's upper edge to the ground. */
  ground: number
  wall: Wall
}

interface Plan {
  gates: Gate[]
  walls: Standing[]
}

/** What stays as it is while the page around it changes, such as when a question is opened. */
type Kept<Built> = Map<HTMLElement, { built: Built; size: string }>

/** What was built for the element, or builds it if its size is another one now. */
function keep<Built>(kept: Kept<Built>, element: HTMLElement, build: () => Built): Built {
  const size = `${element.offsetWidth}x${element.offsetHeight}`
  const known = kept.get(element)
  if (known?.size === size) return known.built
  const built = build()
  kept.set(element, { built, size })
  return built
}

/** Measures a wall's place and lays out its blocks. */
function stand(element: HTMLElement, quarry: Quarry): Standing {
  const canvas = element.querySelector("canvas")!
  const courses = Number(element.dataset.courses)
  const { height, width } = element.getBoundingClientRect()
  const wall = new Wall(
    { course: height / courses, courses, tag: element.dataset.tag, width },
    quarry,
  )
  const near = Number.parseFloat(getComputedStyle(element, "::before").left)
  const [from, to] = element.dataset.plumb === "left" ? [width - near, near] : [near, width - near]
  wall.string(from, to, to + Math.sign(from - to) * (width > 900 ? 44 : 28))
  const ground = height - canvas.offsetTop
  return { canvas, density: fitCanvas(canvas, width, ground + 18), foot: 0, ground, wall }
}

const seen = (root: HTMLElement, mark: string) =>
  [...root.querySelectorAll<HTMLElement>(mark)].filter((element) => element.offsetHeight > 0)

/** What the plan depends on. As long as it stays the same, the page can change around it. */
function outline(root: HTMLElement): string {
  const origin = root.getBoundingClientRect()
  return seen(root, "[data-gate], [data-wall]")
    .map((element) => element.getBoundingClientRect())
    .flatMap(({ height, top, width }) => [top - origin.top, width, height])
    .map(Math.round)
    .join(" ")
}

const castFor = () => castBob(Math.min(3, Math.max(2, devicePixelRatio || 1)))

function paintWall({ canvas, density, ground, wall }: Standing, bob: HTMLCanvasElement) {
  const ctx = canvas.getContext("2d")
  if (!ctx) return
  ctx.setTransform(density, 0, 0, density, 0, 0)
  ctx.clearRect(0, 0, canvas.width, canvas.height)
  ctx.translate(0, ground)
  wall.paint(ctx, density, bob)
}

/** Draws the walls as they are when they're finished, for readers who asked for less motion. */
export function raiseFinished(root: HTMLElement, quarry: Quarry): () => void {
  const bob = castFor()
  let known = ""
  const draw = () => {
    const now = outline(root)
    if (now === known) return
    known = now
    for (const element of seen(root, "[data-wall]")) {
      const standing = stand(element, quarry)
      standing.wall.finish()
      paintWall(standing, bob)
    }
  }
  const sizes = new ResizeObserver(draw)
  sizes.observe(root)
  return () => sizes.disconnect()
}

/** Starts the work. Returns what stops it. */
export function raise(root: HTMLElement, quarry: Quarry): () => void {
  const walls: Kept<Standing> = new Map()
  const gates: Kept<Gate> = new Map()
  const bob = castFor()
  let plan: Plan = { gates: [], walls: [] }
  let known = ""
  let frame = 0
  let before = 0
  let lastY = Number.NaN
  let lastSpeed = 0

  const measure = () => {
    const now = outline(root)
    if (now === known) return
    known = now
    const origin = root.getBoundingClientRect()
    plan = {
      gates: seen(root, "[data-gate]").map((element) => {
        const gate = keep(gates, element, () => new Gate(element, quarry))
        gate.top = element.getBoundingClientRect().top - origin.top
        return gate
      }),
      walls: seen(root, "[data-wall]").map((element) => {
        const standing = keep(walls, element, () => stand(element, quarry))
        standing.foot = element.getBoundingClientRect().bottom - origin.top
        return standing
      }),
    }
    lastY = Number.NaN
  }

  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(tick)
  }

  function tick(time: number) {
    frame = 0
    const seconds = clamp((time - before) / 1000, 0.001, 0.034)
    before = time
    const y = -root.getBoundingClientRect().top
    const first = Number.isNaN(lastY)
    const speed = first ? 0 : (y - lastY) / seconds
    const pull = first ? 0 : speed - lastSpeed
    lastY = y
    lastSpeed = speed
    let busy = speed !== 0

    const from = (foot: number): View => ({ bottom: y + innerHeight - foot, pull, top: y - foot })
    for (const standing of plan.walls) {
      const view = from(standing.foot)
      // The last block is laid when the wall has come up a quarter of the window.
      const due = (view.bottom - innerHeight * 0.05) / (innerHeight * 0.2)
      const moved = standing.wall.work(seconds, view, due)
      if (moved || first) paintWall(standing, bob)
      busy = busy || moved
    }
    for (const gate of plan.gates) {
      if (gate.work(y, seconds, pull) || first) {
        gate.paint(y, bob)
        busy = true
      }
    }
    if (busy) schedule()
  }

  const refresh = () => {
    measure()
    schedule()
  }
  const sizes = new ResizeObserver(refresh)
  sizes.observe(root)
  addEventListener("scroll", schedule, { passive: true })
  addEventListener("resize", refresh)
  refresh()

  return () => {
    cancelAnimationFrame(frame)
    sizes.disconnect()
    removeEventListener("scroll", schedule)
    removeEventListener("resize", refresh)
  }
}
