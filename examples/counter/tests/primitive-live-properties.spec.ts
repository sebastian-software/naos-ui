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

for (const { name, markup, opensWith } of [
  {
    name: "naos-popover",
    markup: `<naos-popover id="overlay"><button id="inside">Apply</button></naos-popover>`,
  },
  {
    name: "a modal naos-popover",
    markup: `<naos-popover id="overlay" modal><button id="inside">Apply</button></naos-popover>`,
  },
  {
    name: "naos-dropdown",
    markup: `<naos-dropdown id="overlay"><button id="inside">Apply</button></naos-dropdown>`,
  },
  {
    name: "naos-menu",
    markup: `<naos-menu id="overlay"><naos-menu-item value="wrap" type="checkbox">Wrap</naos-menu-item></naos-menu>`,
  },
  {
    name: "naos-context-menu",
    markup: `<naos-context-menu id="overlay"><naos-menu-item value="wrap" type="checkbox">Wrap</naos-menu-item></naos-context-menu>`,
    opensWith: "right" as const,
  },
]) {
  test(`${name} returns focus from inside when .open closes it (#658)`, async ({ page }) => {
    const { overlay, log } = await mountArea(
      page,
      `${markup}<input id="outside" aria-label="Outside">`,
    )
    const trigger = overlay.locator("[part~='trigger']")
    const isMenu = name.endsWith("menu")
    const content = overlay.locator(
      name === "naos-dropdown" ? "[part~='panel']" : "[part~='content']",
    )
    await trigger.click({ button: opensWith })
    if (!isMenu) await page.locator("#inside").focus()
    await expect(isMenu ? content : page.locator("#inside")).toBeFocused()
    await log()
    await writeOpen(page, false)
    await expect(content).toBeHidden()
    await expect(trigger).toBeFocused()
    expect(await readOpen(page)).toBe(false)
    expect(await log()).toEqual([])

    // Focus that is somewhere else stays there. A modal popover never lets it go.
    if (markup.includes(" modal")) return
    await trigger.click({ button: opensWith })
    await expect(content).toBeVisible()
    await page.locator("#outside").focus()
    await writeOpen(page, false)
    await expect(content).toBeHidden()
    await expect(page.locator("#outside")).toBeFocused()
  })
}

test("a menu closed from code leaves the popover around it open (#658)", async ({ page }) => {
  await mountArea(
    page,
    `<naos-popover id="around">
       <naos-menu id="overlay"><naos-menu-item value="wrap" type="checkbox">Wrap</naos-menu-item></naos-menu>
     </naos-popover>`,
  )
  await page.evaluate(() => {
    const menu = document.getElementById("overlay") as Live
    menu.addEventListener("naos-checked-change", () => (menu.open = false))
  })
  const menu = page.locator("#overlay")
  await page.locator("#around [aria-haspopup='dialog']").click()
  await menu.locator("[part~='trigger']").click()
  await page.keyboard.press("ArrowDown")
  await page.keyboard.press("Space")
  await expect(menu.locator("[part~='content']")).toBeHidden()
  await expect(menu.locator("[part~='trigger']")).toBeFocused()
  await expect(page.locator("#around [role='dialog']")).toBeVisible()
  await expect(menu.locator("naos-menu-item")).toHaveAttribute("checked")
})

for (const tag of ["naos-popover", "naos-dropdown"]) {
  test(`${tag} returns focus from content a closed shadow root forwards (#658)`, async ({
    page,
  }) => {
    await mountArea(page, `<div id="wrapper"><button id="inside">Apply</button></div>`)
    const focusAfterClose = await page.evaluate(async (tag) => {
      const root = document.getElementById("wrapper")!.attachShadow({ mode: "closed" })
      root.innerHTML = `<${tag}><slot></slot></${tag}>`
      const overlay = root.firstElementChild as Live
      const settle = () => new Promise((resolve) => setTimeout(resolve, 50))
      await settle()
      overlay.open = true
      await settle()
      document.getElementById("inside")!.focus()
      const before = document.activeElement?.id
      overlay.open = false
      await settle()
      const inOverlay = overlay.shadowRoot!.activeElement?.getAttribute("part")
      return { before, after: root.activeElement === overlay && inOverlay }
    }, tag)
    expect(focusAfterClose).toEqual({ before: "inside", after: "trigger" })
  })
}

test("a dropdown closes once with the popover around it (#659)", async ({ page }) => {
  const { log } = await mountArea(
    page,
    `<naos-popover id="around"><naos-dropdown id="overlay">Text</naos-dropdown></naos-popover>`,
  )
  await page.locator("#around [aria-haspopup='dialog']").click()
  await page.locator("#overlay [part~='trigger']").click()
  await expect(page.locator("#overlay [part~='panel']")).toBeVisible()
  await log()
  await page.evaluate(() => {
    ;(document.getElementById("around") as Live).open = false
  })
  await expect(page.locator("#around [role='dialog']")).toBeHidden()
  expect(await readOpen(page)).toBe(false)
  expect(await log()).toEqual(['overlay:naos-open-change:{"open":false}'])
  await expect(page.locator("#around [aria-haspopup='dialog']")).toBeFocused()
})

test("Escape closes a dropdown in a modal dialog before the dialog (#659)", async ({ page }) => {
  await mountArea(
    page,
    `<naos-dialog id="around"><naos-dropdown id="overlay"><button id="inside">Inside</button></naos-dropdown></naos-dialog>`,
  )
  const dialog = page.locator("#around dialog")
  await page.locator("#around [aria-haspopup='dialog']").click()
  await page.locator("#overlay [part~='trigger']").click()
  await page.locator("#inside").focus()
  await page.keyboard.press("Escape")
  await expect(page.locator("#overlay [part~='panel']")).toBeHidden()
  await expect(page.locator("#overlay [part~='trigger']")).toBeFocused()
  await expect(dialog).toHaveAttribute("open")
  await page.keyboard.press("Escape")
  await expect(dialog).not.toHaveAttribute("open")
})
