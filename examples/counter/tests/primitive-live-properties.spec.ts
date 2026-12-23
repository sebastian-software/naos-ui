import { expect, test, type Page } from "@playwright/test"

type Live = HTMLElement & { open: boolean }

/** Mounts `html` in a fixed area and records the events a script write must not fire. */
async function mountArea(page: Page, html: string) {
  await page.goto("/")
  await page.emulateMedia({ reducedMotion: "reduce" })
  await page.evaluate((markup) => {
    const area = document.createElement("div")
    area.id = "live-area"
    area.style.cssText = "position: fixed; top: 0; left: 0; z-index: 99999; background: white"
    area.innerHTML = markup
    const log: string[] = []
    ;(window as unknown as { liveLog: string[] }).liveLog = log
    area.addEventListener("naos-open-change", (event) => {
      log.push(
        `${(event.target as Element).id}:${event.type}:${JSON.stringify((event as CustomEvent).detail)}`,
      )
    })
    document.body.append(area)
  }, html)
  return {
    overlay: page.locator("#overlay"),
    log: () => page.evaluate(() => (window as unknown as { liveLog: string[] }).liveLog.splice(0)),
  }
}

const readOpen = (page: Page) =>
  page.evaluate(() => (document.getElementById("overlay") as Live).open)

const writeOpen = (page: Page, open: boolean) =>
  page.evaluate((open) => {
    ;(document.getElementById("overlay") as Live).open = open
  }, open)

for (const tag of [
  "naos-dialog",
  "naos-dropdown",
  "naos-popover",
  "naos-menu",
  "naos-context-menu",
  "naos-tooltip",
  "naos-hover-card",
]) {
  test(`${tag} .open follows the overlay and applies later writes (#301)`, async ({ page }) => {
    const items = tag.endsWith("menu")
      ? `<naos-menu-item value="copy" label="Copy"></naos-menu-item>`
      : ""
    const { overlay, log } = await mountArea(page, `<${tag} id="overlay">${items}</${tag}>`)
    const content = overlay.locator(
      tag === "naos-dropdown" ? "[part~='panel']" : "[part~='content']",
    )
    const trigger = overlay.locator("[part~='trigger']")

    await writeOpen(page, true)
    await expect(content).toBeVisible()
    expect(await readOpen(page)).toBe(true)
    await writeOpen(page, false)
    await expect(content).toBeHidden()
    expect(await readOpen(page)).toBe(false)
    expect(await log()).toEqual([])
    await expect(overlay).not.toHaveAttribute("open")

    // User interaction still reports, and the property follows it.
    if (tag === "naos-context-menu") await trigger.click({ button: "right" })
    else if (tag === "naos-tooltip" || tag === "naos-hover-card") await trigger.focus()
    else await trigger.click()
    await expect(content).toBeVisible()
    expect(await readOpen(page)).toBe(true)
    expect(await log()).toEqual(['overlay:naos-open-change:{"open":true}'])
    await page.keyboard.press("Escape")
    await expect(content).toBeHidden()
    expect(await readOpen(page)).toBe(false)
  })
}

test("menu applies an .open veto from its own open-change listener (#301)", async ({ page }) => {
  const { overlay } = await mountArea(
    page,
    `<naos-menu id="overlay"><naos-menu-item value="copy" label="Copy"></naos-menu-item></naos-menu>`,
  )
  await page.evaluate(() => {
    const menu = document.getElementById("overlay") as Live
    menu.addEventListener("naos-open-change", (event) => {
      if ((event as CustomEvent<{ open: boolean }>).detail.open) menu.open = false
    })
  })
  await overlay.locator("[part~='trigger']").click()
  await expect(overlay.locator("[part~='content']")).toBeHidden()
  expect(await readOpen(page)).toBe(false)
  await expect(overlay.locator("[part~='trigger']")).toHaveAttribute("aria-expanded", "false")
})
