import { describe, expect, it, vi } from "vitest"

import {
  autoLayout,
  flipMovedElements,
  prefersReducedMotion,
  spring,
  springEasing,
  springMotionToken,
  waitForAnimations,
} from "./index.js"

type FakeAnimation = {
  cancel: () => void
  canceled: boolean
  effect: { target: Element }
  finished: Promise<void>
  keyframes: Keyframe[]
}

type FakeElement = Element & {
  animations: FakeAnimation[]
  /** Where a running animation currently draws the element, relative to its layout. */
  animationOffset: { left: number; top: number }
  moveTo: (left: number, top: number) => void
  parent: { children: FakeElement[] } | null
}

class FakeMutationObserver {
  static instances: FakeMutationObserver[] = []
  disconnected = false
  target: Node | null = null

  constructor(private readonly callback: (records: MutationRecord[]) => void) {
    FakeMutationObserver.instances.push(this)
  }

  observe(target: Node) {
    this.target = target
  }

  disconnect() {
    this.disconnected = true
  }

  trigger(records: Array<{ addedNodes?: Node[] }>) {
    this.callback(
      records.map(
        (record) => ({ addedNodes: record.addedNodes ?? [] }) as unknown as MutationRecord,
      ),
    )
  }
}

function createFakeContainer() {
  const container = { children: [] as FakeElement[] }

  const createChild = (left: number, top: number): FakeElement => {
    let rect = { left, top }
    const element = {
      animate: (keyframes: Keyframe[]) => {
        const animation: FakeAnimation = {
          cancel: () => {
            animation.canceled = true
          },
          canceled: false,
          effect: { target: element as unknown as Element },
          finished: new Promise<void>(() => undefined),
          keyframes,
        }
        element.animations.push(animation)
        return animation as unknown as Animation
      },
      animations: [] as FakeAnimation[],
      animationOffset: { left: 0, top: 0 },
      getBoundingClientRect: () => {
        const animating = element.animations.some((animation) => !animation.canceled)
        const left = rect.left + (animating ? element.animationOffset.left : 0)
        const top = rect.top + (animating ? element.animationOffset.top : 0)
        return { bottom: top + 10, left, right: left + 10, top }
      },
      moveTo: (nextLeft: number, nextTop: number) => {
        rect = { left: nextLeft, top: nextTop }
      },
      nodeType: 1,
      get parentElement() {
        return element.parent as unknown as Element | null
      },
      parent: container as FakeElement["parent"],
    }
    return element as unknown as FakeElement
  }

  return { container: container as unknown as Element & { children: FakeElement[] }, createChild }
}

function lastMutationObserver() {
  const observer = FakeMutationObserver.instances.at(-1)
  if (!observer) throw new Error("No FakeMutationObserver instance was created.")
  return observer
}

function withFakeMutationObserver<T>(run: () => T): T {
  const original = globalThis.MutationObserver
  FakeMutationObserver.instances = []
  globalThis.MutationObserver = FakeMutationObserver as unknown as typeof MutationObserver
  try {
    return run()
  } finally {
    globalThis.MutationObserver = original
  }
}

describe("@naos-ui/motion", () => {
  it("resolves animation waits without DOM animation support", async () => {
    await expect(waitForAnimations(null)).resolves.toBeUndefined()
    await expect(waitForAnimations({} as Element)).resolves.toBeUndefined()
  })

  it("waits for pending animations and forwards subtree lookup", async () => {
    let resolveFinished: () => void = () => undefined
    const finished = new Promise<void>((resolve) => {
      resolveFinished = resolve
    })
    const calls: boolean[] = []
    const element = {
      getAnimations: (options?: GetAnimationsOptions) => {
        calls.push(options?.subtree ?? false)
        return [
          { finished: Promise.resolve(), playState: "finished" },
          { finished, playState: "running" },
        ]
      },
    } as unknown as Element

    const wait = waitForAnimations(element, { timeout: false })
    let settled = false
    void wait.then(() => {
      settled = true
    })

    await Promise.resolve()
    expect(settled).toBe(false)

    resolveFinished()
    await wait
    expect(settled).toBe(true)
    expect(calls).toEqual([true])
  })

  it("does not wait on infinite animations", async () => {
    const infinite = {
      effect: { getComputedTiming: () => ({ endTime: Number.POSITIVE_INFINITY }) },
      finished: new Promise(() => undefined),
      playState: "running",
    }
    const element = { getAnimations: () => [infinite] } as unknown as Element

    await expect(waitForAnimations(element, { timeout: false })).resolves.toBeUndefined()
  })

  it("resolves pending animation waits when aborted", async () => {
    const controller = new AbortController()
    const element = {
      getAnimations: () => [{ finished: new Promise(() => undefined), playState: "running" }],
    } as unknown as Element

    const wait = waitForAnimations(element, {
      signal: controller.signal,
      timeout: false,
    })
    let settled = false
    void wait.then(() => {
      settled = true
    })

    await Promise.resolve()
    expect(settled).toBe(false)

    controller.abort()
    await wait
    expect(settled).toBe(true)
  })

  it("skips animation waits when reduced motion is requested", async () => {
    const element = {
      getAnimations: () => {
        throw new Error("reduced motion should not read animations")
      },
    } as unknown as Element

    await expect(waitForAnimations(element, { reducedMotion: true })).resolves.toBeUndefined()
  })

  it("reports reduced-motion media preference defensively", () => {
    const originalMatchMedia = globalThis.matchMedia
    try {
      globalThis.matchMedia = ((query: string) => ({
        addEventListener: () => undefined,
        addListener: () => undefined,
        dispatchEvent: () => true,
        matches: query.includes("prefers-reduced-motion"),
        media: query,
        onchange: null,
        removeEventListener: () => undefined,
        removeListener: () => undefined,
      })) as typeof matchMedia

      expect(prefersReducedMotion()).toBe(true)
      expect(prefersReducedMotion("(prefers-contrast: more)")).toBe(false)
    } finally {
      globalThis.matchMedia = originalMatchMedia
    }
  })

  it("generates spring-quality CSS timing", () => {
    const timing = spring("snappy")

    expect(timing.duration).toBeGreaterThan(0)
    expect(timing.duration).toBeLessThanOrEqual(420)
    expect(timing.easing).toMatch(/^linear\(0, /)
    expect(timing.easing.endsWith(", 1)")).toBe(true)
    expect(springEasing({ damping: 26, stiffness: 300 })).toMatch(/^linear\(/)
  })

  it("falls back to defaults for spring options that would break animate()", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined)
    try {
      const fallback = spring({})
      for (const options of [
        { mass: 0 },
        { mass: Number.NaN },
        { sampleCount: Number.NaN },
        { maxDuration: -100 },
        { stiffness: Number.POSITIVE_INFINITY },
      ]) {
        const timing = spring(options)
        expect(timing).toEqual(fallback)
        expect(timing.easing).not.toContain("NaN")
        expect(timing.duration).toBeGreaterThan(0)
      }
      expect(spring("bouncy" as "smooth")).toEqual(spring("smooth"))
      // Valid but too stiff for the fixed-step simulation: overflows to NaN.
      expect(spring({ mass: 0.005 })).toEqual(fallback)
      // Diverges to huge but finite values before it would reach NaN.
      expect(spring({ mass: 0.01 })).toEqual(fallback)
      // Real overshoot from a fast initial velocity is kept.
      expect(spring({ damping: 10, initialVelocity: 20 })).not.toEqual(fallback)
      expect(warn).toHaveBeenCalledWith(expect.stringContaining("invalid spring option mass: 0"))
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('unknown spring preset "bouncy"'))
    } finally {
      warn.mockRestore()
    }
  })

  it("reuses preset spring timings without sharing the returned object", () => {
    const first = spring("snappy")
    first.duration = -1
    const second = spring("snappy")

    expect(second.duration).toBeGreaterThan(0)
    expect(second).not.toBe(first)
  })

  it("generates deterministic spring motion token classes and CSS", () => {
    const preset = springMotionToken({ kind: "presence", preset: "snappy" })
    const custom = springMotionToken({
      kind: "presence",
      options: { damping: 22, mass: 1, maxDuration: 420, stiffness: 420 },
    })
    const sameCustom = springMotionToken({
      kind: "presence",
      options: { maxDuration: 420, stiffness: 420, damping: 22, mass: 1 },
    })

    expect(preset.className).toBe("naos-motion-presence-spring-snappy")
    expect(preset.css).toContain(".naos-motion-presence-spring-snappy")
    expect(preset.css).toContain("--naos-presence-motion-duration: ")
    expect(preset.css).toContain("--naos-presence-motion-easing: linear(")
    expect(custom.className).toBe(sameCustom.className)
    expect(custom.css).toBe(sameCustom.css)
  })

  it("animates moved elements from their previous rect", () => {
    const originalGetComputedStyle = globalThis.getComputedStyle
    const animateCalls: unknown[] = []
    const element = {
      animate: (...args: unknown[]) => {
        animateCalls.push(args)
        return { playState: "running" }
      },
      getBoundingClientRect: () => ({
        bottom: 20,
        height: 20,
        left: 10,
        right: 110,
        top: 0,
        width: 100,
        x: 10,
        y: 0,
        toJSON: () => ({}),
      }),
    } as unknown as Element

    try {
      globalThis.getComputedStyle = (() => ({
        transform: "scale(1)",
      })) as unknown as typeof getComputedStyle

      const animations = flipMovedElements(
        new Map([
          [
            element,
            {
              bottom: 56,
              height: 20,
              left: 30,
              right: 130,
              top: 36,
              width: 100,
              x: 30,
              y: 36,
              toJSON: () => ({}),
            },
          ],
        ]),
        { duration: 180, easing: "linear" },
      )

      expect(animations).toHaveLength(1)
      expect(animateCalls).toHaveLength(1)
      expect(animateCalls[0]).toEqual([
        [{ transform: "translate(20px, 36px) scale(1)" }, { transform: "scale(1)" }],
        { duration: 180, easing: "linear" },
      ])
    } finally {
      globalThis.getComputedStyle = originalGetComputedStyle
    }
  })

  it("uses provided last rects instead of re-measuring", () => {
    const animateCalls: unknown[] = []
    const element = {
      animate: (...args: unknown[]) => {
        animateCalls.push(args)
        return { playState: "running" }
      },
      getBoundingClientRect: () => {
        throw new Error("provided last rects should not re-measure")
      },
    } as unknown as Element

    const firstRect = { left: 30, top: 36 } as DOMRectReadOnly
    const lastRect = { left: 10, top: 0 } as DOMRectReadOnly
    const animations = flipMovedElements(new Map([[element, firstRect]]), {
      duration: 180,
      easing: "linear",
      lastRects: new Map([[element, lastRect]]),
    })

    expect(animations).toHaveLength(1)
    expect(animateCalls[0]).toEqual([
      [{ transform: "translate(20px, 36px)" }, { transform: "translate(0px, 0px)" }],
      { duration: 180, easing: "linear" },
    ])
  })

  it("reads every rect and transform before starting any FLIP animation", () => {
    const originalGetComputedStyle = globalThis.getComputedStyle
    const log: string[] = []
    const createRow = (name: string, top: number) =>
      ({
        animate: () => {
          log.push(`animate ${name}`)
          return { cancel: () => undefined, playState: "running" }
        },
        getBoundingClientRect: () => {
          log.push(`rect ${name}`)
          return { left: 0, top }
        },
        name,
      }) as unknown as Element

    try {
      globalThis.getComputedStyle = ((element: Element & { name: string }) => {
        log.push(`style ${element.name}`)
        return { transform: "none" }
      }) as unknown as typeof getComputedStyle

      const rows = [createRow("a", 0), createRow("b", 20), createRow("c", 40)]
      const animations = flipMovedElements(
        new Map([
          [rows[0]!, { left: 0, top: 40 }],
          [rows[1]!, { left: 0, top: 20 }],
          [rows[2]!, { left: 0, top: 0 }],
        ]),
      )

      expect(animations).toHaveLength(2)
      expect(log).toEqual([
        "rect a",
        "rect b",
        "rect c",
        "style a",
        "style c",
        "animate a",
        "animate c",
      ])
    } finally {
      globalThis.getComputedStyle = originalGetComputedStyle
    }
  })

  it("cancels a running FLIP animation before measuring the element again", () => {
    const originalGetComputedStyle = globalThis.getComputedStyle
    const log: string[] = []
    let top = 0
    let animationCount = 0
    const element = {
      animate: () => {
        const id = ++animationCount
        log.push(`animate ${id}`)
        return {
          cancel: () => log.push(`cancel ${id}`),
          playState: "running",
        }
      },
      getBoundingClientRect: () => {
        log.push("rect")
        return { left: 0, top }
      },
    } as unknown as Element

    try {
      globalThis.getComputedStyle = (() => {
        log.push("style")
        return { transform: "none" }
      }) as unknown as typeof getComputedStyle

      flipMovedElements(new Map([[element, { left: 0, top: 40 }]]))
      top = 80
      // Measured mid-flight: the visual position, including the running transform.
      flipMovedElements(new Map([[element, { left: 0, top: 30 }]]))

      expect(log).toEqual([
        "rect",
        "style",
        "animate 1",
        "rect",
        "cancel 1",
        "rect",
        "style",
        "animate 2",
      ])
    } finally {
      globalThis.getComputedStyle = originalGetComputedStyle
    }
  })

  it("leaves a running FLIP animation alone when the element did not move", () => {
    const originalGetComputedStyle = globalThis.getComputedStyle
    const log: string[] = []
    let top = 0
    const element = {
      animate: () => {
        log.push("animate")
        return { cancel: () => log.push("cancel"), playState: "running" }
      },
      getBoundingClientRect: () => ({ left: 0, top }),
    } as unknown as Element

    try {
      globalThis.getComputedStyle = (() => ({
        transform: "none",
      })) as unknown as typeof getComputedStyle

      flipMovedElements(new Map([[element, { left: 0, top: 40 }]]))
      // A text-only update mid-flight: the row is where its running animation put it.
      top = 25
      const animations = flipMovedElements(new Map([[element, { left: 0, top: 25 }]]))

      expect(animations).toEqual([])
      expect(log).toEqual(["animate"])
    } finally {
      globalThis.getComputedStyle = originalGetComputedStyle
    }
  })

  it("does not cancel running animations for caller-measured last rects", () => {
    const log: string[] = []
    const element = {
      animate: () => {
        log.push("animate")
        return { cancel: () => log.push("cancel"), playState: "running" }
      },
    } as unknown as Element

    flipMovedElements(new Map([[element, { left: 0, top: 40 }]]), {
      lastRects: new Map([[element, { left: 0, top: 0 }]]),
    })
    flipMovedElements(new Map([[element, { left: 0, top: 0 }]]), {
      lastRects: new Map([[element, { left: 0, top: 80 }]]),
    })

    expect(log).toEqual(["animate", "animate"])
  })

  it("skips FLIP when reduced motion is requested", () => {
    const element = {
      animate: () => {
        throw new Error("reduced motion should not animate")
      },
      getBoundingClientRect: () => {
        throw new Error("reduced motion should not measure")
      },
    } as unknown as Element

    expect(
      flipMovedElements(new Map([[element, {} as DOMRectReadOnly]]), {
        reducedMotion: true,
      }),
    ).toEqual([])
  })
})

describe("autoLayout", () => {
  it("flips persisted children from their previous rect on child-list mutations", () => {
    withFakeMutationObserver(() => {
      const { container, createChild } = createFakeContainer()
      const first = createChild(0, 0)
      const second = createChild(0, 20)
      container.children.push(first, second)

      const dispose = autoLayout(container, { layout: { maxDuration: 100 } })
      const observer = lastMutationObserver()
      expect(observer.target).toBe(container)

      first.moveTo(0, 20)
      second.moveTo(0, 0)
      container.children.reverse()
      observer.trigger([{}])

      expect(first.animations).toHaveLength(1)
      expect(second.animations).toHaveLength(1)
      expect(first.animations[0]?.keyframes[0]?.transform).toBe("translate(0px, -20px)")
      expect(second.animations[0]?.keyframes[0]?.transform).toBe("translate(0px, 20px)")
      dispose()
    })
  })

  it("continues an interrupted move from where the child is on screen", () => {
    withFakeMutationObserver(() => {
      const { container, createChild } = createFakeContainer()
      const first = createChild(0, 0)
      const second = createChild(0, 20)
      container.children.push(first, second)

      const dispose = autoLayout(container)
      const observer = lastMutationObserver()

      first.moveTo(0, 20)
      second.moveTo(0, 0)
      container.children.reverse()
      observer.trigger([{}])
      expect(first.animations[0]?.keyframes[0]?.transform).toBe("translate(0px, -20px)")

      // Mid-flight, the first child is drawn 8px above its slot at 20, so at 12.
      first.animationOffset = { left: 0, top: -8 }
      second.animationOffset = { left: 0, top: 8 }
      first.moveTo(0, 0)
      second.moveTo(0, 20)
      container.children.reverse()
      observer.trigger([{}])

      expect(first.animations[0]?.canceled).toBe(true)
      // #345: starting from the previous layout rect (20) made it jump 8px first.
      expect(first.animations[1]?.keyframes[0]?.transform).toBe("translate(0px, 12px)")
      expect(second.animations[1]?.keyframes[0]?.transform).toBe("translate(0px, -12px)")
      dispose()
    })
  })

  it("doesn't turn an interrupted enter scale into a move", () => {
    withFakeMutationObserver(() => {
      const { container, createChild } = createFakeContainer()
      const dispose = autoLayout(container, { enter: "fade-scale" })
      const observer = lastMutationObserver()

      const added = createChild(0, 100)
      container.children.push(added)
      observer.trigger([{ addedNodes: [added as unknown as Node] }])
      expect(added.animations).toHaveLength(1)

      // The enter scale draws the row inset; a later append doesn't move it.
      added.animationOffset = { left: 8, top: 0.8 }
      const next = createChild(0, 140)
      container.children.push(next)
      observer.trigger([{ addedNodes: [next as unknown as Node] }])

      expect(added.animations[0]?.canceled).toBe(true)
      expect(added.animations).toHaveLength(1)
      dispose()
    })
  })

  it("continues an interrupted move after the container scrolled", () => {
    withFakeMutationObserver(() => {
      const { container, createChild } = createFakeContainer()
      let scrollTop = 0
      const scroller = container as unknown as {
        getBoundingClientRect: () => { left: number; top: number }
        scrollTop: number
      }
      scroller.getBoundingClientRect = () => ({ left: 0, top: 0 })
      Object.defineProperty(scroller, "scrollTop", { get: () => scrollTop })
      const child = createChild(0, 0)
      container.children.push(child)

      const dispose = autoLayout(container)
      const observer = lastMutationObserver()

      child.moveTo(0, 100)
      observer.trigger([{}])
      expect(child.animations[0]?.keyframes[0]?.transform).toBe("translate(0px, -100px)")

      // Mid-move the row is drawn 50px above its slot; then the container
      // scrolls 50px, so the row's layout is at 50 and it shows at 0.
      child.animationOffset = { left: 0, top: -50 }
      scrollTop = 50
      child.moveTo(0, 50)
      const appended = createChild(0, 90)
      container.children.push(appended)
      observer.trigger([{ addedNodes: [appended as unknown as Node] }])

      expect(child.animations).toHaveLength(2)
      expect(child.animations[1]?.keyframes[0]?.transform).toBe("translate(0px, -50px)")
      dispose()
    })
  })

  it("lets a sticky child that is still moving finish its move after a scroll", () => {
    withFakeMutationObserver(() => {
      const { container, createChild } = createFakeContainer()
      let scrollTop = 0
      const scroller = container as unknown as {
        getBoundingClientRect: () => { left: number; top: number }
        scrollTop: number
      }
      scroller.getBoundingClientRect = () => ({ left: 0, top: 0 })
      Object.defineProperty(scroller, "scrollTop", { get: () => scrollTop })
      const sticky = createChild(0, 100)
      container.children.push(sticky)

      const dispose = autoLayout(container)
      const observer = lastMutationObserver()

      // A sibling above it went away: the sticky child moves up to 0.
      sticky.moveTo(0, 0)
      observer.trigger([{}])
      expect(sticky.animations[0]?.keyframes[0]?.transform).toBe("translate(0px, 100px)")

      // 10px are left when the container scrolls 200px; the child stays pinned.
      sticky.animationOffset = { left: 0, top: 10 }
      scrollTop = 200
      const appended = createChild(0, 300)
      container.children.push(appended)
      observer.trigger([{ addedNodes: [appended as unknown as Node] }])

      expect(sticky.animations).toHaveLength(2)
      expect(sticky.animations[1]?.keyframes[0]?.transform).toBe("translate(0px, 10px)")
      dispose()
    })
  })

  it("does not treat scrolling between mutations as movement", () => {
    withFakeMutationObserver(() => {
      const { container, createChild } = createFakeContainer()
      let containerTop = 100
      const scrollable = container as unknown as {
        getBoundingClientRect: () => { left: number; top: number }
        scrollTop: number
      }
      scrollable.getBoundingClientRect = () => ({ left: 0, top: containerTop })
      scrollable.scrollTop = 0
      const first = createChild(0, 100)
      const second = createChild(0, 120)
      container.children.push(first, second)

      const dispose = autoLayout(container)
      const observer = lastMutationObserver()

      // The page scrolls 300px: the container and every child move up in the viewport.
      containerTop = -200
      first.moveTo(0, -200)
      second.moveTo(0, -180)
      // The container scrolls its own content by 50px as well.
      scrollable.scrollTop = 50
      first.moveTo(0, -250)
      second.moveTo(0, -230)
      // Then an item is inserted between them, so only the second row moves.
      const added = createChild(0, -230)
      second.moveTo(0, -210)
      container.children.splice(1, 0, added)
      observer.trigger([{ addedNodes: [added as unknown as Node] }])

      expect(first.animations).toHaveLength(0)
      expect(added.animations).toHaveLength(0)
      expect(second.animations).toHaveLength(1)
      expect(second.animations[0]?.keyframes[0]?.transform).toBe("translate(0px, -20px)")
      dispose()
    })
  })

  it("scales the container's scroll offset when the container is transformed", () => {
    withFakeMutationObserver(() => {
      const { container, createChild } = createFakeContainer()
      // scale(2): 100 CSS px wide, 200 px on screen.
      const scaled = container as unknown as {
        getBoundingClientRect: () => { height: number; left: number; top: number; width: number }
        offsetHeight: number
        offsetWidth: number
        scrollTop: number
      }
      scaled.getBoundingClientRect = () => ({ height: 200, left: 0, top: 0, width: 200 })
      scaled.offsetHeight = 100
      scaled.offsetWidth = 100
      scaled.scrollTop = 0
      const child = createChild(0, 40)
      container.children.push(child)

      const dispose = autoLayout(container)
      const observer = lastMutationObserver()

      // Scrolling 10 CSS px moves the child 20 px on screen.
      scaled.scrollTop = 10
      child.moveTo(0, 20)
      observer.trigger([{}])

      expect(child.animations).toHaveLength(0)
      dispose()
    })
  })

  it("does not animate a child that stayed put on screen while its container scrolled", () => {
    withFakeMutationObserver(() => {
      const { container, createChild } = createFakeContainer()
      const scroller = container as unknown as {
        getBoundingClientRect: () => { left: number; top: number }
        scrollTop: number
      }
      scroller.getBoundingClientRect = () => ({ left: 0, top: 0 })
      scroller.scrollTop = 0
      const stickyHeader = createChild(0, 0)
      const row = createChild(0, 20)
      container.children.push(stickyHeader, row)

      const dispose = autoLayout(container)
      const observer = lastMutationObserver()

      // The container scrolls 300px: the row scrolls away, the sticky header stays pinned.
      scroller.scrollTop = 300
      row.moveTo(0, -280)
      const added = createChild(0, -260)
      container.children.push(added)
      observer.trigger([{ addedNodes: [added as unknown as Node] }])

      expect(stickyHeader.animations).toHaveLength(0)
      expect(row.animations).toHaveLength(0)
      dispose()
    })
  })

  it("treats sub-pixel offset rounding as no scale", () => {
    withFakeMutationObserver(() => {
      const { container, createChild } = createFakeContainer()
      // 100.25 px tall, but offsetHeight rounds to 100.
      const scroller = container as unknown as {
        getBoundingClientRect: () => { height: number; left: number; top: number; width: number }
        offsetHeight: number
        offsetWidth: number
        scrollTop: number
      }
      scroller.getBoundingClientRect = () => ({ height: 100.25, left: 0, top: 0, width: 100 })
      scroller.offsetHeight = 100
      scroller.offsetWidth = 100
      scroller.scrollTop = 0
      const child = createChild(0, 0)
      container.children.push(child)

      const dispose = autoLayout(container)
      const observer = lastMutationObserver()

      scroller.scrollTop = 1000
      child.moveTo(0, -1000)
      observer.trigger([{}])

      expect(child.animations).toHaveLength(0)
      dispose()
    })
  })

  it("cancels running layout animations before a new pass and on disposal", () => {
    withFakeMutationObserver(() => {
      const { container, createChild } = createFakeContainer()
      const child = createChild(0, 0)
      container.children.push(child)

      const dispose = autoLayout(container)
      const observer = lastMutationObserver()

      child.moveTo(0, 40)
      observer.trigger([{}])
      expect(child.animations).toHaveLength(1)
      expect(child.animations[0]?.canceled).toBe(false)

      child.moveTo(0, 0)
      observer.trigger([{}])
      expect(child.animations).toHaveLength(2)
      expect(child.animations[0]?.canceled).toBe(true)

      dispose()
      expect(child.animations[1]?.canceled).toBe(true)
      expect(observer.disconnected).toBe(true)
    })
  })

  it("skips animations under reduced motion while keeping position bookkeeping", () => {
    withFakeMutationObserver(() => {
      const { container, createChild } = createFakeContainer()
      const child = createChild(0, 0)
      container.children.push(child)

      const dispose = autoLayout(container, { reducedMotion: true })
      const observer = lastMutationObserver()

      child.moveTo(0, 40)
      observer.trigger([{}])
      expect(child.animations).toHaveLength(0)
      dispose()
    })
  })

  it("plays opt-in enter animations for added children without flipping them", () => {
    withFakeMutationObserver(() => {
      const { container, createChild } = createFakeContainer()
      const existing = createChild(0, 0)
      container.children.push(existing)

      const dispose = autoLayout(container, { enter: "fade" })
      const observer = lastMutationObserver()

      const added = createChild(0, 20)
      container.children.push(added)
      existing.moveTo(0, 20)
      added.moveTo(0, 0)
      container.children.reverse()
      observer.trigger([{ addedNodes: [added as unknown as Node] }])

      expect(existing.animations).toHaveLength(1)
      expect(existing.animations[0]?.keyframes[0]?.transform).toBe("translate(0px, -20px)")
      expect(added.animations).toHaveLength(1)
      expect(added.animations[0]?.keyframes).toEqual([{ opacity: 0 }, { opacity: 1 }])
      dispose()
    })
  })

  it("stays inert when the abort signal is already aborted", () => {
    withFakeMutationObserver(() => {
      const { container, createChild } = createFakeContainer()
      const child = createChild(0, 0)
      container.children.push(child)

      const controller = new AbortController()
      controller.abort()
      const dispose = autoLayout(container, { signal: controller.signal })
      const observer = lastMutationObserver()

      expect(observer.target).toBeNull()
      child.moveTo(0, 40)
      observer.trigger([{}])
      expect(child.animations).toHaveLength(0)
      dispose()
    })
  })

  it("disposes through an abort signal", () => {
    withFakeMutationObserver(() => {
      const { container, createChild } = createFakeContainer()
      const child = createChild(0, 0)
      container.children.push(child)

      const controller = new AbortController()
      autoLayout(container, { signal: controller.signal })
      const observer = lastMutationObserver()

      child.moveTo(0, 40)
      observer.trigger([{}])
      expect(child.animations).toHaveLength(1)

      controller.abort()
      expect(observer.disconnected).toBe(true)
      expect(child.animations[0]?.canceled).toBe(true)

      child.moveTo(0, 0)
      observer.trigger([{}])
      expect(child.animations).toHaveLength(1)
    })
  })
})
