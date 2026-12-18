export type NaosReducedMotionPreference = boolean | "media"

export type NaosAnimationWaitOptions = {
  reducedMotion?: NaosReducedMotionPreference
  signal?: AbortSignal | null
  subtree?: boolean
  timeout?: false | number
}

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

export type NaosSpringPreset = keyof typeof motionTokens.springs

export type NaosSpringTiming = {
  duration: number
  easing: string
}

export type NaosMotionTokenKind = "layout" | "presence" | "transition"

export type NaosSpringMotionTokenOptions = {
  kind?: NaosMotionTokenKind
  preset?: NaosSpringPreset
  options?: NaosSpringOptions
}

export type NaosSpringMotionToken = NaosSpringTiming & {
  className: string
  css: string
}

/** The part of a rect FLIP compares: any `DOMRectReadOnly` fits. */
export type NaosFlipRect = Pick<DOMRectReadOnly, "left" | "top">

export type NaosFlipOptions = {
  duration?: number
  easing?: string
  /**
   * Pre-measured current rects, in the same coordinate space as the first
   * rects; elements missing here are measured live (viewport space).
   */
  lastRects?: ReadonlyMap<Element, NaosFlipRect>
  reducedMotion?: NaosReducedMotionPreference
}

export type NaosAutoLayoutEnterPreset = "fade" | "fade-scale"

export type NaosAutoLayoutOptions = {
  enter?: NaosAutoLayoutEnterPreset | false
  layout?: NaosSpringPreset | NaosSpringOptions
  reducedMotion?: NaosReducedMotionPreference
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

export function prefersReducedMotion(query = REDUCED_MOTION_QUERY) {
  if (typeof globalThis.matchMedia !== "function") return false
  try {
    return globalThis.matchMedia(query).matches
  } catch {
    return false
  }
}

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
  const values = Array.from({ length: sampleCount }, (_, index) => {
    const progress = index / (sampleCount - 1)
    return formatProgress(springValueAt(resolved, duration * progress))
  })

  values[0] = "0"
  values[values.length - 1] = "1"

  return {
    duration: Math.round(duration * 1000),
    easing: `linear(${values.join(", ")})`,
  }
}

export function springEasing(options: NaosSpringOptions | NaosSpringPreset = "smooth") {
  return spring(options).easing
}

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

export function springMotionTokenCss(
  options: NaosSpringMotionTokenOptions | NaosSpringPreset = "smooth",
) {
  const token = springMotionToken(options)
  return token.css
}

/**
 * Animates elements from their first rect to where they are now (FLIP).
 *
 * Works in three passes so a long list costs one style and layout flush
 * instead of one per element: cancel the FLIP animations a previous call
 * left running, read every current rect and base transform, then start the
 * new animations. A first rect measured mid-animation is the element's visual
 * position, so an interrupted move continues from where it is.
 */
export function flipMovedElements(
  firstRects: ReadonlyMap<Element, NaosFlipRect>,
  options: NaosFlipOptions = {},
): Animation[] {
  if (shouldSkipMotion(options.reducedMotion)) return []

  for (const element of firstRects.keys()) {
    const running = runningFlipAnimations.get(element)
    if (running == null) continue
    runningFlipAnimations.delete(element)
    if (running.playState !== "finished") running.cancel()
  }

  const moves: Array<{ baseTransform: string; deltaX: number; deltaY: number; element: Element }> =
    []
  for (const [element, firstRect] of firstRects) {
    const providedLastRect = options.lastRects?.get(element)
    if (
      typeof element.animate !== "function" ||
      (providedLastRect == null && typeof element.getBoundingClientRect !== "function")
    ) {
      continue
    }

    const lastRect = providedLastRect ?? element.getBoundingClientRect()
    const deltaX = firstRect.left - lastRect.left
    const deltaY = firstRect.top - lastRect.top
    if (Math.abs(deltaX) < 0.5 && Math.abs(deltaY) < 0.5) continue

    moves.push({ baseTransform: transformForElement(element), deltaX, deltaY, element })
  }
  if (moves.length === 0) return []

  const timing = options.duration == null || options.easing == null ? spring("snappy") : undefined
  const duration = options.duration ?? timing?.duration
  const easing = options.easing ?? timing?.easing
  const animations: Animation[] = []

  for (const { baseTransform, deltaX, deltaY, element } of moves) {
    const fromTransform = transformWithOffset(baseTransform, deltaX, deltaY)
    const toTransform = baseTransform === "none" ? "translate(0px, 0px)" : baseTransform
    const animation = element.animate([{ transform: fromTransform }, { transform: toTransform }], {
      duration,
      easing,
    })
    runningFlipAnimations.set(element, animation)
    animations.push(animation)
  }

  return animations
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
 * on disposal so measurements always see untransformed layout positions.
 */
export function autoLayout(container: Element, options: NaosAutoLayoutOptions = {}): () => void {
  if (typeof MutationObserver !== "function") return () => undefined

  const timing = spring(options.layout ?? "snappy")
  const positions = new Map<Element, NaosFlipRect>()
  const running = new Set<Animation>()
  let disposed = false

  const track = (animation: Animation) => {
    running.add(animation)
    const untrack = () => running.delete(animation)
    animation.finished?.then(untrack, untrack)
  }

  const cancelRunning = () => {
    for (const animation of running) animation.cancel()
    running.clear()
  }

  const measureChildren = () => {
    positions.clear()
    const origin = contentOrigin(container)
    for (const child of container.children) {
      if (typeof child.getBoundingClientRect !== "function") continue
      const rect = child.getBoundingClientRect()
      positions.set(child, { left: rect.left - origin.left, top: rect.top - origin.top })
    }
  }

  const pass = (records: MutationRecord[]) => {
    if (disposed) return
    const previous = new Map(positions)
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
      const firstRect = previous.get(child)
      if (firstRect) firstRects.set(child, firstRect)
    }

    for (const animation of flipMovedElements(firstRects, {
      duration: timing.duration,
      easing: timing.easing,
      // The pass already measured current layout; skip a second read per child.
      lastRects: positions,
      reducedMotion: options.reducedMotion,
    })) {
      track(animation)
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
 * itself scrolls.
 */
function contentOrigin(container: Element): NaosFlipRect {
  const rect =
    typeof container.getBoundingClientRect === "function"
      ? container.getBoundingClientRect()
      : undefined
  return {
    left: (rect?.left ?? 0) - (container.scrollLeft || 0),
    top: (rect?.top ?? 0) - (container.scrollTop || 0),
  }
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
