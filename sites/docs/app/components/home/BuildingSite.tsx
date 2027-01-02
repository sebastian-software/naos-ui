// The home page as a building site, in four places: the walls that go up between the stops, each
// with the masons' line and a plumb bob, and the door in one of them. Everywhere else the page
// stands still. What moves is in ./masonry.

import { type CSSProperties, type ReactNode, useEffect, useRef } from "ardo/react"

import { withBase } from "../../site"
import { Quarry } from "./masonry/quarry"
import { raise, raiseFinished } from "./masonry/site"

export function BuildingSite({ children }: { children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const site = root.current
    if (!site) return
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches
    let stop: (() => void) | undefined
    let gone = false
    Quarry.open(withBase("home/stones.avif")).then(
      (quarry) => {
        if (gone) return
        stop = still ? raiseFinished(site, quarry) : raise(site, quarry)
      },
      // Without the stones the page reads on without its walls.
      () => undefined,
    )
    return () => {
      gone = true
      stop?.()
    }
  }, [])

  return (
    <div ref={root} className="naos-home">
      {children}
    </div>
  )
}

type WallProps = {
  courses: number
  /** The side the line is pulled to. The plumb bob goes with it and hangs there. */
  plumb: "left" | "right"
  /** Words on one long block that comes last. */
  tag?: string
}

/** A wall as wide as the page, and the room above it that its blocks fall through. */
export function Wall({ courses, plumb, tag }: WallProps) {
  return (
    <div
      className="wall"
      data-wall=""
      data-courses={courses}
      data-plumb={plumb}
      data-tag={tag}
      style={{ "--courses": courses } as CSSProperties}
      aria-hidden="true"
    >
      <canvas width={1} height={1} />
    </div>
  )
}

/** The wall with the door, around the photo of what is behind it. */
export function Gate({ children }: { children: ReactNode }) {
  return (
    <div className="gate" data-gate="">
      <div className="gate__stage">
        {children}
        <canvas className="gate__wall" width={1} height={1} aria-hidden="true" />
      </div>
    </div>
  )
}
