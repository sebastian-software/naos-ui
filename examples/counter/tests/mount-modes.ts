import type { Locator, Page } from "@playwright/test"

/**
 * Where a test mounts its primitives: straight into the page, or inside
 * another element's open shadow root, which is where Naos apps render them.
 * Retargeting, `activeElement` and `:has()` behave differently there (#343).
 */
export const mountModes = ["light DOM", "shadow root"] as const
export type MountMode = (typeof mountModes)[number]

/**
 * Mounts `html` on the demo page inside `#primitive-host`: as its children,
 * or in an open shadow root attached to it. Locators pierce open shadow
 * roots, so tests query the returned host the same way in both modes.
 */
export async function mountPrimitives(page: Page, mode: MountMode, html: string): Promise<Locator> {
  await page.goto("/")
  await page.emulateMedia({ reducedMotion: "reduce" })
  await page.evaluate(
    ({ html, shadow }) => {
      const host = document.createElement("div")
      host.id = "primitive-host"
      document.body.prepend(host)
      ;(shadow ? host.attachShadow({ mode: "open" }) : host).innerHTML = html
    },
    { html, shadow: mode === "shadow root" },
  )
  return page.locator("#primitive-host")
}

/** Whether focus, followed through open shadow roots, renders inside `target`. */
export function focusIsInside(target: Locator): Promise<boolean> {
  return target.evaluate((element) => {
    let active = document.activeElement
    while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement
    for (let node: Node | null = active; node;) {
      if (node === element) return true
      node =
        (node as Element).assignedSlot ??
        node.parentNode ??
        (node instanceof ShadowRoot ? node.host : null)
    }
    return false
  })
}
