import { describe, expect, it, vi } from "vitest"

import {
  autoLayout,
  flipMovedElements,
  motionTokens,
  prefersReducedMotion,
  spring,
  springEasing,
  springMotionToken,
  springMotionTokenClassName,
  springMotionTokenCss,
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

  it("resolves at the timeout and not before", async () => {
    vi.useFakeTimers()
    try {
      const element = {
        getAnimations: () => [{ finished: new Promise(() => undefined), playState: "running" }],
      } as unknown as Element
      const settledAfter = async (timeout: number | undefined, ms: number) => {
        let settled = false
        void waitForAnimations(element, { reducedMotion: false, timeout }).then(() => {
          settled = true
        })
        await vi.advanceTimersByTimeAsync(ms - 1)
        const early = settled
        await vi.advanceTimersByTimeAsync(1)
        return [early, settled]
      }

      expect(await settledAfter(250, 250)).toEqual([false, true])
      expect(await settledAfter(undefined, 4000)).toEqual([false, true])
    } finally {
      vi.useRealTimers()
    }
  })

  it.each([Infinity, 2 ** 31])("does not time out early with a timeout of %d", async (timeout) => {
    const controller = new AbortController()
    const element = {
      getAnimations: () => [{ finished: new Promise(() => undefined), playState: "running" }],
    } as unknown as Element

    const wait = waitForAnimations(element, { signal: controller.signal, timeout })
    let settled = false
    void wait.then(() => {
      settled = true
    })

    // Timers can't hold these delays and would fire within a millisecond.
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(settled).toBe(false)

    controller.abort()
    await wait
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

  it("accepts a tuned preset as spring options", () => {
    // Fails the type check if the presets' numbers become part of the type.
    const tuned: typeof motionTokens.springs.snappy = {
      ...motionTokens.springs.snappy,
      damping: 30,
    }

    expect(spring({ ...motionTokens.springs.snappy })).toEqual(spring("snappy"))
    expect(spring(tuned)).not.toEqual(spring("snappy"))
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
      // Stiff small-mass springs stay stable under the closed-form solver.
      for (const options of [{ mass: 0.005 }, { mass: 0.01 }]) {
        const timing = spring(options)
        expect(timing.duration).toBeGreaterThan(0)
        expect(timing.easing).toMatch(/^linear\(0, /)
        expect(timing.easing.endsWith(", 1)")).toBe(true)
        expect(timing.easing).not.toContain("NaN")
        expect(timing.easing).not.toContain("Infinity")
      }
      // Floating-point overflow still falls back safely to defaults.
      expect(spring({ mass: Number.MIN_VALUE, stiffness: Number.MAX_VALUE })).toEqual(fallback)
      // Real overshoot from a fast initial velocity is kept.
      expect(spring({ damping: 10, initialVelocity: 20 })).not.toEqual(fallback)
      expect(warn).toHaveBeenCalledWith(expect.stringContaining("invalid spring option mass: 0"))
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('unknown spring preset "bouncy"'))
    } finally {
      warn.mockRestore()
    }
  })

  it("matches exact analytical physics across underdamped, critically damped, and overdamped regimes", () => {
    const parseSamples = (easing: string) =>
      easing
        .slice("linear(".length, -1)
        .split(", ")
        .map((value) => Number(value))

    // Underdamped: ζ = 10 / (2 * sqrt(250 * 1)) ≈ 0.3162 < 1
    const underdampedOpts = {
      damping: 10,
      mass: 1,
      maxDuration: 1500,
      sampleCount: 21,
      stiffness: 250,
    }
    const underdamped = spring(underdampedOpts)
    const underdampedSamples = parseSamples(underdamped.easing)
    expect(underdampedSamples[0]).toBe(0)
    expect(underdampedSamples.at(-1)).toBe(1)
    expect(Math.max(...underdampedSamples)).toBeGreaterThan(1.2)
    {
      const w0 = Math.sqrt(250)
      const zeta = 10 / (2 * w0)
      const alpha = zeta * w0
      const wd = w0 * Math.sqrt(1 - zeta * zeta)
      const t = (underdamped.duration / 1000) * 0.2
      const expected =
        1 + Math.exp(-alpha * t) * (-Math.cos(wd * t) - (alpha / wd) * Math.sin(wd * t))
      expect(underdampedSamples[4]).toBeCloseTo(expected, 3)
    }

    // Critically damped: ζ = 40 / (2 * sqrt(400 * 1)) === 1
    const critical = spring({
      damping: 40,
      mass: 1,
      maxDuration: 1000,
      sampleCount: 11,
      stiffness: 400,
    })
    const criticalSamples = parseSamples(critical.easing)
    expect(criticalSamples[0]).toBe(0)
    expect(criticalSamples.at(-1)).toBe(1)
    // Monotonically approaches 1 without overshoot when initialVelocity === 0.
    for (let i = 1; i < criticalSamples.length; i += 1) {
      expect(criticalSamples[i]!).toBeGreaterThanOrEqual(criticalSamples[i - 1]!)
      expect(criticalSamples[i]!).toBeLessThanOrEqual(1)
    }
    {
      const w0 = 20
      const t = (critical.duration / 1000) * 0.3
      const expected = 1 - Math.exp(-w0 * t) * (1 + w0 * t)
      expect(criticalSamples[3]).toBeCloseTo(expected, 3)
    }

    // Overdamped: ζ = 60 / (2 * sqrt(200 * 1)) ≈ 2.1213 > 1
    const overdamped = spring({
      damping: 60,
      mass: 1,
      maxDuration: 3000,
      sampleCount: 11,
      stiffness: 200,
    })
    const overdampedSamples = parseSamples(overdamped.easing)
    expect(overdampedSamples[0]).toBe(0)
    expect(overdampedSamples.at(-1)).toBe(1)
    for (let i = 1; i < overdampedSamples.length; i += 1) {
      expect(overdampedSamples[i]!).toBeGreaterThanOrEqual(overdampedSamples[i - 1]!)
      expect(overdampedSamples[i]!).toBeLessThanOrEqual(1)
    }
    {
      const w0 = Math.sqrt(200)
      const zeta = 60 / (2 * w0)
      const s = Math.sqrt(zeta * zeta - 1)
      const r1 = -w0 / (zeta + s)
      const r2 = -w0 * (zeta + s)
      const c1 = r2 / (2 * w0 * s)
      const c2 = -r1 / (2 * w0 * s)
      const t = (overdamped.duration / 1000) * 0.4
      const expected = 1 + c1 * Math.exp(r1 * t) + c2 * Math.exp(r2 * t)
      expect(overdampedSamples[4]).toBeCloseTo(expected, 3)
    }
  })

  it("caches custom spring timings in a bounded LRU cache without sharing objects", () => {
    const expSpy = vi.spyOn(Math, "exp")
    try {
      const first = spring({ damping: 27, mass: 1.3, stiffness: 317 })
      expect(expSpy).toHaveBeenCalled()

      expSpy.mockClear()
      first.duration = -1
      // Same options in a different key order hit the cache and return a fresh copy.
      const second = spring({ mass: 1.3, stiffness: 317, damping: 27 })
      expect(expSpy).not.toHaveBeenCalled()
      expect(second.duration).toBeGreaterThan(0)
      expect(second).not.toBe(first)

      // Fill past the 64-entry LRU bound while keeping `first`'s options fresh.
      for (let i = 0; i < 63; i += 1) {
        spring({ damping: 20, mass: 1, stiffness: 1000 + i })
      }
      expSpy.mockClear()
      // Still cached because it was at the back of the 64-entry window.
      spring({ damping: 27, mass: 1.3, stiffness: 317 })
      expect(expSpy).not.toHaveBeenCalled()

      // One more unique entry evicts stiffness=1000 (oldest), not stiffness=317 (just touched).
      spring({ damping: 20, mass: 1, stiffness: 2000 })
      expSpy.mockClear()
      spring({ damping: 27, mass: 1.3, stiffness: 317 })
      expect(expSpy).not.toHaveBeenCalled()

      expSpy.mockClear()
      spring({ damping: 20, mass: 1, stiffness: 1000 })
      expect(expSpy).toHaveBeenCalled()
    } finally {
      expSpy.mockRestore()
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

  it("keeps the deprecated token helpers working for published 2.x primitives", () => {
    const options = { kind: "presence", preset: "snappy" } as const
    const { duration, easing } = spring("snappy")

    // The class name the CSS in @naos-ui/primitives 2.0 and 2.1 is written for.
    expect(springMotionTokenClassName(options)).toBe("naos-motion-presence-spring-snappy")
    expect(springMotionTokenCss(options)).toBe(
      [
        ".naos-motion-presence-spring-snappy {",
        `  --naos-presence-motion-duration: ${duration}ms;`,
        `  --naos-presence-motion-easing: ${easing};`,
        "}",
      ].join("\n"),
    )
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

  it("skips disconnected elements and cancels their running FLIP animations", () => {
    let connected = true
    let top = 150
    let canceled = 0
    const animateCalls: unknown[] = []
    const element = {
      get isConnected() {
        return connected
      },
      animate: (...args: unknown[]) => {
        animateCalls.push(args)
        return {
          playState: "running",
          cancel: () => {
            canceled += 1
          },
        }
      },
      getBoundingClientRect: () => ({ left: 0, top }),
    } as unknown as Element

    // Start an initial FLIP animation while connected.
    top = 100
    const started = flipMovedElements(new Map([[element, { left: 0, top: 150 }]]), {
      duration: 180,
      easing: "linear",
    })
    expect(started).toHaveLength(1)
    expect(animateCalls).toHaveLength(1)

    // Detach the element (as when parked into a keepAlive pool): no new FLIP
    // animation toward (0, 0) starts, and the prior running animation cancels.
    connected = false
    top = 0
    const afterDetach = flipMovedElements(new Map([[element, { left: 0, top: 100 }]]), {
      duration: 180,
      easing: "linear",
    })
    expect(afterDetach).toEqual([])
    expect(animateCalls).toHaveLength(1)
    expect(canceled).toBe(1)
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

  it("culls completely off-screen moves in flipMovedElements while animating visible, entering, and exiting items", () => {
    const originalGetComputedStyle = globalThis.getComputedStyle
    const originalInnerWidth = (globalThis as { innerWidth?: number }).innerWidth
    const originalInnerHeight = (globalThis as { innerHeight?: number }).innerHeight
    const styled: string[] = []
    const animated: string[] = []

    const makeElement = (name: string, top: number) =>
      ({
        animate: () => {
          animated.push(name)
          return { cancel: () => undefined, playState: "running" }
        },
        getBoundingClientRect: () => ({
          bottom: top + 40,
          height: 40,
          left: 0,
          right: 200,
          top,
          width: 200,
        }),
        name,
      }) as unknown as Element

    try {
      ;(globalThis as { innerWidth?: number }).innerWidth = 1024
      ;(globalThis as { innerHeight?: number }).innerHeight = 600
      globalThis.getComputedStyle = ((element: Element & { name: string }) => {
        styled.push(element.name)
        return { transform: "none" }
      }) as unknown as typeof getComputedStyle

      const onScreen = makeElement("on-screen", 140)
      const entering = makeElement("entering", 500)
      const exiting = makeElement("exiting", 1200)
      const offScreenBelow = makeElement("off-below", 1440)
      const offScreenAbove = makeElement("off-above", -500)

      const animations = flipMovedElements(
        new Map([
          [onScreen, { bottom: 140, height: 40, left: 0, right: 200, top: 100, width: 200 }],
          [entering, { bottom: 1240, height: 40, left: 0, right: 200, top: 1200, width: 200 }],
          [exiting, { bottom: 540, height: 40, left: 0, right: 200, top: 500, width: 200 }],
          [
            offScreenBelow,
            { bottom: 1440, height: 40, left: 0, right: 200, top: 1400, width: 200 },
          ],
          [
            offScreenAbove,
            { bottom: -400, height: 40, left: 0, right: 200, top: -440, width: 200 },
          ],
        ]),
      )

      expect(animations).toHaveLength(3)
      expect(styled).toEqual(["on-screen", "entering", "exiting"])
      expect(animated).toEqual(["on-screen", "entering", "exiting"])

      // Headless / zero-height viewport disables culling gracefully.
      styled.length = 0
      animated.length = 0
      ;(globalThis as { innerHeight?: number }).innerHeight = 0
      const headlessAnimations = flipMovedElements(
        new Map([
          [
            offScreenBelow,
            { bottom: 1440, height: 40, left: 0, right: 200, top: 1400, width: 200 },
          ],
        ]),
      )
      expect(headlessAnimations).toHaveLength(1)
      expect(styled).toEqual(["off-below"])
      expect(animated).toEqual(["off-below"])
    } finally {
      globalThis.getComputedStyle = originalGetComputedStyle
      ;(globalThis as { innerWidth?: number }).innerWidth = originalInnerWidth
      ;(globalThis as { innerHeight?: number }).innerHeight = originalInnerHeight
    }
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

  it("batches getComputedStyle reads strictly before any animate writes on multi-element fade-scale inserts", () => {
    withFakeMutationObserver(() => {
      const originalGetComputedStyle = globalThis.getComputedStyle
      const log: string[] = []
      const { container, createChild } = createFakeContainer()

      const instrument = (child: FakeElement, name: string) => {
        ;(child as FakeElement & { name: string }).name = name
        const originalAnimate = child.animate
        child.animate = ((...args: Parameters<Element["animate"]>) => {
          log.push(`animate ${name}`)
          return originalAnimate(...args)
        }) as Element["animate"]
        return child
      }

      try {
        globalThis.getComputedStyle = ((element: Element & { name?: string }) => {
          if (element.name) log.push(`style ${element.name}`)
          return { transform: "rotate(2deg)" }
        }) as unknown as typeof getComputedStyle

        const existing = instrument(createChild(0, 0), "existing")
        container.children.push(existing)

        const dispose = autoLayout(container, { enter: "fade-scale" })
        const observer = lastMutationObserver()

        const addedA = instrument(createChild(0, 0), "addedA")
        const addedB = instrument(createChild(0, 20), "addedB")
        const addedC = instrument(createChild(0, 40), "addedC")
        existing.moveTo(0, 60)
        container.children.unshift(addedA, addedB, addedC)
        observer.trigger([
          {
            addedNodes: [
              addedA as unknown as Node,
              addedB as unknown as Node,
              addedC as unknown as Node,
            ],
          },
        ])

        const firstAnimateIndex = log.findIndex((entry) => entry.startsWith("animate "))
        const lastStyleIndex = log.findLastIndex((entry) => entry.startsWith("style "))
        expect(firstAnimateIndex).toBeGreaterThan(0)
        expect(lastStyleIndex).toBeLessThan(firstAnimateIndex)
        expect(log.slice(0, firstAnimateIndex)).toEqual([
          "style addedA",
          "style addedB",
          "style addedC",
          "style existing",
        ])
        expect(log.slice(firstAnimateIndex)).toEqual([
          "animate existing",
          "animate addedA",
          "animate addedB",
          "animate addedC",
        ])
        expect(addedA.animations[0]?.keyframes).toEqual([
          { opacity: 0, transform: "scale(0.96) rotate(2deg)" },
          { opacity: 1, transform: "rotate(2deg)" },
        ])
        dispose()
      } finally {
        globalThis.getComputedStyle = originalGetComputedStyle
      }
    })
  })

  it("culls completely off-screen children in autoLayout using viewport and clipped container bounds", () => {
    withFakeMutationObserver(() => {
      const originalGetComputedStyle = globalThis.getComputedStyle
      const originalInnerWidth = (globalThis as { innerWidth?: number }).innerWidth
      const originalInnerHeight = (globalThis as { innerHeight?: number }).innerHeight
      const styledChildren: string[] = []

      const { container, createChild } = createFakeContainer()
      const clipped = container as unknown as {
        getBoundingClientRect: () => {
          bottom: number
          height: number
          left: number
          right: number
          top: number
          width: number
        }
        scrollTop: number
      }
      clipped.getBoundingClientRect = () => ({
        bottom: 200,
        height: 200,
        left: 0,
        right: 300,
        top: 0,
        width: 300,
      })
      clipped.scrollTop = 1000

      const tag = (child: FakeElement, name: string) => {
        ;(child as FakeElement & { name: string }).name = name
        return child
      }

      try {
        ;(globalThis as { innerWidth?: number }).innerWidth = 1024
        ;(globalThis as { innerHeight?: number }).innerHeight = 800
        globalThis.getComputedStyle = ((element: Element & { name?: string }) => {
          if (element === container) {
            return { overflowX: "visible", overflowY: "auto", transform: "none" }
          }
          if (element.name) styledChildren.push(element.name)
          return { transform: "none" }
        }) as unknown as typeof getComputedStyle

        // Visible inside the 200px tall scroll container despite scrollTop=1000.
        const visible = tag(createChild(0, 40), "visible")
        // Entering the scroll container from below.
        const entering = tag(createChild(0, 400), "entering")
        // Exiting the scroll container downward.
        const exiting = tag(createChild(0, 180), "exiting")
        // Inside the 800px browser viewport, but outside the 200px clipped container.
        const outsideContainer = tag(createChild(0, 500), "outside-container")
        // Far outside both container and viewport.
        const farOffScreen = tag(createChild(0, 2000), "far-off-screen")
        container.children.push(visible, entering, exiting, outsideContainer, farOffScreen)

        const dispose = autoLayout(container, { enter: "fade-scale" })
        const observer = lastMutationObserver()

        visible.moveTo(0, 80)
        entering.moveTo(0, 160)
        exiting.moveTo(0, 420)
        outsideContainer.moveTo(0, 540)
        farOffScreen.moveTo(0, 2040)

        const addedVisible = tag(createChild(0, 20), "added-visible")
        const addedOffScreen = tag(createChild(0, 600), "added-offscreen")
        container.children.push(addedVisible, addedOffScreen)
        observer.trigger([
          { addedNodes: [addedVisible as unknown as Node, addedOffScreen as unknown as Node] },
        ])

        expect(visible.animations).toHaveLength(1)
        expect(entering.animations).toHaveLength(1)
        expect(exiting.animations).toHaveLength(1)
        expect(outsideContainer.animations).toHaveLength(0)
        expect(farOffScreen.animations).toHaveLength(0)
        expect(addedVisible.animations).toHaveLength(1)
        expect(addedOffScreen.animations).toHaveLength(0)
        expect(styledChildren).toEqual(["added-visible", "visible", "entering", "exiting"])
        dispose()

        // Zero-size container rect (headless DOM) does not collapse culling.
        const zeroContainer = createFakeContainer()
        ;(
          zeroContainer.container as unknown as {
            getBoundingClientRect: () => {
              bottom: number
              height: number
              left: number
              right: number
              top: number
              width: number
            }
          }
        ).getBoundingClientRect = () => ({
          bottom: 0,
          height: 0,
          left: 0,
          right: 0,
          top: 0,
          width: 0,
        })
        ;(globalThis as { innerHeight?: number }).innerHeight = 0
        globalThis.getComputedStyle = (() => ({
          overflow: "hidden",
          transform: "none",
        })) as unknown as typeof getComputedStyle
        const zeroChild = zeroContainer.createChild(0, 200)
        zeroContainer.container.children.push(zeroChild)
        const disposeZero = autoLayout(zeroContainer.container)
        const zeroObserver = lastMutationObserver()
        zeroChild.moveTo(0, 240)
        zeroObserver.trigger([{}])
        expect(zeroChild.animations).toHaveLength(1)
        disposeZero()
      } finally {
        globalThis.getComputedStyle = originalGetComputedStyle
        ;(globalThis as { innerWidth?: number }).innerWidth = originalInnerWidth
        ;(globalThis as { innerHeight?: number }).innerHeight = originalInnerHeight
      }
    })
  })

  it("short-circuits layout reads under reduced motion and measures lazily when matchMedia toggles off", () => {
    withFakeMutationObserver(() => {
      const originalMatchMedia = globalThis.matchMedia
      let rectReads = 0
      const listeners = new Set<(event: { matches: boolean }) => void>()
      const mediaQuery = {
        addEventListener: (_type: string, listener: (event: { matches: boolean }) => void) => {
          listeners.add(listener)
        },
        matches: true,
        media: "(prefers-reduced-motion: reduce)",
        removeEventListener: (_type: string, listener: (event: { matches: boolean }) => void) => {
          listeners.delete(listener)
        },
      }

      const { container, createChild } = createFakeContainer()
      const child = createChild(0, 0)
      const originalRect = child.getBoundingClientRect
      child.getBoundingClientRect = (() => {
        rectReads += 1
        return originalRect()
      }) as Element["getBoundingClientRect"]
      container.children.push(child)

      try {
        // Explicit reducedMotion: true never reads layout on init or mutation.
        const disposeTrue = autoLayout(container, { reducedMotion: true })
        const trueObserver = lastMutationObserver()
        expect(rectReads).toBe(0)
        child.moveTo(0, 40)
        trueObserver.trigger([{}])
        expect(rectReads).toBe(0)
        expect(child.animations).toHaveLength(0)
        disposeTrue()

        // Media-driven reduced motion skips eager reads on init and during mutations.
        globalThis.matchMedia = (() => mediaQuery) as unknown as typeof matchMedia
        child.moveTo(0, 0)
        const controller = new AbortController()
        autoLayout(container, { signal: controller.signal })
        const mediaObserver = lastMutationObserver()
        expect(rectReads).toBe(0)
        expect(listeners.size).toBe(1)

        child.moveTo(0, 40)
        mediaObserver.trigger([{}])
        expect(rectReads).toBe(0)
        expect(child.animations).toHaveLength(0)

        // User disables reduced motion: lazy measurement captures baseline at y=40.
        mediaQuery.matches = false
        for (const listener of listeners) listener({ matches: false })
        expect(rectReads).toBe(1)

        // Subsequent mutation animates from y=40 to y=100.
        child.moveTo(0, 100)
        mediaObserver.trigger([{}])
        expect(child.animations).toHaveLength(1)
        expect(child.animations[0]?.keyframes[0]?.transform).toBe("translate(0px, -60px)")

        // Aborting cleans up the matchMedia change listener.
        controller.abort()
        expect(listeners.size).toBe(0)
      } finally {
        globalThis.matchMedia = originalMatchMedia
      }
    })
  })
})
