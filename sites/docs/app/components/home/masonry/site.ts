// The building site behind the home page: cords, walls, the door and the plumb bob, all moved by
// one loop that runs only while something moves.
//
// The course of the cord is read from the page. Every element with `data-cord` is a piece of it, and
// the stylesheet's own cord gives its place: the ::before of a straight piece, the ::before and
// ::after of a change of sides. Without this script, with reduced motion and in print, the
// stylesheet's cord is what shows.

import { castBob, CLAY, drawCord, drawPin, LIGHT, StrungLine } from "./cord"
import { Gate } from "./gate"
import { clamp, fitCanvas } from "./motion"
import { type Lane, Plumb } from "./plumb"
import type { Quarry } from "./quarry"
import { Wall } from "./wall"

/** How far down the window the bob hangs. */
export const FRONT = 0.6

interface Standing {
  canvas: HTMLCanvasElement
  density: number
  /** Where it stands in the page. */
  foot: number
  /** The room above the wall the blocks fall through. */
  room: number
  top: number
  wall: Wall
}

/** What stays as it is while the page around it changes, such as when a question is opened. */
interface Kept {
  gates: Map<HTMLElement, { gate: Gate; size: string }>
  walls: Map<HTMLElement, { size: string; standing: Standing }>
}

interface Plan {
  gate: Gate | null
  lanes: Plumb[]
  /** Lines strung where the cord changes sides without a wall. */
  lines: { line: StrungLine; light: boolean }[]
  walls: Standing[]
  width: number
}

const markOf = (element: HTMLElement, mark: "::after" | "::before", origin: DOMRect) => {
  const rect = element.getBoundingClientRect()
  const style = getComputedStyle(element, mark)
  return {
    x: rect.left - origin.left + Number.parseFloat(style.left) + 1.5,
    y: rect.top - origin.top + (Number.parseFloat(style.top) || 0),
  }
}

const sizeOf = (element: HTMLElement) => `${element.offsetWidth}x${element.offsetHeight}`

/** Measures a wall's place and lays out its blocks, or moves the wall that is there already. */
function stand(element: HTMLElement, origin: DOMRect, quarry: Quarry, kept?: Kept): Standing {
  const rect = element.getBoundingClientRect()
  const foot = rect.bottom - origin.top
  const size = sizeOf(element)
  const known = kept?.walls.get(element)
  if (known?.size === size) {
    const { standing } = known
    standing.wall.line.y += foot - standing.foot
    standing.foot = foot
    standing.top = foot - rect.height
    return standing
  }
  const canvas = element.querySelector("canvas")!
  const courses = Number(element.dataset.courses)
  const wall = new Wall(
    { course: rect.height / courses, courses, tag: element.dataset.tag, width: rect.width },
    quarry,
  )
  wall.line.from = markOf(element, "::before", origin).x
  wall.line.to = markOf(element, "::after", origin).x
  const room = -canvas.offsetTop
  const density = fitCanvas(canvas, rect.width, rect.height + room + 18)
  const standing = { canvas, density, foot, room, top: foot - rect.height, wall }
  kept?.walls.set(element, { size, standing })
  return standing
}

function survey(root: HTMLElement, quarry: Quarry, kept: Kept): Plan {
  const origin = root.getBoundingClientRect()
  const standing = new Map<Element, Standing>()
  for (const element of root.querySelectorAll<HTMLElement>("[data-wall]")) {
    if (element.offsetHeight > 0) standing.set(element, stand(element, origin, quarry, kept))
  }
  const plan: Plan = {
    gate: null,
    lanes: [],
    lines: [],
    walls: [...standing.values()],
    width: origin.width,
  }

  let lane: Lane | null = null
  const lanes: Lane[] = []
  for (const element of root.querySelectorAll<HTMLElement>("[data-cord]")) {
    const rect = element.getBoundingClientRect()
    if (rect.height === 0) continue
    const top = rect.top - origin.top
    const light = getComputedStyle(element).getPropertyValue("--cord-tone").trim() === "light"
    const start = markOf(element, "::before", origin)
    const kind = element.dataset.cord
    if (!lane || (kind !== "gate" && Math.abs(lane.end - top) > 6)) {
      lane = {
        crossings: [],
        end: top,
        pinned: { end: false, start: kind === "run" },
        start: { x: start.x, y: top },
        tones: [],
      }
      lanes.push(lane)
    }
    const tone = light ? LIGHT : CLAY
    if (lane.tones.at(-1)?.tone !== tone) lane.tones.push({ from: top, tone })
    lane.end = top + rect.height

    if (kind === "turn") {
      const end = markOf(element, "::after", origin)
      const wall = standing.get(element.parentElement?.querySelector("[data-wall]") ?? element)
      let line = wall?.wall.line
      if (!line) {
        line = new StrungLine()
        Object.assign(line, { from: start.x, to: end.x, y: start.y })
        plan.lines.push({ light, line })
      }
      lane.crossings.push({ from: start.x, line, to: end.x })
    }
    if (kind === "gate") {
      const size = sizeOf(element)
      const known = kept.gates.get(element)
      const gate = known?.size === size ? known.gate : new Gate(element, quarry)
      const { line } = gate.wall
      line.y += top - gate.top
      gate.top = top
      kept.gates.set(element, { gate, size })
      plan.gate = gate
      const from = lane.crossings.at(-1)?.to ?? lane.start.x
      Object.assign(line, { from, to: origin.width - from })
      lane.crossings.push({ from, line, to: gate.plumb })
      lane.end = gate.foot
      lane = null
    }
  }
  for (const piece of lanes) {
    piece.end -= 44
    plan.lanes.push(new Plumb(piece))
  }
  return plan
}

/** What the plan depends on. As long as it stays the same, the page can change around it. */
function outline(root: HTMLElement): string {
  const origin = root.getBoundingClientRect()
  return [...root.querySelectorAll("[data-cord], [data-wall]")]
    .map((element) => element.getBoundingClientRect())
    .flatMap((rect) => [rect.left - origin.left, rect.top - origin.top, rect.width, rect.height])
    .map(Math.round)
    .join(" ")
}

/** Draws the walls as they are when they're finished, for readers who asked for less motion. */
export function raiseFinished(root: HTMLElement, quarry: Quarry): () => void {
  let known = ""
  const draw = () => {
    const now = outline(root)
    if (now === known) return
    known = now
    const origin = root.getBoundingClientRect()
    for (const element of root.querySelectorAll<HTMLElement>("[data-wall]")) {
      if (element.offsetHeight === 0) continue
      const standing = stand(element, origin, quarry)
      standing.wall.finish()
      paintWall(standing)
    }
  }
  const sizes = new ResizeObserver(draw)
  sizes.observe(root)
  return () => sizes.disconnect()
}

function paintWall({ canvas, density, foot, room, top, wall }: Standing) {
  const ctx = canvas.getContext("2d")
  if (!ctx) return
  ctx.setTransform(density, 0, 0, density, 0, 0)
  ctx.clearRect(0, 0, canvas.width, canvas.height)
  ctx.translate(0, foot - top + room)
  wall.paint(ctx, density)
}

/** Starts the work. Returns what stops it. */
export function raise(root: HTMLElement, canvas: HTMLCanvasElement, quarry: Quarry): () => void {
  const ctx = canvas.getContext("2d")
  if (!ctx) return () => undefined

  const kept: Kept = { gates: new Map(), walls: new Map() }
  let plan: Plan | null = null
  let known = ""
  let bob = castBob(2)
  const sheet = { density: 1, height: 0, page: 0, top: -1 }
  let frame = 0
  let before = 0
  let lastY = Number.NaN
  let lastSpeed = 0
  let quiet = 0

  const measure = () => {
    const now = outline(root)
    const tall = sheet.height >= Math.min(sheet.page, innerHeight * 1.4)
    if (now === known && tall) return
    known = now
    plan = survey(root, quarry, kept)
    sheet.page = root.offsetHeight
    sheet.height = Math.min(sheet.page, Math.round(innerHeight * (plan.width > 900 ? 1.7 : 2)))
    sheet.density = fitCanvas(canvas, plan.width, sheet.height)
    sheet.top = -1
    lastY = Number.NaN
    bob = castBob(Math.max(1, sheet.density))
  }

  /** The sheet lies in the page and scrolls with it. It is moved when the window nears its edge. */
  const place = (y: number): boolean => {
    const { height, page, top } = sheet
    const above = y < top + 40 && top > 0
    const below = y + innerHeight > top + height - 40 && top + height < page
    if (top >= 0 && !above && !below) return false
    sheet.top = Math.round(clamp(y - (height - innerHeight) / 2, 0, page - height))
    canvas.style.transform = `translateY(${sheet.top}px)`
    return true
  }

  const follow = (line: StrungLine, goal: number, seconds: number): boolean => {
    if (Math.abs(line.y - goal) < 0.2) {
      line.y = goal
      return false
    }
    line.y += (goal - line.y) * (1 - Math.exp(-seconds * 14))
    return true
  }

  /** Lets one wall go on. Returns whether anything moved. */
  const build = (wall: Wall, foot: number, y: number, due: number, seconds: number): boolean => {
    const { line, plan: measures } = wall
    const top = foot - measures.course * measures.courses
    const bottom = y + innerHeight
    if (bottom < top - 120) {
      // Out of sight again below the window: the next time it is built anew.
      if (!wall.untouched || line.span > 0) {
        wall.reset()
        line.span = 0
      }
      line.y = foot - measures.course - 2
      return false
    }
    if (foot < y - 40 && !wall.finished) wall.finish()
    if (wall.untouched && line.span === 0) line.y = foot - measures.course - 2
    const strung = line.step(seconds, bottom > foot - measures.course - 30 || due > 0)
    const laid = wall.step(seconds, clamp(due))
    const risen = follow(line, foot - wall.height * measures.course - 2, seconds)
    return strung || laid || risen
  }

  const paintSheet = (now: Plan) => {
    const view = { bottom: sheet.top + sheet.height, top: sheet.top }
    ctx.setTransform(sheet.density, 0, 0, sheet.density, 0, 0)
    ctx.clearRect(0, 0, now.width, sheet.height)
    ctx.translate(0, -sheet.top)
    const string = (line: StrungLine, light: boolean) => {
      if (line.span === 0 || line.y < view.top - 40 || line.y > view.bottom + 40) return
      const tone = light ? LIGHT : CLAY
      drawCord(ctx, line.points(), tone, { ...view, width: 2.6 })
      drawPin(ctx, { x: line.from, y: line.y }, tone)
      if (line.span === 1) drawPin(ctx, { x: line.to, y: line.y }, tone)
    }
    for (const { wall } of now.walls) string(wall.line, false)
    for (const { light, line } of now.lines) string(line, light)
    for (const lane of now.lanes) {
      const { lane: piece } = lane
      const inGate = now.gate && piece.end > now.gate.top && piece.start.y < now.gate.top
      if (piece.start.y > view.bottom || (lane.y < view.top - 80 && !inGate)) continue
      ctx.save()
      if (inGate && now.gate) {
        // From the gate's upper edge on, its own canvas draws the cord.
        ctx.beginPath()
        ctx.rect(0, view.top, now.width, now.gate.top - view.top)
        ctx.clip()
      }
      if (started(lane)) lane.paint(ctx, bob, now.width, view)
      else if (piece.pinned.start) drawPin(ctx, piece.start, piece.tones[0].tone)
      ctx.restore()
    }
  }

  const started = ({ lane, y }: Plumb) => y > lane.start.y + 26

  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(tick)
  }

  function tick(time: number) {
    frame = 0
    if (!plan) return
    const now = plan
    const seconds = clamp((time - before) / 1000, 0.001, 0.034)
    before = time
    const y = -root.getBoundingClientRect().top
    const first = Number.isNaN(lastY)
    const speed = first ? 0 : (y - lastY) / seconds
    const pull = first ? 0 : speed - lastSpeed
    lastY = y
    lastSpeed = speed
    const moved = place(clamp(y, 0, sheet.page))
    let busy = false

    for (const standing of now.walls) {
      const { foot, top, wall } = standing
      if (top > y + innerHeight + 400 || foot < y - 400) {
        if (foot < y - 400 && !wall.finished) {
          wall.finish()
          wall.line.span = 1
          wall.line.y = top - 2
          paintWall(standing)
        }
        if (top > y + innerHeight + 400 && !wall.untouched) build(wall, foot, y, 0, seconds)
        continue
      }
      const due = (y + innerHeight * 0.95 - foot) / (innerHeight * 0.2)
      if (build(wall, foot, y, due, seconds) || first) {
        busy = true
        paintWall(standing)
      }
    }
    for (const { line } of now.lines) {
      const near = line.y < y + innerHeight + 200 && line.y > y - 600
      if (first) line.span = line.y < y + innerHeight * 0.9 ? 1 : 0
      if (near) busy = line.step(seconds, line.y < y + innerHeight * 0.9) || busy
      else if (line.y > y) line.span = 0
      else line.span = 1
    }

    const { gate } = now
    const seesGate =
      gate !== null && y + innerHeight > gate.top - 200 && y < gate.foot + gate.runway + 200
    let gateMoves = false
    if (gate) {
      if (seesGate) {
        const stuck = clamp(y - gate.top, 0, gate.runway)
        // Where the window is for somebody who stands on the stage.
        gateMoves = build(
          gate.wall,
          gate.foot,
          gate.top + Math.min(y - gate.top, stuck),
          gate.due(y),
          seconds,
        )
      } else if (y > gate.top && !gate.wall.finished) {
        gate.wall.finish()
        gate.wall.line.span = 1
        gate.wall.line.y = gate.foot - gate.wall.plan.course * gate.wall.plan.courses - 2
      } else if (y < gate.top) {
        build(gate.wall, gate.foot, y, 0, seconds)
      }
    }

    for (const plumb of now.lanes) {
      const { end, start } = plumb.lane
      const goal = y + innerHeight * FRONT
      if (first) plumb.settle(goal)
      const near =
        start.y < y + innerHeight + 200 && (plumb.y > y - 300 || goal < end + innerHeight)
      if (near) {
        busy = plumb.step(seconds, goal, pull, { bottom: y + innerHeight, top: y }) || busy
      } else if (Math.abs(clamp(goal, start.y, end) - plumb.y) > 1) plumb.settle(goal)
    }

    if (gate && seesGate) {
      const opening = gate.paint(y, seconds, (inside) => {
        const view = { bottom: gate.foot, top: gate.top }
        const { line } = gate.wall
        drawCord(inside, line.points(), CLAY, { ...view, width: 2.6 })
        if (line.span === 1) drawPin(inside, { x: line.to, y: line.y }, CLAY)
        for (const plumb of now.lanes) {
          if (plumb.lane.end > gate.top && plumb.lane.start.y < gate.top) {
            if (started(plumb)) plumb.paint(inside, bob, now.width, view)
          }
        }
      })
      gateMoves = gateMoves || opening
    }

    busy = busy || gateMoves || speed !== 0
    // One more picture after everything has come to rest.
    quiet = busy || moved || first ? 0 : quiet + 1
    if (quiet < 2) paintSheet(now)
    if (busy || quiet < 2) schedule()
  }

  const refresh = () => {
    measure()
    quiet = 0
    schedule()
  }
  const wake = () => {
    quiet = 0
    schedule()
  }
  const sizes = new ResizeObserver(refresh)
  sizes.observe(root)
  addEventListener("scroll", wake, { passive: true })
  addEventListener("resize", refresh)
  refresh()

  return () => {
    cancelAnimationFrame(frame)
    sizes.disconnect()
    removeEventListener("scroll", wake)
    removeEventListener("resize", refresh)
  }
}
