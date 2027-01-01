// The home page as a building site: the cord with its plumb bob, the walls that go up between the
// stops, and the door in the last of them. What moves is in ./masonry.

import { type CSSProperties, type ReactNode, useEffect, useRef, useState } from "ardo/react"

import { withBase } from "../../site"
import { Quarry } from "./masonry/quarry"
import { raise, raiseFinished } from "./masonry/site"

export function BuildingSite({ children }: { children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null)
  const sheet = useRef<HTMLCanvasElement>(null)
  const [raised, setRaised] = useState(false)

  useEffect(() => {
    const site = root.current
    const canvas = sheet.current
    if (!site || !canvas) return
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches
    let stop: (() => void) | undefined
    let gone = false
    Quarry.open(withBase("home/stones.avif")).then(
      (quarry) => {
        if (gone) return
        stop = still ? raiseFinished(site, quarry) : raise(site, canvas, quarry)
        setRaised(!still)
      },
      // Without the stones the page keeps the cord from its stylesheet.
      () => undefined,
    )
    return () => {
      gone = true
      stop?.()
    }
  }, [])

  return (
    <div ref={root} className={raised ? "naos-home is-raised" : "naos-home"}>
      <canvas ref={sheet} className="site-sheet" width={1} height={1} aria-hidden="true" />
      {children}
    </div>
  )
}

/** A wall as wide as the page. With a `tag`, one long block with these words comes last. */
export function Wall({ courses, tag }: { courses: number; tag?: string }) {
  return (
    <div
      className="wall"
      data-wall=""
      data-courses={courses}
      data-tag={tag}
      style={{ "--courses": courses } as CSSProperties}
      aria-hidden="true"
    >
      <canvas width={1} height={1} />
    </div>
  )
}

/** A wall the cord passes without changing sides. */
export function Stand({ courses }: { courses: number }) {
  return (
    <div className="stand" data-cord="run" aria-hidden="true">
      <Wall courses={courses} />
    </div>
  )
}

/** The wall with the door, around the photo of what is behind it. */
export function Gate({ children }: { children: ReactNode }) {
  return (
    <div className="gate" data-cord="gate">
      <div className="gate__stage">
        {children}
        <canvas className="gate__wall" width={1} height={1} aria-hidden="true" />
      </div>
    </div>
  )
}
