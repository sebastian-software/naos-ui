/** `true` skips motion, `false` always animates, `"media"` (default) follows `prefers-reduced-motion`. */
export type NaosReducedMotionPreference = boolean | "media"

/** Options for {@link waitForAnimations}. */
export type NaosAnimationWaitOptions = {
  /** Resolve at once when motion is reduced. Defaults to `"media"`. */
  reducedMotion?: NaosReducedMotionPreference
  /** Resolve early when the signal aborts. */
  signal?: AbortSignal | null
  /** Include animations of descendants. Defaults to `true`. */
  subtree?: boolean
  /** Resolve after this many milliseconds at the latest, or never with `false`. Defaults to 4000. */
  timeout?: false | number
}

/** Physical spring parameters. Missing or invalid values fall back to the defaults. */
export type NaosSpringOptions = {
  damping?: number
  initialVelocity?: number
  mass?: number
  maxDuration?: number
  restDelta?: number
  restSpeed?: number
  sampleCount?: number
  stiffness?: number
}

/** Name of a spring preset in {@link motionTokens}: `"gentle"`, `"smooth"` or `"snappy"`. */
export type NaosSpringPreset = keyof typeof motionTokens.springs

/** Spring as CSS timing: `duration` in milliseconds and a `linear(…)` `easing`. */
export type NaosSpringTiming = {
  duration: number
  easing: string
}

/** Which `--naos-<kind>-motion-*` custom properties a motion token sets. */
export type NaosMotionTokenKind = "layout" | "presence" | "transition"

/** Options for the spring motion token helpers. `kind` defaults to `"transition"`. */
export type NaosSpringMotionTokenOptions = {
  kind?: NaosMotionTokenKind
  preset?: NaosSpringPreset
  options?: NaosSpringOptions
}

/** A spring motion token: timing plus its class name and CSS rule. */
export type NaosSpringMotionToken = NaosSpringTiming & {
  className: string
  css: string
}

/** The part of a rect FLIP compares: any `DOMRectReadOnly` fits. */
export type NaosFlipRect = Pick<DOMRectReadOnly, "left" | "top">

/** Options for {@link flipMovedElements}. */
export type NaosFlipOptions = {
  duration?: number
  easing?: string
  /**
   * Pre-measured current rects, in the same coordinate space as the first
   * rects; elements missing here are measured live (viewport space). The
   * caller owns these measurements: cancel running FLIP animations on those
   * elements before measuring (as `autoLayout()` does), because
   * `flipMovedElements()` leaves them alone.
   */
  lastRects?: ReadonlyMap<Element, NaosFlipRect>
  reducedMotion?: NaosReducedMotionPreference
}

/** Enter animation for children {@link autoLayout} sees added. */
export type NaosAutoLayoutEnterPreset = "fade" | "fade-scale"

/** Options for {@link autoLayout}. */
export type NaosAutoLayoutOptions = {
  /** Animate added children in. Off by default. */
  enter?: NaosAutoLayoutEnterPreset | false
  /** Spring for layout moves. Defaults to `"snappy"`. */
  layout?: NaosSpringPreset | NaosSpringOptions
  /** Skip animation when motion is reduced. Defaults to `"media"`. */
  reducedMotion?: NaosReducedMotionPreference
  /** Dispose the controller when the signal aborts. */
  signal?: AbortSignal | null
}

const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)"
const DEFAULT_ANIMATION_TIMEOUT = 4000
const DEFAULT_SPRING_SAMPLE_COUNT = 24
const SPRING_STEP_SECONDS = 1 / 1000

const springPresetTimings = new Map<NaosSpringPreset, NaosSpringTiming>()
const warnedSpringOptions = new Set<string>()
// The FLIP animation each element is currently running, so a later FLIP pass
// can cancel it before measuring instead of baking its transform in.
const runningFlipAnimations = new WeakMap<Element, Animation>()

/** Built-in spring presets. */
export const motionTokens = {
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
} as const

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
    if (timeoutMs !== false) {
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
  return computeSpringTiming(resolveSpringOptions(options))
}

function computeSpringTiming(resolved: RequiredSpringOptions): NaosSpringTiming {
  const duration = springDuration(resolved)
  const sampleCount = clampSampleCount(resolved.sampleCount)
  const samples = Array.from({ length: sampleCount }, (_, index) =>
    springValueAt(resolved, duration * (index / (sampleCount - 1))),
  )
  // Valid options can still be too stiff for the fixed-step simulation (for
  // example a tiny mass): it diverges and can overflow to NaN, which makes
  // animate() throw. A damped spring never gains energy, so its distance from
  // the target can't exceed sqrt(1 + m·v0²/k); anything well past that is
  // numerical blow-up, not a real overshoot.
  const maxDistance =
    1.5 * Math.sqrt(1 + (resolved.mass * resolved.initialVelocity ** 2) / resolved.stiffness)
  if (
    !Number.isFinite(duration) ||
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

/**
 * Generate a deterministic class name and CSS rule that set
 * `--naos-<kind>-motion-duration` and `--naos-<kind>-motion-easing` for a spring.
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

/** Return only the class name of {@link springMotionToken}. */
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

/** Return only the CSS rule of {@link springMotionToken}. */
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
 * snap and doesn't bake the old transform into the new keyframes.
 */
export function flipMovedElements(
  firstRects: ReadonlyMap<Element, NaosFlipRect>,
  options: NaosFlipOptions = {},
): Animation[] {
  if (shouldSkipMotion(options.reducedMotion)) return []

  type Move = { deltaX: number; deltaY: number; element: Element; firstRect: NaosFlipRect }
  const moves: Move[] = []
  const interrupted: Move[] = []

  // Read pass: every current rect, with running animations still applied.
  for (const [element, firstRect] of firstRects) {
    const providedLastRect = options.lastRects?.get(element)
    if (
      typeof element.animate !== "function" ||
      (providedLastRect == null && typeof element.getBoundingClientRect !== "function")
    ) {
      continue
    }

    const lastRect = providedLastRect ?? element.getBoundingClientRect()
    const move = {
      deltaX: firstRect.left - lastRect.left,
      deltaY: firstRect.top - lastRect.top,
      element,
      firstRect,
    }
    if (isMoved(move)) moves.push(move)
    if (providedLastRect == null && isRunning(runningFlipAnimations.get(element))) {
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
    move.deltaX = move.firstRect.left - lastRect.left
    move.deltaY = move.firstRect.top - lastRect.top
  }

  const baseTransforms = moves.map((move) =>
    isMoved(move) ? transformForElement(move.element) : "",
  )

  const timing = options.duration == null || options.easing == null ? spring("snappy") : undefined
  const duration = options.duration ?? timing?.duration
  const easing = options.easing ?? timing?.easing
  const animations: Animation[] = []

  // Write pass.
  moves.forEach(({ deltaX, deltaY, element }, index) => {
    if (!isMoved({ deltaX, deltaY })) return
    const baseTransform = baseTransforms[index]!
    const fromTransform = transformWithOffset(baseTransform, deltaX, deltaY)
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
 * and newly added children can opt into a modest enter animation. Layout
 * moves are the primary use case — exit animations and resize tracking are
 * intentionally out of scope for this first iteration.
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
  const viewportPositions = new Map<Element, NaosFlipRect>()
  const running = new Map<Animation, Element | null | undefined>()
  let disposed = false

  const track = (animation: Animation, element: Element | null | undefined) => {
    running.set(animation, element)
    const untrack = () => running.delete(animation)
    animation.finished?.then(untrack, untrack)
  }

  const cancelRunning = () => {
    for (const animation of running.keys()) animation.cancel()
    running.clear()
  }

  const measureChildren = () => {
    positions.clear()
    viewportPositions.clear()
    const origin = contentOrigin(container)
    for (const child of container.children) {
      if (typeof child.getBoundingClientRect !== "function") continue
      const rect = child.getBoundingClientRect()
      positions.set(child, { left: rect.left - origin.left, top: rect.top - origin.top })
      viewportPositions.set(child, { left: rect.left, top: rect.top })
    }
  }

  const pass = (records: MutationRecord[]) => {
    if (disposed) return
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
    measureChildren()
    if (shouldSkipMotion(options.reducedMotion)) return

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
      firstRects.set(child, firstRect)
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

    const enter = options.enter ?? false
    if (enter === false) return
    for (const element of added) {
      if (element.parentElement !== container || typeof element.animate !== "function") continue
      track(
        element.animate(enterKeyframes(element, enter), {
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
    cancelRunning()
    positions.clear()
    viewportPositions.clear()
    options.signal?.removeEventListener("abort", dispose)
  }

  if (options.signal?.aborted) {
    dispose()
    return dispose
  }

  measureChildren()
  observer.observe(container, { childList: true })
  options.signal?.addEventListener("abort", dispose, { once: true })
  return dispose
}

/**
 * Viewport position of the container's scroll content origin. Child rects
 * minus this origin don't change when the page, an ancestor or the container
 * itself scrolls. Scroll offsets are in the container's own CSS pixels, so
 * they're scaled to viewport pixels when the container or an ancestor is
 * scaled.
 */
function contentOrigin(container: Element): NaosFlipRect {
  const rect =
    typeof container.getBoundingClientRect === "function"
      ? container.getBoundingClientRect()
      : undefined
  const { offsetHeight, offsetWidth } = container as Partial<HTMLElement>
  const scaleX = renderedScale(rect?.width, offsetWidth)
  const scaleY = renderedScale(rect?.height, offsetHeight)
  return {
    left: (rect?.left ?? 0) - (container.scrollLeft || 0) * scaleX,
    top: (rect?.top ?? 0) - (container.scrollTop || 0) * scaleY,
  }
}

/**
 * Rendered size over layout size. `offset*` values are rounded to whole
 * pixels, so a difference of under a pixel is rounding, not a transform. That
 * makes the scale approximate for transformed containers with fractional
 * sizes or a scale within a pixel of 1; the leftover error is under a pixel
 * per container size of scroll distance.
 */
function renderedScale(rendered: number | undefined, layout: number | undefined) {
  if (rendered == null || !layout || Math.abs(rendered - layout) < 1) return 1
  return rendered / layout
}

function isElementNode(node: Node): node is Element {
  return node.nodeType === 1
}

function enterKeyframes(element: Element, preset: NaosAutoLayoutEnterPreset): Keyframe[] {
  if (preset === "fade") {
    return [{ opacity: 0 }, { opacity: 1 }]
  }
  const baseTransform = transformForElement(element)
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

function springDuration(options: RequiredSpringOptions) {
  let value = 0
  let velocity = options.initialVelocity
  const maxDurationSeconds = options.maxDuration / 1000

  for (let elapsed = 0; elapsed <= maxDurationSeconds; elapsed += SPRING_STEP_SECONDS) {
    if (Math.abs(1 - value) <= options.restDelta && Math.abs(velocity) <= options.restSpeed) {
      return elapsed
    }

    const acceleration =
      (-options.stiffness * (value - 1) - options.damping * velocity) / options.mass
    velocity += acceleration * SPRING_STEP_SECONDS
    value += velocity * SPRING_STEP_SECONDS
  }

  return maxDurationSeconds
}

function springValueAt(options: RequiredSpringOptions, seconds: number) {
  let value = 0
  let velocity = options.initialVelocity

  for (let elapsed = 0; elapsed < seconds; elapsed += SPRING_STEP_SECONDS) {
    const step = Math.min(SPRING_STEP_SECONDS, seconds - elapsed)
    const acceleration =
      (-options.stiffness * (value - 1) - options.damping * velocity) / options.mass
    velocity += acceleration * step
    value += velocity * step
  }

  return value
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

type RequiredSpringOptions = Required<Omit<NaosSpringOptions, "sampleCount">> &
  Pick<NaosSpringOptions, "sampleCount">
