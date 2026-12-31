import { expect, test, type Page } from "@playwright/test"

// @naos-ui/motion's own tests use fake animations. These run it on the
// browser's: does the engine play the easing `spring()` writes, and does
// `waitForAnimations()` settle when it should? The animations run for a minute
// and are ended by hand, so no test depends on timing. A wait that never
// settles fails on the timeout.
test.describe.configure({ timeout: 15_000 })

async function open(page: Page) {
  await page.goto("/")
  await page.evaluate(async () => {
    const load = (id: string) => import(/* @vite-ignore */ `/@id/${id}`)
    const root = document.body.appendChild(document.createElement("div"))
    Object.assign(globalThis, {
      box: (parent = root) => parent.appendChild(document.createElement("div")),
      fade: (element: Element) => element.animate({ opacity: [0, 1] }, 60_000),
      motion: await load("@naos-ui/motion"),
      // Whether the promise settles within two frames.
      settles: (promise: Promise<unknown>) =>
        Promise.race([
          promise.then(() => true),
          new Promise((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve(false))),
          ),
        ]),
    })
  })
}

// Defined in the page by `open()`, for the code in `page.evaluate()`.
declare const box: (parent?: Element) => HTMLElement
declare const fade: (element: Element) => Animation
declare const motion: typeof import("@naos-ui/motion")
declare const settles: (promise: Promise<unknown>) => Promise<boolean>

test("spring() timings play back as the spring they describe", async ({ page }) => {
  await open(page)
  const results = await page.evaluate(() => {
    const { gentle, smooth, snappy } = motion.motionTokens.springs
    const bouncy = { damping: 8, mass: 1, maxDuration: 1500, stiffness: 200 }
    return [gentle, smooth, snappy, bouncy].map((spring) => {
      const timing = motion.spring(spring)
      const animation = fade(box())
      animation.effect!.updateTiming(timing)
      animation.pause()

      // Integrate the spring step by step, a tenth of a millisecond at a time,
      // and compare at the 24 points `spring()` samples. The last one is
      // pinned to the end.
      const step = 0.0001
      let position = 0
      let velocity = 0
      let steps = 0
      let largestError = 0
      let furthest = 0
      for (let sample = 0; sample < 23; sample += 1) {
        const time = (timing.duration * sample) / 23
        for (; steps * step * 1000 < time; steps += 1) {
          const force = spring.stiffness * (1 - position) - spring.damping * velocity
          velocity += (force / spring.mass) * step
          position += velocity * step
        }
        animation.currentTime = time
        const progress = Number(animation.effect!.getComputedTiming().progress)
        largestError = Math.max(largestError, Math.abs(progress - position))
        furthest = Math.max(furthest, progress)
      }
      return {
        bounces: furthest > 1.01,
        close: largestError < 0.01 || largestError,
        validCss: CSS.supports("transition-timing-function", timing.easing),
      }
    })
  })

  const expected = { close: true, validCss: true }
  expect(results).toEqual([
    { ...expected, bounces: false },
    { ...expected, bounces: true },
    { ...expected, bounces: true },
    { ...expected, bounces: true },
  ])
})

test("waitForAnimations() waits for finite animations and transitions below the element", async ({
  page,
}) => {
  await open(page)
  const settled = await page.evaluate(async () => {
    const root = box()
    const spinner = box(root).animate(
      { rotate: ["0deg", "360deg"] },
      { duration: 100, iterations: Infinity },
    )
    const animation = fade(box(root))
    const fading = box(root)
    fading.style.transition = "opacity 60s"
    fading.getBoundingClientRect() // Render it once, so the change below transitions.
    fading.style.opacity = "0"
    const transition = fading.getAnimations()[0]!

    const wait = motion.waitForAnimations(root, { timeout: false })
    const seen = [await settles(wait)]
    animation.finish()
    seen.push(await settles(wait))
    transition.finish()
    await wait
    return [...seen, spinner.playState]
  })
  expect(settled).toEqual([false, false, "running"])
})

test("waitForAnimations() doesn't wait under reduced motion unless told to", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" })
  await open(page)
  const settled = await page.evaluate(async () => {
    const element = box()
    const animation = fade(element)
    await motion.waitForAnimations(element, { timeout: false })
    const wait = motion.waitForAnimations(element, { reducedMotion: false, timeout: false })
    const seen = [animation.playState, await settles(wait)]
    animation.finish()
    await wait
    return seen
  })
  expect(settled).toEqual(["running", false])
})

test("waitForAnimations() settles on timeout, abort and a canceled animation", async ({ page }) => {
  await open(page)
  const settled = await page.evaluate(async () => {
    const element = box()
    const animation = fade(element)
    const abort = new AbortController()
    const aborted = motion.waitForAnimations(element, { signal: abort.signal, timeout: false })
    const canceled = motion.waitForAnimations(element, { timeout: false })

    await motion.waitForAnimations(element, { timeout: 10 })
    const seen = [animation.playState, await settles(aborted)]
    abort.abort()
    await aborted
    seen.push(await settles(canceled))
    animation.cancel()
    await canceled
    return seen
  })
  expect(settled).toEqual(["running", false, false])
})

test("moves start where the element was, also inside a scaled parent", async ({ page }) => {
  await open(page)
  const starts = await page.evaluate(async () => {
    // How far from its old place the element is when its move starts.
    const offset = (element: Element, first: DOMRect, animation: Animation | undefined) => {
      animation?.pause()
      if (animation) animation.currentTime = 0
      const now = element.getBoundingClientRect()
      return [now.left - first.left, now.top - first.top].map((px) => Math.round(Math.abs(px)))
    }
    const scaled = () => {
      const parent = box()
      // At the top of the window, because moves outside it aren't animated.
      parent.style.cssText =
        "position: fixed; inset: 0 auto auto 0; width: 200px; transform: scale(2, 0.5); transform-origin: 0 0"
      return parent
    }

    const moved = box(scaled())
    moved.style.cssText = "width: 20px; height: 20px; transform: scale(1.5) rotate(10deg)"
    const first = moved.getBoundingClientRect()
    moved.style.margin = "40px 0 0 50px"
    const [flip] = motion.flipMovedElements(new Map([[moved, first]]))

    const list = scaled()
    const rows = [box(list), box(list), box(list)]
    for (const row of rows) row.style.height = "40px"
    const dispose = motion.autoLayout(list)
    const before = rows[0]!.getBoundingClientRect()
    list.append(rows[0]!)
    await Promise.resolve()
    const result = [
      offset(moved, first, flip),
      offset(rows[0]!, before, rows[0]!.getAnimations()[0]),
    ]
    dispose()
    return result
  })
  expect(starts).toEqual([
    [0, 0],
    [0, 0],
  ])
})
