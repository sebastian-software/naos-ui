/** `true` skips motion, `false` always animates, `"media"` (default) follows `prefers-reduced-motion`. */
export type NaosReducedMotionPreference = boolean | "media"

/** Options for {@link waitForAnimations}. */
export type NaosAnimationWaitOptions = {
  /** Resolve at once when motion is reduced. Defaults to `"media"`. */
  reducedMotion?: NaosReducedMotionPreference
  /** Resolve early when the signal aborts. */
  signal?: AbortSignal | null
  /** Include animations of descendants, but not those inside a shadow root. Defaults to `true`. */
  subtree?: boolean
  /** Resolve after this many milliseconds at the latest, or wait without a limit with `false`. Defaults to 4000. */
  timeout?: false | number
}

/**
 * Physical spring parameters. Missing or invalid values fall back to the
 * defaults, which are those of the `"smooth"` preset.
 */
export type NaosSpringOptions = {
  damping?: number
  /** Speed at the start, in travel distances per second toward the target. Defaults to 0. */
  initialVelocity?: number
  mass?: number
  /**
   * Upper limit for the duration in milliseconds. Defaults to 550. A spring
   * that is still moving then jumps to its end, so give a soft one more time.
   */
  maxDuration?: number
  /** Travel distances from the target at which the spring counts as settled. Defaults to 0.001. */
  restDelta?: number
  /** Travel distances per second at which the spring counts as settled. Defaults to 0.001. */
  restSpeed?: number
  /** Points in the `linear(…)` easing, from 2 to 80. Defaults to 24. */
  sampleCount?: number
  stiffness?: number
}

/** Name of a spring preset in {@link motionTokens}. */
export type NaosSpringPreset = "gentle" | "smooth" | "snappy"

/** Spring as CSS timing: `duration` in milliseconds and a `linear(…)` `easing`. */
export type NaosSpringTiming = {
  duration: number
  easing: string
}

/**
 * Which `--naos-<kind>-motion-*` custom properties a motion token sets.
 *
 * @deprecated Goes away with {@link springMotionToken} in 3.0.
 */
export type NaosMotionTokenKind = "layout" | "presence" | "transition"

/**
 * Options for the spring motion token helpers. `kind` defaults to `"transition"`.
 *
 * @deprecated Goes away with {@link springMotionToken} in 3.0.
 */
export type NaosSpringMotionTokenOptions = {
  kind?: NaosMotionTokenKind
  preset?: NaosSpringPreset
  options?: NaosSpringOptions
}

/**
 * A spring motion token: timing plus its class name and CSS rule.
 *
 * @deprecated Goes away with {@link springMotionToken} in 3.0.
 */
export type NaosSpringMotionToken = NaosSpringTiming & {
  className: string
  css: string
}

/** The part of a rect FLIP compares: any `DOMRectReadOnly` fits. */
export type NaosFlipRect = Pick<DOMRectReadOnly, "left" | "top">

/** Options for {@link flipMovedElements}. */
export type NaosFlipOptions = {
  /** Milliseconds. Defaults to the duration of the `"snappy"` spring. */
  duration?: number
  /** Defaults to the easing of the `"snappy"` spring. */
  easing?: string
  /**
   * Pre-measured current rects, in the same coordinate space as the first
   * rects; elements missing here are measured live (viewport space). The
   * caller owns these measurements: cancel running FLIP animations on those
   * elements before measuring (as `autoLayout()` does), because
   * `flipMovedElements()` leaves them alone.
   */
  lastRects?: ReadonlyMap<Element, NaosFlipRect>
  /** Skip animation when motion is reduced. Defaults to `"media"`. */
  reducedMotion?: NaosReducedMotionPreference
}

/** Enter animation for children {@link autoLayout} sees added. */
export type NaosAutoLayoutEnterPreset = "fade" | "fade-scale"

/** Options for {@link autoLayout}. */
export type NaosAutoLayoutOptions = {
  /** Animate added children in. Off by default. */
  enter?: NaosAutoLayoutEnterPreset | false
  /** Spring for layout moves and enter animations. Defaults to `"snappy"`. */
  layout?: NaosSpringPreset | NaosSpringOptions
  /** Skip animation when motion is reduced. Defaults to `"media"`. */
  reducedMotion?: NaosReducedMotionPreference
  /** Stop animating when the signal aborts, like calling the returned function. */
  signal?: AbortSignal | null
}

const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)"
const DEFAULT_ANIMATION_TIMEOUT = 4000
const MAX_TIMER_DELAY = 2 ** 31 - 1
const DEFAULT_SPRING_SAMPLE_COUNT = 24
const SPRING_CACHE_LIMIT = 64
const VIEWPORT_CULL_MARGIN = 64
const CRITICAL_DAMPING_EPSILON = 1e-6

const springPresetTimings = new Map<NaosSpringPreset, NaosSpringTiming>()
const springCustomTimings = new Map<string, NaosSpringTiming>()
const warnedSpringOptions = new Set<string>()
// The FLIP animation each element is currently running, so a later FLIP pass
// can cancel it before measuring instead of baking its transform in.
const runningFlipAnimations = new WeakMap<Element, Animation>()

/**
 * Built-in spring presets. A minor release may tune their numbers, so pass
 * your own {@link NaosSpringOptions} where a curve has to stay the same.
 */
export const motionTokens: {
  readonly springs: Readonly<
    Record<
      NaosSpringPreset,
      Readonly<Required<Pick<NaosSpringOptions, "damping" | "mass" | "maxDuration" | "stiffness">>>
    >
  >
} = {
  springs: {
    gentle: {
      damping: 28,
      mass: 1,
      maxDuration: 700,
      stiffness: 180,
    },
    smooth: {
      damping: 24,
      mass: 1,
      maxDuration: 550,
      stiffness: 260,
    },
    snappy: {
      damping: 22,
      mass: 1,
      maxDuration: 420,
      stiffness: 420,
    },
  },
}

/**
 * Whether the user asks for reduced motion. Returns `false` where
 * `matchMedia` is unavailable.
 *
 * @param query - Media query to test. Defaults to `(prefers-reduced-motion: reduce)`.
 */
export function prefersReducedMotion(query = REDUCED_MOTION_QUERY) {
  if (typeof globalThis.matchMedia !== "function") return false
  try {
    return globalThis.matchMedia(query).matches
  } catch {
    return false
  }
}

/**
 * Resolve once the element's pending Web Animations finish. Infinite
 * animations are ignored. Resolves at once for a missing element or reduced
 * motion, and after `timeout` milliseconds at the latest.
 */
export function waitForAnimations(
  element: Element | null | undefined,
  options: NaosAnimationWaitOptions = {},
) {
  if (
    element == null ||
    shouldSkipMotion(options.reducedMotion) ||
    typeof element.getAnimations !== "function"
  ) {
    return Promise.resolve()
  }

  const animations = getPendingAnimations(element, options.subtree ?? true)
  if (animations.length === 0) return Promise.resolve()

  return new Promise<void>((resolve) => {
    let settled = false
    let timeout: ReturnType<typeof globalThis.setTimeout> | undefined

    const finish = () => {
      if (settled) return
      settled = true
      if (timeout != null) globalThis.clearTimeout(timeout)
      options.signal?.removeEventListener("abort", finish)
      resolve()
    }

    if (options.signal?.aborted) {
      finish()
      return
    }

    options.signal?.addEventListener("abort", finish, { once: true })

    const timeoutMs = options.timeout ?? DEFAULT_ANIMATION_TIMEOUT
    // A longer delay overflows the timer, which would then fire at once.
    if (timeoutMs !== false && !(timeoutMs > MAX_TIMER_DELAY)) {
      timeout = globalThis.setTimeout(finish, Math.max(0, timeoutMs))
    }

    void Promise.allSettled(animations.map((animation) => animation.finished)).then(finish)
  })
}

/**
 * Resolve a spring preset or options into a CSS duration and `linear(…)`
 * easing. Invalid options fall back to the defaults with a console warning.
 *
 * @example
 * ```ts
 * const { duration, easing } = spring("snappy")
 * element.animate(keyframes, { duration, easing })
 * ```
 */
export function spring(options: NaosSpringOptions | NaosSpringPreset = "smooth"): NaosSpringTiming {
  if (typeof options === "string" && Object.hasOwn(motionTokens.springs, options)) {
    let timing = springPresetTimings.get(options)
    if (timing == null) {
      timing = computeSpringTiming(resolveSpringOptions(options))
      springPresetTimings.set(options, timing)
    }
    return { ...timing }
  }

  const resolved = resolveSpringOptions(options)
  const key = springCacheKey(resolved)
  const cached = springCustomTimings.get(key)
  if (cached != null) {
    // Refresh entry order so eviction follows LRU.
    springCustomTimings.delete(key)
    springCustomTimings.set(key, cached)
    return { ...cached }
  }

  const timing = computeSpringTiming(resolved)
  if (springCustomTimings.size >= SPRING_CACHE_LIMIT) {
    const oldestKey = springCustomTimings.keys().next().value
    if (oldestKey !== undefined) springCustomTimings.delete(oldestKey)
  }
  springCustomTimings.set(key, timing)
  return { ...timing }
}

function springCacheKey(resolved: RequiredSpringOptions) {
  return [
    resolved.stiffness,
    resolved.damping,
    resolved.mass,
    resolved.initialVelocity,
    resolved.maxDuration,
    resolved.restDelta,
    resolved.restSpeed,
    clampSampleCount(resolved.sampleCount),
  ].join("|")
}

function computeSpringTiming(resolved: RequiredSpringOptions): NaosSpringTiming {
  const solver = createSpringSolver(resolved)
  if (solver == null) {
    warnSpringOption("spring options are numerically unstable; using the defaults")
    return computeSpringTiming(resolveSpringOptions({}))
  }

  const duration = springDuration(resolved, solver)
  const sampleCount = clampSampleCount(resolved.sampleCount)
  const samples = Array.from({ length: sampleCount }, (_, index) => {
    const seconds = duration * (index / (sampleCount - 1))
    return 1 + solver(seconds).displacement
  })

  // Guard against extreme floating-point overflow (for example huge stiffness
  // over tiny mass producing non-finite intermediate values). A damped spring
  // never gains energy, so its distance from the target can't exceed
  // sqrt(1 + m·v0²/k).
  const maxDistance =
    1.5 * Math.hypot(1, Math.sqrt(resolved.mass / resolved.stiffness) * resolved.initialVelocity)
  if (
    !Number.isFinite(duration) ||
    !Number.isFinite(maxDistance) ||
    !samples.every((sample) => Number.isFinite(sample) && Math.abs(sample - 1) <= maxDistance)
  ) {
    warnSpringOption("spring options are numerically unstable; using the defaults")
    return computeSpringTiming(resolveSpringOptions({}))
  }
  const values = samples.map(formatProgress)

  values[0] = "0"
  values[values.length - 1] = "1"

  return {
    duration: Math.round(duration * 1000),
    easing: `linear(${values.join(", ")})`,
  }
}

/** Return only the `linear(…)` easing of {@link spring}. */
export function springEasing(options: NaosSpringOptions | NaosSpringPreset = "smooth") {
  return spring(options).easing
}

// The token helpers below served the primitives' package build, which has its
// own copy now. Primitives up to 2.1 import springMotionTokenClassName() at
// runtime and accept any 2.x of this package, so the exports stay until 3.0.

/**
 * Generate a deterministic class name and CSS rule that set
 * `--naos-<kind>-motion-duration` and `--naos-<kind>-motion-easing` for a spring.
 *
 * @deprecated Removed in 3.0. Write the rule with the values of {@link spring}.
 */
export function springMotionToken(
  options: NaosSpringMotionTokenOptions | NaosSpringPreset = "smooth",
): NaosSpringMotionToken {
  const token = resolveSpringMotionTokenOptions(options)
  const timing = spring(token.preset ?? token.options ?? "smooth")
  const className = springMotionTokenClassName(token)

  return {
    ...timing,
    className,
    css: formatSpringMotionTokenCss({
      className,
      duration: timing.duration,
      easing: timing.easing,
      kind: token.kind,
    }),
  }
}

/**
 * Return only the class name of {@link springMotionToken}.
 *
 * @deprecated Removed in 3.0. Choose the class name yourself.
 */
export function springMotionTokenClassName(
  options: NaosSpringMotionTokenOptions | NaosSpringPreset = "smooth",
) {
  const token = resolveSpringMotionTokenOptions(options)
  if (token.preset != null) {
    return `naos-motion-${token.kind}-spring-${token.preset}`
  }

  const normalized = normalizeSpringOptions(token.options)
  return `naos-motion-${token.kind}-spring-${hashMotionTokenSignature(JSON.stringify(normalized))}`
}

/**
 * Return only the CSS rule of {@link springMotionToken}.
 *
 * @deprecated Removed in 3.0. Write the rule with the values of {@link spring}.
 */
export function springMotionTokenCss(
  options: NaosSpringMotionTokenOptions | NaosSpringPreset = "smooth",
) {
  const token = springMotionToken(options)
  return token.css
}

/**
 * Animates elements from their first rect to where they are now (FLIP).
 *
 * Reads are batched before writes so a long list costs a couple of style and
 * layout flushes instead of one per element. An element that is still running
 * a FLIP animation from an earlier call is measured with that animation in
 * place: if it hasn't moved, the animation keeps running untouched. If it
 * has, the old animation is canceled and the new one starts from the
 * element's visual position (the first rect), so an interrupted move doesn't
 * snap and doesn't bake the old transform into the new keyframes. Scaled
 * ancestors are taken into account, rotated or skewed ones aren't.
 *
 * @returns The animations it started. Elements that didn't move have none, and
 * neither do live-measured ones that start and end outside the viewport.
 */
export function flipMovedElements(
  firstRects: ReadonlyMap<Element, NaosFlipRect>,
  options: NaosFlipOptions = {},
): Animation[] {
  if (shouldSkipMotion(options.reducedMotion)) return []

  const visibleRect = getViewportRect(VIEWPORT_CULL_MARGIN)

  type Move = {
    deltaX: number
    deltaY: number
    element: Element
    firstRect: NaosFlipRect
    lastRect: NaosFlipRect
    liveMeasured: boolean
  }
  const moves: Move[] = []
  const interrupted: Move[] = []

  // Read pass: every current rect, with running animations still applied.
  for (const [element, firstRect] of firstRects) {
    const providedLastRect = options.lastRects?.get(element)
    // A node removed or parked in a keepAlive pool is detached: cancel any
    // in-flight FLIP animation on it and never animate it toward `(0, 0)`.
    if (providedLastRect == null && element.isConnected === false) {
      runningFlipAnimations.get(element)?.cancel()
      runningFlipAnimations.delete(element)
      continue
    }
    if (
      typeof element.animate !== "function" ||
      (providedLastRect == null && typeof element.getBoundingClientRect !== "function")
    ) {
      continue
    }

    const liveMeasured = providedLastRect == null
    const lastRect = providedLastRect ?? element.getBoundingClientRect()
    const move: Move = {
      deltaX: firstRect.left - lastRect.left,
      deltaY: firstRect.top - lastRect.top,
      element,
      firstRect,
      lastRect,
      liveMeasured,
    }
    if (isMoved(move)) moves.push(move)
    if (liveMeasured && isRunning(runningFlipAnimations.get(element))) {
      interrupted.push(move)
    }
  }
  if (moves.length === 0) return []

  // An element whose running FLIP target moved: cancel the old animation, then
  // re-measure its layout position without the stale transform.
  const remeasure = interrupted.filter((move) => isMoved(move))
  for (const { element } of remeasure) {
    runningFlipAnimations.get(element)?.cancel()
    runningFlipAnimations.delete(element)
  }
  for (const move of remeasure) {
    const lastRect = move.element.getBoundingClientRect()
    move.lastRect = lastRect
    move.deltaX = move.firstRect.left - lastRect.left
    move.deltaY = move.firstRect.top - lastRect.top
  }

  const visibleMoves = moves.filter((move) => {
    if (!isMoved(move)) return false
    if (!move.liveMeasured || visibleRect == null) return true
    return isMoveVisible(move.firstRect, move.lastRect, visibleRect)
  })
  if (visibleMoves.length === 0) return []

  const baseTransforms = visibleMoves.map((move) => transformForElement(move.element))
  // Rects are in viewport pixels, but a scaled ancestor scales the offset too.
  const parentScales = new Map<Element | null, { x: number; y: number }>()
  for (const { element } of visibleMoves) {
    const parent = element.parentElement
    if (!parentScales.has(parent)) {
      parentScales.set(parent, renderedScale(parent, parent?.getBoundingClientRect?.()))
    }
  }

  const timing = options.duration == null || options.easing == null ? spring("snappy") : undefined
  const duration = options.duration ?? timing?.duration
  const easing = options.easing ?? timing?.easing
  const animations: Animation[] = []

  // Write pass.
  visibleMoves.forEach(({ deltaX, deltaY, element }, index) => {
    const baseTransform = baseTransforms[index]!
    const scale = parentScales.get(element.parentElement)!
    const fromTransform = transformWithOffset(baseTransform, deltaX / scale.x, deltaY / scale.y)
    const toTransform = baseTransform === "none" ? "translate(0px, 0px)" : baseTransform
    const animation = element.animate([{ transform: fromTransform }, { transform: toTransform }], {
      duration,
      easing,
    })
    runningFlipAnimations.set(element, animation)
    animations.push(animation)
  })

  return animations
}

function isMoved(move: { deltaX: number; deltaY: number }) {
  return Math.abs(move.deltaX) >= 0.5 || Math.abs(move.deltaY) >= 0.5
}

function isRunning(animation: Animation | undefined) {
  return animation != null && animation.playState !== "finished" && animation.playState !== "idle"
}

/**
 * Animates layout changes among a container's direct children: persisted
 * children FLIP from their previous position on every child-list mutation,
 * and newly added children can opt into a modest enter animation. It doesn't
 * animate removed children or size changes.
 *
 * Positions are snapshotted per mutation pass, so layout shifts that happen
 * without a child-list mutation (for example a sibling resizing) are not
 * animated. They are stored relative to the container's scroll content, so
 * scrolling the page or the container between two mutations doesn't count as
 * movement. Running layout animations are canceled before each new pass and
 * on disposal so measurements always see untransformed layout positions. A
 * child interrupted mid-move starts its next move from where it is on screen.
 *
 * @returns A function that disconnects the observer and cancels running animations.
 * @example
 * ```ts
 * const dispose = autoLayout(list, { layout: "snappy", enter: "fade" })
 * ```
 */
export function autoLayout(container: Element, options: NaosAutoLayoutOptions = {}): () => void {
  if (typeof MutationObserver !== "function") return () => undefined

  const timing = spring(options.layout ?? "snappy")
  const positions = new Map<Element, NaosFlipRect>()
  // Viewport rects too: a child that stayed put on screen (a sticky header in
  // a scrolled container) didn't visibly move, whatever its content position.
  const viewportPositions = new Map<Element, BoundingBox>()
  const running = new Map<Animation, Element | null | undefined>()
  let disposed = false
  let mediaQuery: MediaQueryList | null = null

  const track = (animation: Animation, element: Element | null | undefined) => {
    running.set(animation, element)
    const untrack = () => running.delete(animation)
    animation.finished?.then(untrack, untrack)
  }

  const cancelRunning = () => {
    for (const animation of running.keys()) animation.cancel()
    running.clear()
  }

  const measureChildren = (): DOMRectReadOnly | undefined => {
    positions.clear()
    viewportPositions.clear()
    const { origin, rect: containerRect } = measureContainerOrigin(container)
    for (const child of container.children) {
      if (typeof child.getBoundingClientRect !== "function") continue
      const rect = child.getBoundingClientRect()
      positions.set(child, { left: rect.left - origin.left, top: rect.top - origin.top })
      viewportPositions.set(child, toBoundingBox(rect))
    }
    return containerRect
  }

  const onReducedMotionChange = (event?: { matches?: boolean }) => {
    if (disposed) return
    const reduced =
      typeof event?.matches === "boolean"
        ? event.matches
        : (mediaQuery?.matches ?? prefersReducedMotion())
    if (reduced) {
      if (running.size > 0) cancelRunning()
      positions.clear()
      viewportPositions.clear()
      return
    }
    measureChildren()
  }

  const pass = (records: MutationRecord[]) => {
    if (disposed) return
    if (shouldSkipMotion(options.reducedMotion)) {
      if (running.size > 0) cancelRunning()
      if (positions.size > 0) {
        positions.clear()
        viewportPositions.clear()
      }
      return
    }

    const previous = new Map(positions)
    const previousViewport = new Map(viewportPositions)
    // A child still moving is on screen at its new layout position plus the
    // running move's offset. Read it before canceling, so an interrupted move
    // continues from where the child is instead of jumping back to its
    // previous layout position first (#345). Enter animations aren't tracked
    // here: their scale isn't an offset.
    const animated = new Map<Element, DOMRect>()
    for (const [animation, element] of running) {
      if (
        element &&
        isRunning(animation) &&
        !animated.has(element) &&
        element.parentElement === container
      ) {
        animated.set(element, element.getBoundingClientRect())
      }
    }
    cancelRunning()
    const containerRect = measureChildren()
    const visibleRect = getVisibleRect(container, containerRect)

    const added = new Set<Element>()
    for (const record of records) {
      for (const node of record.addedNodes) {
        if (isElementNode(node) && node.parentElement === container && !previous.has(node)) {
          added.add(node)
        }
      }
    }

    const firstRects = new Map<Element, NaosFlipRect>()
    for (const child of container.children) {
      let firstRect = previous.get(child)
      if (firstRect == null) continue
      const before = previousViewport.get(child)
      const now = viewportPositions.get(child)
      const visual = animated.get(child)
      if (
        before &&
        now &&
        !isMoved({ deltaX: before.left - now.left, deltaY: before.top - now.top })
      ) {
        // The layout stayed put on screen. A child still moving finishes the
        // rest of its move from where it is.
        if (!visual) continue
        firstRect = positions.get(child)!
      }
      if (visual && now) {
        // The running move's offset from the layout is what the child was
        // showing; start the new move from there.
        firstRect = {
          left: firstRect.left + visual.left - now.left,
          top: firstRect.top + visual.top - now.top,
        }
      }
      const lastRect = positions.get(child)
      if (lastRect != null) {
        const deltaX = firstRect.left - lastRect.left
        const deltaY = firstRect.top - lastRect.top
        if (!isMoved({ deltaX, deltaY })) continue
        if (visibleRect != null && now != null) {
          const startBox = offsetBoundingBox(now, deltaX, deltaY)
          if (!rectsIntersect(startBox, visibleRect) && !rectsIntersect(now, visibleRect)) {
            continue
          }
        }
      }
      firstRects.set(child, firstRect)
    }

    // Batch enter transform reads before flipMovedElements() starts any
    // animate() writes, preventing interleaved style recalculations.
    const enter = options.enter ?? false
    const enterTargets: Array<{ baseTransform: string; element: Element }> = []
    if (enter !== false && added.size > 0) {
      for (const element of added) {
        if (element.parentElement !== container || typeof element.animate !== "function") continue
        if (visibleRect != null) {
          const now = viewportPositions.get(element)
          if (now != null && !rectsIntersect(now, visibleRect)) continue
        }
        enterTargets.push({
          baseTransform: enter === "fade-scale" ? transformForElement(element) : "none",
          element,
        })
      }
    }

    for (const animation of flipMovedElements(firstRects, {
      duration: timing.duration,
      easing: timing.easing,
      // The pass already measured current layout; skip a second read per child.
      lastRects: positions,
      reducedMotion: options.reducedMotion,
    })) {
      track(animation, (animation.effect as KeyframeEffect | null)?.target)
    }

    if (enter === false) return
    for (const { baseTransform, element } of enterTargets) {
      track(
        element.animate(enterKeyframes(enter, baseTransform), {
          duration: timing.duration,
          easing: timing.easing,
        }),
        null,
      )
    }
  }

  const observer = new MutationObserver(pass)
  const dispose = () => {
    if (disposed) return
    disposed = true
    observer.disconnect()
    if (mediaQuery != null) {
      if (typeof mediaQuery.removeEventListener === "function") {
        mediaQuery.removeEventListener("change", onReducedMotionChange)
      } else if (typeof mediaQuery.removeListener === "function") {
        mediaQuery.removeListener(onReducedMotionChange)
      }
      mediaQuery = null
    }
    cancelRunning()
    positions.clear()
    viewportPositions.clear()
    options.signal?.removeEventListener("abort", dispose)
  }

  if (options.signal?.aborted) {
    dispose()
    return dispose
  }

  if ((options.reducedMotion ?? "media") === "media") {
    mediaQuery = getReducedMotionMediaQuery()
    if (mediaQuery != null) {
      if (typeof mediaQuery.addEventListener === "function") {
        mediaQuery.addEventListener("change", onReducedMotionChange)
      } else if (typeof mediaQuery.addListener === "function") {
        mediaQuery.addListener(onReducedMotionChange)
      }
    }
  }

  const initiallyReduced =
    options.reducedMotion === true ||
    (options.reducedMotion !== false && (mediaQuery?.matches ?? false))
  if (!initiallyReduced) {
    measureChildren()
  }
  observer.observe(container, { childList: true })
  options.signal?.addEventListener("abort", dispose, { once: true })
  return dispose
}

/**
 * Viewport position of the container's scroll content origin plus the measured
 * container rect. Child rects minus this origin don't change when the page, an
 * ancestor or the container itself scrolls. Scroll offsets are in the
 * container's own CSS pixels, so they're scaled to viewport pixels when the
 * container or an ancestor is scaled.
 */
function measureContainerOrigin(container: Element): {
  origin: NaosFlipRect
  rect: DOMRectReadOnly | undefined
} {
  const rect =
    typeof container.getBoundingClientRect === "function"
      ? container.getBoundingClientRect()
      : undefined
  const scale = renderedScale(container, rect)
  return {
    origin: {
      left: (rect?.left ?? 0) - (container.scrollLeft || 0) * scale.x,
      top: (rect?.top ?? 0) - (container.scrollTop || 0) * scale.y,
    },
    rect,
  }
}

function getReducedMotionMediaQuery(): MediaQueryList | null {
  if (typeof globalThis.matchMedia !== "function") return null
  try {
    return globalThis.matchMedia(REDUCED_MOTION_QUERY)
  } catch {
    return null
  }
}

function getViewportRect(margin = 0): BoundingBox | null {
  const win =
    typeof globalThis.window === "object" && globalThis.window != null
      ? globalThis.window
      : (globalThis as { innerHeight?: unknown; innerWidth?: unknown })
  const width = typeof win.innerWidth === "number" ? win.innerWidth : 0
  const height = typeof win.innerHeight === "number" ? win.innerHeight : 0
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return null
  }
  return {
    bottom: height + margin,
    left: -margin,
    right: width + margin,
    top: -margin,
  }
}

function getVisibleRect(
  container: Element,
  containerRect: DOMRectReadOnly | undefined,
): BoundingBox | null {
  let visible = getViewportRect(VIEWPORT_CULL_MARGIN)

  if (containerRect != null && typeof globalThis.getComputedStyle === "function") {
    const dim = rectDimensions(containerRect)
    if (dim.width > 0 && dim.height > 0) {
      let style: CSSStyleDeclaration | undefined
      try {
        style = globalThis.getComputedStyle(container)
      } catch {
        style = undefined
      }
      if (style != null) {
        const clipsX = isClippingOverflow(style.overflowX || style.overflow)
        const clipsY = isClippingOverflow(style.overflowY || style.overflow)
        if (clipsX || clipsY) {
          const clipLeft = clipsX ? containerRect.left - VIEWPORT_CULL_MARGIN : -Infinity
          const clipRight = clipsX
            ? containerRect.left + dim.width + VIEWPORT_CULL_MARGIN
            : Infinity
          const clipTop = clipsY ? containerRect.top - VIEWPORT_CULL_MARGIN : -Infinity
          const clipBottom = clipsY
            ? containerRect.top + dim.height + VIEWPORT_CULL_MARGIN
            : Infinity
          visible =
            visible == null
              ? { bottom: clipBottom, left: clipLeft, right: clipRight, top: clipTop }
              : {
                  bottom: Math.min(visible.bottom, clipBottom),
                  left: Math.max(visible.left, clipLeft),
                  right: Math.min(visible.right, clipRight),
                  top: Math.max(visible.top, clipTop),
                }
        }
      }
    }
  }

  return visible
}

function isClippingOverflow(value: string | undefined) {
  return value === "hidden" || value === "clip" || value === "scroll" || value === "auto"
}

function rectDimensions(rect: RectLike) {
  const hasWidth =
    (typeof rect.width === "number" && Number.isFinite(rect.width)) ||
    (typeof rect.right === "number" && Number.isFinite(rect.right))
  const hasHeight =
    (typeof rect.height === "number" && Number.isFinite(rect.height)) ||
    (typeof rect.bottom === "number" && Number.isFinite(rect.bottom))
  const width =
    typeof rect.width === "number" && Number.isFinite(rect.width)
      ? Math.max(0, rect.width)
      : typeof rect.right === "number" && Number.isFinite(rect.right)
        ? Math.max(0, rect.right - rect.left)
        : 0
  const height =
    typeof rect.height === "number" && Number.isFinite(rect.height)
      ? Math.max(0, rect.height)
      : typeof rect.bottom === "number" && Number.isFinite(rect.bottom)
        ? Math.max(0, rect.bottom - rect.top)
        : 0
  return { hasHeight, hasWidth, height, width }
}

function toBoundingBox(rect: RectLike): BoundingBox {
  const { height, width } = rectDimensions(rect)
  return {
    bottom: rect.top + height,
    left: rect.left,
    right: rect.left + width,
    top: rect.top,
  }
}

function offsetBoundingBox(box: BoundingBox, deltaX: number, deltaY: number): BoundingBox {
  return {
    bottom: box.bottom + deltaY,
    left: box.left + deltaX,
    right: box.right + deltaX,
    top: box.top + deltaY,
  }
}

function rectsIntersect(a: BoundingBox, b: BoundingBox) {
  return a.right >= b.left && a.left <= b.right && a.bottom >= b.top && a.top <= b.bottom
}

function isMoveVisible(firstRect: RectLike, lastRect: RectLike, visibleRect: BoundingBox): boolean {
  const firstDim = rectDimensions(firstRect)
  const lastDim = rectDimensions(lastRect)
  const firstBox: BoundingBox = {
    bottom: firstRect.top + (firstDim.hasHeight ? firstDim.height : lastDim.height),
    left: firstRect.left,
    right: firstRect.left + (firstDim.hasWidth ? firstDim.width : lastDim.width),
    top: firstRect.top,
  }
  const lastBox: BoundingBox = {
    bottom: lastRect.top + (lastDim.hasHeight ? lastDim.height : firstDim.height),
    left: lastRect.left,
    right: lastRect.left + (lastDim.hasWidth ? lastDim.width : firstDim.width),
    top: lastRect.top,
  }
  return rectsIntersect(firstBox, visibleRect) || rectsIntersect(lastBox, visibleRect)
}

/**
 * Rendered size over layout size. `offset*` values are rounded to whole
 * pixels, so a difference of under a pixel is rounding, not a transform. That
 * makes the scale approximate for transformed elements with fractional sizes
 * or a scale within a pixel of 1; the leftover error is under a pixel per
 * element size of distance. An element without a size counts as unscaled.
 */
function renderedScale(element: Element | null, rect: DOMRectReadOnly | undefined) {
  const { offsetHeight, offsetWidth } = (element ?? {}) as Partial<HTMLElement>
  const ratio = (rendered: number | undefined, layout: number | undefined) =>
    !rendered || !layout || Math.abs(rendered - layout) < 1 ? 1 : rendered / layout
  return { x: ratio(rect?.width, offsetWidth), y: ratio(rect?.height, offsetHeight) }
}

function isElementNode(node: Node): node is Element {
  return node.nodeType === 1
}

function enterKeyframes(preset: NaosAutoLayoutEnterPreset, baseTransform = "none"): Keyframe[] {
  if (preset === "fade") {
    return [{ opacity: 0 }, { opacity: 1 }]
  }
  const fromTransform = baseTransform === "none" ? "scale(0.96)" : `scale(0.96) ${baseTransform}`
  const toTransform = baseTransform === "none" ? "scale(1)" : baseTransform
  return [
    { opacity: 0, transform: fromTransform },
    { opacity: 1, transform: toTransform },
  ]
}

function getPendingAnimations(element: Element, subtree: boolean) {
  try {
    return element
      .getAnimations({ subtree })
      .filter(
        (animation) =>
          animation.playState !== "finished" &&
          animation.playState !== "idle" &&
          !isInfiniteAnimation(animation),
      )
  } catch {
    return []
  }
}

/** Infinite animations (a spinner, a pulse) never finish, so waiting on them only hits the timeout. */
function isInfiniteAnimation(animation: Animation) {
  try {
    return animation.effect?.getComputedTiming().endTime === Infinity
  } catch {
    return false
  }
}

function shouldSkipMotion(reducedMotion: NaosReducedMotionPreference = "media") {
  if (reducedMotion === true) return true
  if (reducedMotion === false) return false
  return prefersReducedMotion()
}

const SPRING_OPTION_RULES: Record<keyof NaosSpringOptions, (value: number) => boolean> = {
  damping: (value) => value >= 0,
  initialVelocity: () => true,
  mass: (value) => value > 0,
  maxDuration: (value) => value > 0,
  restDelta: (value) => value >= 0,
  restSpeed: (value) => value >= 0,
  sampleCount: () => true,
  stiffness: (value) => value > 0,
}

function resolveSpringOptions(
  options: NaosSpringOptions | NaosSpringPreset,
): RequiredSpringOptions {
  let base: NaosSpringOptions
  if (typeof options === "string") {
    if (Object.hasOwn(motionTokens.springs, options)) {
      base = motionTokens.springs[options]
    } else {
      warnSpringOption(`unknown spring preset "${String(options)}"; using "smooth"`)
      base = motionTokens.springs.smooth
    }
  } else {
    base = validSpringOptions(options ?? {})
  }
  return {
    damping: base.damping ?? motionTokens.springs.smooth.damping,
    initialVelocity: base.initialVelocity ?? 0,
    mass: base.mass ?? motionTokens.springs.smooth.mass,
    maxDuration: base.maxDuration ?? motionTokens.springs.smooth.maxDuration,
    restDelta: base.restDelta ?? 0.001,
    restSpeed: base.restSpeed ?? 0.001,
    sampleCount: base.sampleCount,
    stiffness: base.stiffness ?? motionTokens.springs.smooth.stiffness,
  }
}

/**
 * Drops option values that would produce a NaN or negative timing (which
 * makes `Element.animate()` throw), so they fall back to the defaults.
 */
function validSpringOptions(options: NaosSpringOptions): NaosSpringOptions {
  let valid: NaosSpringOptions | undefined
  for (const key of Object.keys(SPRING_OPTION_RULES) as Array<keyof NaosSpringOptions>) {
    const value: unknown = options[key]
    if (value === undefined) continue
    if (typeof value === "number" && Number.isFinite(value) && SPRING_OPTION_RULES[key](value)) {
      continue
    }
    warnSpringOption(`invalid spring option ${key}: ${String(value)}; using the default`)
    valid ??= { ...options }
    delete valid[key]
  }
  return valid ?? options
}

function warnSpringOption(message: string) {
  if (warnedSpringOptions.has(message)) return
  warnedSpringOptions.add(message)
  console.warn(`naos-ui: ${message}.`)
}

function clampSampleCount(sampleCount: number | undefined) {
  return Math.max(2, Math.min(80, Math.round(sampleCount ?? DEFAULT_SPRING_SAMPLE_COUNT)))
}

function resolveSpringMotionTokenOptions(
  options: NaosSpringMotionTokenOptions | NaosSpringPreset,
): Required<Pick<NaosSpringMotionTokenOptions, "kind">> &
  (
    | { options: NaosSpringOptions; preset?: undefined }
    | { options?: undefined; preset: NaosSpringPreset }
  ) {
  if (typeof options === "string") {
    return { kind: "transition", preset: options }
  }

  if (options.options != null) {
    return {
      kind: options.kind ?? "transition",
      options: normalizeSpringOptions(options.options),
    }
  }

  return {
    kind: options.kind ?? "transition",
    preset: options.preset ?? "smooth",
  }
}

function normalizeSpringOptions(options: NaosSpringOptions) {
  const resolved = resolveSpringOptions(options)
  return {
    damping: resolved.damping,
    initialVelocity: resolved.initialVelocity,
    mass: resolved.mass,
    maxDuration: resolved.maxDuration,
    restDelta: resolved.restDelta,
    restSpeed: resolved.restSpeed,
    sampleCount: clampSampleCount(resolved.sampleCount),
    stiffness: resolved.stiffness,
  }
}

function formatSpringMotionTokenCss(options: {
  className: string
  duration: number
  easing: string
  kind: NaosMotionTokenKind
}) {
  return [
    `.${options.className} {`,
    `  --naos-${options.kind}-motion-duration: ${options.duration}ms;`,
    `  --naos-${options.kind}-motion-easing: ${options.easing};`,
    `}`,
  ].join("\n")
}

function hashMotionTokenSignature(signature: string) {
  let hash = 2166136261
  for (let index = 0; index < signature.length; index += 1) {
    hash ^= signature.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0).toString(36)
}

type SpringState = {
  displacement: number
  velocity: number
}

type SpringSolver = (seconds: number) => SpringState

/**
 * Closed-form analytical solution for `m·x'' + c·x' + k·x = 0` with
 * `x(0) = -1` (displacement from target 1) and `x'(0) = initialVelocity`.
 * Evaluates both displacement and velocity at any time `t` in O(1).
 */
function createSpringSolver(options: RequiredSpringOptions): SpringSolver | null {
  const { damping, initialVelocity, mass, stiffness } = options
  const sqrtStiffness = Math.sqrt(stiffness)
  const sqrtMass = Math.sqrt(mass)
  const omega0 = sqrtStiffness / sqrtMass
  const dampingDenom = 2 * sqrtStiffness * sqrtMass
  if (
    !Number.isFinite(omega0) ||
    omega0 <= 0 ||
    !Number.isFinite(dampingDenom) ||
    dampingDenom <= 0
  ) {
    return null
  }
  const zeta = damping / dampingDenom
  if (!Number.isFinite(zeta) || zeta < 0) {
    return null
  }

  if (Math.abs(zeta - 1) <= CRITICAL_DAMPING_EPSILON) {
    // Critically damped: x(t) = e^(-ω₀·t) · (-1 + (v₀ - ω₀)·t)
    const coeffB = initialVelocity - omega0
    const velSlope = omega0 * coeffB
    if (!Number.isFinite(coeffB) || !Number.isFinite(velSlope)) return null
    return (seconds) => {
      const decay = Math.exp(-omega0 * seconds)
      return {
        displacement: decay * (-1 + coeffB * seconds),
        velocity: decay * (initialVelocity - velSlope * seconds),
      }
    }
  }

  if (zeta < 1) {
    // Underdamped (including undamped ζ = 0):
    // x(t) = e^(-α·t) · (-cos(ω_d·t) + B·sin(ω_d·t))
    const alpha = zeta * omega0
    const omegaD = omega0 * Math.sqrt(1 - zeta * zeta)
    const coeffB = (initialVelocity - alpha) / omegaD
    const velSin = (omega0 * omega0 - alpha * initialVelocity) / omegaD
    if (
      !Number.isFinite(omegaD) ||
      omegaD <= 0 ||
      !Number.isFinite(coeffB) ||
      !Number.isFinite(velSin)
    ) {
      return null
    }
    return (seconds) => {
      const decay = Math.exp(-alpha * seconds)
      const cos = Math.cos(omegaD * seconds)
      const sin = Math.sin(omegaD * seconds)
      return {
        displacement: decay * (-cos + coeffB * sin),
        velocity: decay * (initialVelocity * cos + velSin * sin),
      }
    }
  }

  // Overdamped: x(t) = C₁·e^(r₁·t) + C₂·e^(r₂·t), r₁ < 0, r₂ < 0.
  // Use r₁ = -ω₀ / (ζ + √(ζ² - 1)) to avoid cancellation for large ζ.
  const rootTerm = zeta > 1e8 ? zeta : Math.sqrt(zeta * zeta - 1)
  const gamma = omega0 * rootTerm
  const r1 = -omega0 / (zeta + rootTerm)
  const r2 = -omega0 * (zeta + rootTerm)
  const c1 = (initialVelocity + r2) / (2 * gamma)
  const c2 = (-initialVelocity - r1) / (2 * gamma)
  if (
    !Number.isFinite(r1) ||
    !Number.isFinite(r2) ||
    !Number.isFinite(c1) ||
    !Number.isFinite(c2)
  ) {
    return null
  }
  return (seconds) => {
    const e1 = Math.exp(r1 * seconds)
    const e2 = Math.exp(r2 * seconds)
    return {
      displacement: c1 * e1 + c2 * e2,
      velocity: r1 * c1 * e1 + r2 * c2 * e2,
    }
  }
}

function springDuration(options: RequiredSpringOptions, solver: SpringSolver) {
  const maxDurationSeconds = options.maxDuration / 1000
  const isAtRest = (seconds: number) => {
    const state = solver(seconds)
    return (
      Math.abs(state.displacement) <= options.restDelta &&
      Math.abs(state.velocity) <= options.restSpeed
    )
  }

  if (isAtRest(0)) return 0

  // Mechanical energy E(t) = k·x² + m·v² (scaled by max(k, m) to prevent
  // intermediate overflow) is monotonically non-increasing for every damped
  // spring (E'(t) = -2c·v² <= 0).
  // - Before E(t) <= k·restDelta² + m·restSpeed², resting is impossible.
  // - Once E(t) <= min(k·restDelta², m·restSpeed²), resting is guaranteed.
  const energyScale = Math.max(options.stiffness, options.mass)
  const kNorm = options.stiffness / energyScale
  const mNorm = options.mass / energyScale
  const energy = (seconds: number) => {
    const state = solver(seconds)
    return kNorm * state.displacement * state.displacement + mNorm * state.velocity * state.velocity
  }
  const restEnergyUpper =
    kNorm * options.restDelta * options.restDelta + mNorm * options.restSpeed * options.restSpeed
  const endEnergy = energy(maxDurationSeconds)
  if (!Number.isFinite(endEnergy) || endEnergy > restEnergyUpper) {
    return maxDurationSeconds
  }

  let low = 0
  let high = maxDurationSeconds
  for (let iteration = 0; iteration < 24; iteration += 1) {
    const mid = (low + high) / 2
    if (energy(mid) <= restEnergyUpper) high = mid
    else low = mid
  }
  const searchStart = low

  const restEnergyLower = Math.min(
    kNorm * options.restDelta * options.restDelta,
    mNorm * options.restSpeed * options.restSpeed,
  )
  let searchEnd = maxDurationSeconds
  if (restEnergyLower > 0 && endEnergy <= restEnergyLower) {
    let gLow = searchStart
    let gHigh = maxDurationSeconds
    for (let iteration = 0; iteration < 24; iteration += 1) {
      const mid = (gLow + gHigh) / 2
      if (energy(mid) <= restEnergyLower) gHigh = mid
      else gLow = mid
    }
    searchEnd = gHigh
  }

  const startMs = Math.floor(searchStart * 1000)
  const endMs = Math.min(Math.ceil(searchEnd * 1000), Math.ceil(maxDurationSeconds * 1000))
  const spanMs = endMs - startMs
  if (spanMs <= 2000) {
    for (let ms = startMs; ms <= endMs; ms += 1) {
      const seconds = Math.min(ms / 1000, maxDurationSeconds)
      if (isAtRest(seconds)) return seconds
    }
    return maxDurationSeconds
  }

  // Fallback for huge spans (e.g. very large maxDuration with restDelta = 0):
  // bounded coarse scan followed by 1ms refinement.
  const coarseStep = spanMs / 1000
  let prev = searchStart
  for (let index = 1; index <= 1000; index += 1) {
    const next = Math.min((startMs + coarseStep * index) / 1000, maxDurationSeconds)
    if (isAtRest(next)) {
      const refineStart = Math.floor(prev * 1000)
      const refineEnd = Math.ceil(next * 1000)
      for (let ms = refineStart; ms <= refineEnd; ms += 1) {
        const seconds = Math.min(ms / 1000, maxDurationSeconds)
        if (isAtRest(seconds)) return seconds
      }
      return next
    }
    prev = next
  }

  return maxDurationSeconds
}

function formatProgress(value: number) {
  return Number(value.toFixed(4)).toString()
}

function formatPx(value: number) {
  return `${Number(value.toFixed(3))}px`
}

function transformForElement(element: Element) {
  if (typeof globalThis.getComputedStyle !== "function") return "none"
  try {
    return globalThis.getComputedStyle(element).transform || "none"
  } catch {
    return "none"
  }
}

function transformWithOffset(baseTransform: string, deltaX: number, deltaY: number) {
  const offset = `translate(${formatPx(deltaX)}, ${formatPx(deltaY)})`
  return baseTransform === "none" ? offset : `${offset} ${baseTransform}`
}

type BoundingBox = {
  bottom: number
  left: number
  right: number
  top: number
}

type RectLike = NaosFlipRect &
  Partial<Pick<DOMRectReadOnly, "bottom" | "height" | "right" | "width">>

type RequiredSpringOptions = Required<Omit<NaosSpringOptions, "sampleCount">> &
  Pick<NaosSpringOptions, "sampleCount">
