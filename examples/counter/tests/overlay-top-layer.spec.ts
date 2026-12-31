import { expect, test, type Locator, type Page } from "@playwright/test"

const clipContainerStyle =
  "position: fixed; left: 180px; top: 180px; width: 140px; height: 44px; overflow: hidden; transform: translateZ(0);"

async function mountInClippedAncestor(page: Page, html: string) {
  await page.goto("/")
  await page.emulateMedia({ reducedMotion: "reduce" })
  await page.evaluate(
    ({ html, style }) => {
      const clip = document.createElement("div")
      clip.id = "top-layer-clip"
      clip.style.cssText = style
      clip.innerHTML = html
      document.body.append(clip)
    },
    { html, style: clipContainerStyle },
  )
  return page.locator("#top-layer-clip")
}

async function isPopoverOpen(locator: Locator) {
  return locator.evaluate((element) => element.matches(":popover-open"))
}

/**
 * Verifies the overlay content escapes the clipping container's bounding box
 * and receives hit-testing outside the clipped region (proving top-layer
 * rendering rather than `overflow: hidden` clipping).
 */
async function expectEscapesClipAndHits(
  page: Page,
  clip: Locator,
  host: Locator,
  content: Locator,
) {
  const clipBox = (await clip.boundingBox())!
  const contentBox = (await content.boundingBox())!
  expect(contentBox.width).toBeGreaterThan(0)
  expect(contentBox.height).toBeGreaterThan(0)

  const extendsAbove = contentBox.y < clipBox.y
  const extendsBelow = contentBox.y + contentBox.height > clipBox.y + clipBox.height
  const extendsRight = contentBox.x + contentBox.width > clipBox.x + clipBox.width
  expect(extendsAbove || extendsBelow || extendsRight).toBe(true)

  // Pick a point inside the overlay content that falls outside the clip box.
  const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max)
  const probeX = extendsRight
    ? clamp(
        Math.max(clipBox.x + clipBox.width + 4, contentBox.x + 4),
        contentBox.x + 2,
        contentBox.x + contentBox.width - 2,
      )
    : contentBox.x + contentBox.width / 2
  const probeY = extendsAbove
    ? clamp(
        Math.min(clipBox.y - 4, contentBox.y + contentBox.height - 4),
        contentBox.y + 2,
        contentBox.y + contentBox.height - 2,
      )
    : extendsBelow
      ? clamp(
          Math.max(clipBox.y + clipBox.height + 4, contentBox.y + 4),
          contentBox.y + 2,
          contentBox.y + contentBox.height - 2,
        )
      : contentBox.y + contentBox.height / 2

  const hitInsideOverlay = await page.evaluate(
    ({ hostId, x, y }) => {
      const hostEl = document.getElementById(hostId)!
      const hit = document.elementFromPoint(x, y)
      return hit != null && (hit === hostEl || hostEl.contains(hit))
    },
    { hostId: (await host.getAttribute("id"))!, x: probeX, y: probeY },
  )
  expect(hitInsideOverlay).toBe(true)
}

async function expectResetPositionerStyles(positioner: Locator) {
  const styles = await positioner.evaluate((element) => {
    const style = getComputedStyle(element)
    return {
      borderTopWidth: style.borderTopWidth,
      paddingTop: style.paddingTop,
      marginLeft: style.marginLeft,
      backgroundColor: style.backgroundColor,
      overflow: style.overflow,
    }
  })
  expect(styles).toEqual({
    borderTopWidth: "0px",
    paddingTop: "0px",
    marginLeft: "0px",
    backgroundColor: "rgba(0, 0, 0, 0)",
    overflow: "visible",
  })
}

test.describe("overlays render unclipped in the top layer (#253)", () => {
  for (const tag of ["naos-menu", "naos-context-menu"] as const) {
    test(`${tag} escapes overflow:hidden + transform ancestor and supports selection and reconnect`, async ({
      page,
    }) => {
      const clip = await mountInClippedAncestor(
        page,
        `<${tag} id="overlay">
          <naos-menu-item value="one">First action</naos-menu-item>
          <naos-menu-item value="two">Second action</naos-menu-item>
          <naos-menu-item value="three">Third action</naos-menu-item>
        </${tag}>`,
      )
      const host = clip.locator("#overlay")
      const trigger = host.locator("[part~='trigger']")
      const positioner = host.locator("[part~='positioner']")
      const content = host.locator("[part~='content']")

      await host.evaluate((el) => {
        ;(el as HTMLElement & { selected: string[] }).selected = []
        el.addEventListener("naos-select", (event) => {
          ;(el as HTMLElement & { selected: string[] }).selected.push(
            (event as CustomEvent<{ value: string }>).detail.value,
          )
        })
      })

      await expect(positioner).toHaveAttribute("popover", "manual")
      expect(await isPopoverOpen(positioner)).toBe(false)

      if (tag === "naos-menu") await trigger.click()
      else await trigger.click({ button: "right" })

      await expect(content).toBeVisible()
      await expect.poll(() => isPopoverOpen(positioner)).toBe(true)
      await expectResetPositionerStyles(positioner)
      await expectEscapesClipAndHits(page, clip, host, content)

      // Clicking the bottom item (outside the 44px clipping ancestor) selects it.
      await host.locator("naos-menu-item[value='three']").click()
      await expect(content).toBeHidden()
      await expect.poll(() => isPopoverOpen(positioner)).toBe(false)
      expect(
        await host.evaluate((el) => (el as HTMLElement & { selected: string[] }).selected),
      ).toEqual(["three"])

      // Reconnecting while open re-promotes the positioner to the top layer.
      if (tag === "naos-menu") await trigger.click()
      else await trigger.click({ button: "right" })
      await expect.poll(() => isPopoverOpen(positioner)).toBe(true)

      await host.evaluate((el) => {
        const parent = el.parentElement!
        el.remove()
        parent.append(el)
      })
      await expect(content).toBeVisible()
      await expect.poll(() => isPopoverOpen(positioner)).toBe(true)
      await expectEscapesClipAndHits(page, clip, host, content)

      await page.keyboard.press("Escape")
      await expect(content).toBeHidden()
      await expect.poll(() => isPopoverOpen(positioner)).toBe(false)
    })
  }

  for (const tag of ["naos-tooltip", "naos-hover-card"] as const) {
    test(`${tag} escapes overflow:hidden + transform ancestor and re-promotes on reconnect`, async ({
      page,
    }) => {
      const clip = await mountInClippedAncestor(
        page,
        `<${tag} id="overlay" label="Info">Detailed explanation that must escape clipping</${tag}>`,
      )
      const host = clip.locator("#overlay")
      const trigger = host.locator("[part~='trigger']")
      const positioner = host.locator("[part~='positioner']")
      const content = host.locator("[part~='content']")

      await expect(positioner).toHaveAttribute("popover", "manual")
      expect(await isPopoverOpen(positioner)).toBe(false)

      await trigger.focus()
      await expect(content).toBeVisible()
      await expect.poll(() => isPopoverOpen(positioner)).toBe(true)
      await expectResetPositionerStyles(positioner)
      await expectEscapesClipAndHits(page, clip, host, content)

      // Reconnecting while programmatically open re-promotes the positioner to the top layer.
      await page.keyboard.press("Escape")
      await expect(content).toBeHidden()
      await expect.poll(() => isPopoverOpen(positioner)).toBe(false)

      await host.evaluate((el) => {
        ;(document.activeElement as HTMLElement | null)?.blur()
        ;(el as HTMLElement & { open: boolean }).open = true
      })
      await expect(content).toBeVisible()
      await expect.poll(() => isPopoverOpen(positioner)).toBe(true)

      await host.evaluate((el) => {
        const parent = el.parentElement!
        el.remove()
        parent.append(el)
      })
      await expect(content).toBeVisible()
      await expect.poll(() => isPopoverOpen(positioner)).toBe(true)
      await expectEscapesClipAndHits(page, clip, host, content)

      await page.keyboard.press("Escape")
      await expect(content).toBeHidden()
      await expect.poll(() => isPopoverOpen(positioner)).toBe(false)
    })
  }

  test("naos-popover escapes overflow:hidden + transform ancestor in the top layer and re-promotes on reconnect", async ({
    page,
  }) => {
    const clip = await mountInClippedAncestor(
      page,
      `<naos-popover id="overlay" label="Open">Popover body escaping clipping</naos-popover>`,
    )
    const host = clip.locator("#overlay")
    const trigger = host.locator("[part~='trigger']")
    const positioner = host.locator("[part~='positioner']")
    const content = host.locator("[part~='content']")

    await expect(positioner).toHaveAttribute("popover", "manual")
    expect(await isPopoverOpen(positioner)).toBe(false)

    await trigger.click()
    await expect(content).toBeVisible()
    await expect.poll(() => isPopoverOpen(positioner)).toBe(true)
    await expectResetPositionerStyles(positioner)
    await expectEscapesClipAndHits(page, clip, host, content)

    // Reconnecting while open re-promotes the positioner to the top layer.
    await host.evaluate((el) => {
      const parent = el.parentElement!
      el.remove()
      parent.append(el)
    })
    await expect(content).toBeVisible()
    await expect.poll(() => isPopoverOpen(positioner)).toBe(true)
    await expectEscapesClipAndHits(page, clip, host, content)

    await page.keyboard.press("Escape")
    await expect(content).toBeHidden()
    await expect.poll(() => isPopoverOpen(positioner)).toBe(false)
  })
})

test.describe("CSS Anchor Positioning and one-shot point positioning (#247)", () => {
  const anchoredCases = [
    {
      tag: "naos-menu",
      html: `<naos-menu id="anchored"><naos-menu-item value="one">Action</naos-menu-item></naos-menu>`,
      placement: "below" as const,
    },
    {
      tag: "naos-context-menu",
      html: `<naos-context-menu id="anchored"><naos-menu-item value="one">Action</naos-menu-item></naos-context-menu>`,
      placement: "below" as const,
    },
    {
      tag: "naos-popover",
      html: `<naos-popover id="anchored" label="Details">Anchored body</naos-popover>`,
      placement: "below" as const,
    },
    {
      tag: "naos-tooltip",
      html: `<naos-tooltip id="anchored" label="Help">Helpful tip</naos-tooltip>`,
      placement: "above" as const,
    },
    {
      tag: "naos-hover-card",
      html: `<naos-hover-card id="anchored" label="Preview">Card body</naos-hover-card>`,
      placement: "above" as const,
    },
  ]

  for (const { tag, html, placement } of anchoredCases) {
    test(`${tag} anchors adjacent to its trigger without JS inline positioning when CSS Anchor Positioning is supported`, async ({
      page,
    }) => {
      await page.goto("/")
      await page.emulateMedia({ reducedMotion: "reduce" })
      await page.evaluate((markup) => {
        const area = document.createElement("div")
        area.id = "anchor-area"
        area.style.cssText = "position: fixed; left: 280px; top: 240px;"
        area.innerHTML = markup
        document.body.append(area)
      }, html)

      const host = page.locator("#anchored")
      const trigger = host.locator("[part~='trigger']")
      const positioner = host.locator("[part~='positioner']")
      const content = host.locator("[part~='content']")

      if (tag === "naos-context-menu") {
        await trigger.focus()
        await trigger.press("Shift+F10")
      } else if (tag === "naos-tooltip" || tag === "naos-hover-card") {
        await trigger.focus()
      } else {
        await trigger.click()
      }

      await expect(content).toBeVisible()
      const triggerBox = (await trigger.boundingBox())!
      const contentBox = (await content.boundingBox())!

      if (placement === "below") {
        expect(contentBox.y).toBeGreaterThanOrEqual(triggerBox.y + triggerBox.height - 1)
        expect(contentBox.y).toBeLessThanOrEqual(triggerBox.y + triggerBox.height + 16)
        expect(Math.abs(contentBox.x - triggerBox.x)).toBeLessThanOrEqual(4)
      } else {
        expect(contentBox.y + contentBox.height).toBeLessThanOrEqual(triggerBox.y + 1)
        expect(contentBox.y + contentBox.height).toBeGreaterThanOrEqual(triggerBox.y - 16)
        const triggerCenter = triggerBox.x + triggerBox.width / 2
        const contentCenter = contentBox.x + contentBox.width / 2
        expect(Math.abs(contentCenter - triggerCenter)).toBeLessThanOrEqual(8)
      }

      const supportsAnchor = await page.evaluate(
        () => CSS.supports("position-anchor: --naos") && CSS.supports("position-area: top"),
      )
      if (supportsAnchor) {
        const inlinePosition = await positioner.evaluate((el) => ({
          left: el.style.left,
          top: el.style.top,
          transform: el.style.transform,
          pointPositioned: el.hasAttribute("data-point-positioned"),
        }))
        expect(inlinePosition).toEqual({
          left: "",
          top: "",
          transform: "",
          pointPositioned: false,
        })
      }
    })
  }

  test("naos-context-menu tracks right-click coordinates and clears them on keyboard reopen", async ({
    page,
  }) => {
    await page.goto("/")
    await page.emulateMedia({ reducedMotion: "reduce" })
    await page.evaluate(() => {
      document.body.insertAdjacentHTML(
        "afterbegin",
        `<naos-context-menu id="point-menu" style="position: fixed; left: 60px; top: 80px; width: 420px; z-index: 1000">
          <span slot="trigger">Context zone</span>
          <naos-menu-item value="copy">Copy</naos-menu-item>
        </naos-context-menu>`,
      )
    })

    const host = page.locator("#point-menu")
    const trigger = host.locator("[part~='trigger']")
    const positioner = host.locator("[part~='positioner']")
    const content = host.locator("[part~='content']")
    const triggerBox = (await trigger.boundingBox())!

    const x1 = Math.round(triggerBox.x + 220)
    const y1 = Math.round(triggerBox.y + 24)
    await page.mouse.click(x1, y1, { button: "right" })
    await expect(content).toBeVisible()
    await expect(positioner).toHaveAttribute("data-point-positioned", "")
    const box1 = (await content.boundingBox())!
    expect(Math.abs(box1.x - x1)).toBeLessThanOrEqual(3)
    expect(Math.abs(box1.y - y1)).toBeLessThanOrEqual(3)

    // Second right-click while open repositions to the new pointer coordinates.
    const x2 = Math.round(triggerBox.x + 90)
    const y2 = Math.round(triggerBox.y + 32)
    await page.mouse.click(x2, y2, { button: "right" })
    await expect.poll(async () => Math.abs((await content.boundingBox())!.x - x2)).toBeLessThan(3)
    await expect.poll(async () => Math.abs((await content.boundingBox())!.y - y2)).toBeLessThan(3)

    await page.keyboard.press("Escape")
    await expect(content).toBeHidden()
    await expect(positioner).not.toHaveAttribute("data-point-positioned", /.*/)

    // Reopening via keyboard anchors to the trigger instead of stale pointer coordinates.
    await trigger.focus()
    await trigger.press("Shift+F10")
    await expect(content).toBeVisible()
    await expect(positioner).not.toHaveAttribute("data-point-positioned", /.*/)
    const boxKey = (await content.boundingBox())!
    expect(boxKey.y).toBeGreaterThanOrEqual(triggerBox.y + triggerBox.height - 1)
    expect(Math.abs(boxKey.x - triggerBox.x)).toBeLessThanOrEqual(4)
  })

  test("fallback positioning tracks scrolling inside a shadow root and keeps coordinates during exit", async ({
    page,
  }) => {
    await page.goto("/")
    await page.evaluate(() => {
      CSS.supports = () => false
      const host = document.createElement("div")
      host.id = "shadow-scroll-host"
      document.body.prepend(host)
      const shadow = host.attachShadow({ mode: "open" })
      shadow.innerHTML = `
        <div id="scroller" style="height: 220px; overflow-y: auto; border: 1px solid #ccc; margin: 40px;">
          <div style="height: 140px;"></div>
          <naos-popover id="fallback-popover" style="--naos-popover-motion-duration: 250ms">
            Fallback popover body
          </naos-popover>
          <div style="height: 400px;"></div>
        </div>
      `
    })

    const scroller = page.locator("#shadow-scroll-host #scroller")
    const popover = page.locator("#shadow-scroll-host #fallback-popover")
    const trigger = popover.locator("[part~='trigger']")
    const positioner = popover.locator("[part~='positioner']")
    const content = popover.locator("[part~='content']")

    await trigger.click()
    await expect(content).toBeVisible()
    await expect(positioner).toHaveAttribute("data-fallback-positioned", "")

    const beforeTrigger = (await trigger.boundingBox())!
    const beforeContent = (await content.boundingBox())!
    expect(beforeContent.y).toBeGreaterThanOrEqual(beforeTrigger.y + beforeTrigger.height - 1)

    await scroller.evaluate((el) => {
      el.scrollTop = 90
    })

    await expect
      .poll(async () => {
        const t = (await trigger.boundingBox())!
        const c = (await content.boundingBox())!
        return Math.abs(c.y - (t.y + t.height + 4))
      })
      .toBeLessThanOrEqual(4)

    // Closing keeps fallback coordinates intact so the exit transition fades in place.
    const coordsWhileClosing = await popover.evaluate((el) => {
      const pos = el.shadowRoot!.querySelector<HTMLElement>("[part~='positioner']")!
      ;(el as HTMLElement & { open: boolean }).open = false
      return { left: pos.style.left, top: pos.style.top }
    })
    expect(coordsWhileClosing.left).not.toBe("")
    expect(coordsWhileClosing.top).not.toBe("")
    await expect(content).toBeHidden()
  })
})

test.describe("cross-overlay Escape isolation and canceled native opens (#253)", () => {
  test("Escape closes a tooltip inside a popover without closing the parent popover", async ({
    page,
  }) => {
    await page.goto("/")
    await page.emulateMedia({ reducedMotion: "reduce" })
    await page.evaluate(() => {
      const area = document.createElement("div")
      area.innerHTML = `
        <naos-popover id="outer-popover" label="Outer">
          <naos-tooltip id="inner-tooltip" label="Hint">Helpful hint</naos-tooltip>
        </naos-popover>
      `
      document.body.prepend(area)
    })

    const popover = page.locator("#outer-popover")
    const tooltip = page.locator("#inner-tooltip")
    const popoverContent = popover.locator("[part~='content']").first()
    const tooltipContent = tooltip.locator("[part~='content']")

    await popover.locator("[part~='trigger']").first().click()
    await expect(popoverContent).toBeVisible()
    await tooltip.locator("[part~='trigger']").focus()
    await expect(tooltipContent).toBeVisible()

    // First Escape closes only the inner tooltip.
    await page.keyboard.press("Escape")
    await expect(tooltipContent).toBeHidden()
    expect(await tooltip.evaluate((el) => (el as HTMLElement & { open: boolean }).open)).toBe(false)
    await expect(popoverContent).toBeVisible()
    expect(await popover.evaluate((el) => (el as HTMLElement & { open: boolean }).open)).toBe(true)

    // Second Escape closes the parent popover.
    await page.keyboard.press("Escape")
    await expect(popoverContent).toBeHidden()
    expect(await popover.evaluate((el) => (el as HTMLElement & { open: boolean }).open)).toBe(false)
  })

  test("Escape closes a popover inside a non-modal dialog without closing the dialog", async ({
    page,
  }) => {
    await page.goto("/")
    await page.emulateMedia({ reducedMotion: "reduce" })
    await page.evaluate(() => {
      const area = document.createElement("div")
      area.innerHTML = `
        <naos-dialog id="outer-dialog" modal="false" label="Open dialog">
          <naos-popover id="inner-popover" label="More">Nested popover body</naos-popover>
        </naos-dialog>
      `
      document.body.prepend(area)
    })

    const dialog = page.locator("#outer-dialog")
    const popover = page.locator("#inner-popover")
    const dialogContent = dialog.locator("[part~='content']").first()
    const popoverContent = popover.locator("[part~='content']")

    await dialog.locator("[part~='trigger']").first().click()
    await expect(dialogContent).toBeVisible()
    await popover.locator("[part~='trigger']").click()
    await expect(popoverContent).toBeVisible()

    // First Escape closes only the inner popover.
    await page.keyboard.press("Escape")
    await expect(popoverContent).toBeHidden()
    expect(await popover.evaluate((el) => (el as HTMLElement & { open: boolean }).open)).toBe(false)
    await expect(dialogContent).toBeVisible()
    expect(await dialog.evaluate((el) => (el as HTMLElement & { open: boolean }).open)).toBe(true)

    // Second Escape closes the non-modal dialog.
    await page.keyboard.press("Escape")
    await expect(dialogContent).toBeHidden()
    expect(await dialog.evaluate((el) => (el as HTMLElement & { open: boolean }).open)).toBe(false)
  })

  for (const tag of ["naos-popover", "naos-menu", "naos-tooltip"] as const) {
    test(`canceled beforetoggle keeps ${tag} closed with accurate public state`, async ({
      page,
    }) => {
      await page.goto("/")
      await page.emulateMedia({ reducedMotion: "reduce" })
      await page.evaluate((name) => {
        const el = document.createElement(name) as unknown as HTMLElement & { changes: boolean[] }
        el.id = "canceled-overlay"
        if (name === "naos-menu") {
          el.innerHTML = `<naos-menu-item value="one">One</naos-menu-item>`
        }
        el.changes = []
        el.addEventListener("naos-open-change", (event) => {
          el.changes.push((event as CustomEvent<{ open: boolean }>).detail.open)
        })
        document.body.prepend(el)
        const positioner = el.shadowRoot!.querySelector("[part~='positioner']")!
        positioner.addEventListener("beforetoggle", (event) => {
          if ((event as ToggleEvent).newState === "open") event.preventDefault()
        })
      }, tag)

      const host = page.locator("#canceled-overlay")
      const trigger = host.locator("[part~='trigger']")
      const positioner = host.locator("[part~='positioner']")

      if (tag === "naos-tooltip") await trigger.focus()
      else await trigger.click()

      await expect(host.locator("[part~='content']")).toBeHidden()
      expect(await isPopoverOpen(positioner)).toBe(false)
      expect(await host.evaluate((el) => (el as HTMLElement & { open: boolean }).open)).toBe(false)
      expect(
        await host.evaluate((el) => (el as HTMLElement & { changes: boolean[] }).changes),
      ).toEqual([])
      await expect(host.locator("[part~='root']").first()).toHaveAttribute("data-state", "closed")
      if (tag !== "naos-tooltip") {
        await expect(trigger).toHaveAttribute("aria-expanded", "false")
      }
    })
  }

  test("one-shot beforetoggle cancellation on reconnect attempts showPopover only once", async ({
    page,
  }) => {
    await page.goto("/")
    await page.emulateMedia({ reducedMotion: "reduce" })
    await page.evaluate(() => {
      const popover = document.createElement("naos-popover") as unknown as HTMLElement & {
        open: boolean
        toggleCount: number
      }
      popover.id = "reconnect-cancel-popover"
      popover.textContent = "Body"
      popover.toggleCount = 0
      document.body.prepend(popover)
    })

    const popover = page.locator("#reconnect-cancel-popover")
    const trigger = popover.locator("[part~='trigger']")
    const positioner = popover.locator("[part~='positioner']")
    const content = popover.locator("[part~='content']")

    await trigger.click()
    await expect(content).toBeVisible()

    // Attach a one-shot beforetoggle cancellation and reconnect while open.
    const count = await popover.evaluate((el) => {
      const host = el as HTMLElement & { toggleCount: number }
      const pos = el.shadowRoot!.querySelector("[part~='positioner']")!
      pos.addEventListener("beforetoggle", (event) => {
        if ((event as ToggleEvent).newState === "open") {
          host.toggleCount += 1
          if (host.toggleCount === 1) event.preventDefault()
        }
      })
      const parent = el.parentElement!
      el.remove()
      parent.append(el)
      return host.toggleCount
    })

    expect(count).toBe(1)
    await expect(content).toBeHidden()
    expect(await isPopoverOpen(positioner)).toBe(false)
    expect(await popover.evaluate((el) => (el as HTMLElement & { open: boolean }).open)).toBe(false)
    await expect(trigger).toHaveAttribute("aria-expanded", "false")
    await expect(popover.locator("[part~='root']")).toHaveAttribute("data-state", "closed")
  })
})

test.describe("native CSS @starting-style and allow-discrete transitions (#248)", () => {
  for (const kind of ["popover", "tooltip", "hover-card"] as const) {
    test(`naos-${kind} configures CSS transitions, animates entry, respects reduced motion, and retains display on exit where supported`, async ({
      page,
    }) => {
      await page.goto("/")
      await page.evaluate((overlayKind) => {
        const el = document.createElement(`naos-${overlayKind}`)
        el.id = "transition-overlay"
        el.textContent = "Animated overlay body"
        el.style.setProperty(`--naos-${overlayKind}-motion-duration`, "250ms")
        document.body.prepend(el)
      }, kind)

      const host = page.locator("#transition-overlay")
      const root = host.locator("[part~='root']")
      const trigger = host.locator("[part~='trigger']")
      const content = host.locator("[part~='content']")

      // Motion token CSS custom properties are injected on the root element.
      const motionToken = await root.evaluate((el) =>
        getComputedStyle(el).getPropertyValue("--naos-presence-motion-duration").trim(),
      )
      expect(motionToken).not.toBe("")

      const cssSetup = await content.evaluate((el) => {
        const style = getComputedStyle(el)
        return {
          property: style.transitionProperty,
          duration: style.transitionDuration,
        }
      })
      expect(cssSetup.property).toContain("opacity")
      expect(cssSetup.property).toContain("transform")
      expect(cssSetup.duration).toContain("0.25s")

      // Opening starts CSS entry transitions from @starting-style.
      if (kind === "popover") await trigger.click()
      else await trigger.focus()
      await expect(content).toBeVisible()

      const entryAnimations = await content.evaluate((el) =>
        el
          .getAnimations()
          .filter((a) => a.playState === "running")
          .map((a) => (a as CSSTransition).transitionProperty),
      )
      expect(entryAnimations).toEqual(expect.arrayContaining(["opacity", "transform"]))

      // Wait for the entry transition to finish before triggering exit so the
      // browser runs a full 1 -> 0 exit transition instead of reversing at t=0.
      await content.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)))

      // Closing retains display during exit on engines supporting allow-discrete + overlay.
      const exitState = await host.evaluate((el) => {
        const pos = el.shadowRoot!.querySelector<HTMLElement>("[part~='positioner']")!
        const panel = el.shadowRoot!.querySelector<HTMLElement>("[part~='content']")!
        const supportsTopLayerExit =
          CSS.supports("transition-behavior: allow-discrete") && CSS.supports("overlay: auto")
        ;(el as HTMLElement & { open: boolean }).open = false
        const displayImmediately = getComputedStyle(pos).display
        void getComputedStyle(panel).opacity
        return {
          supportsTopLayerExit,
          displayImmediately,
          positioner: pos.getAnimations().map((animation) => {
            const { delay, duration } = animation.effect!.getComputedTiming()
            return [(animation as CSSTransition).transitionProperty, delay, duration]
          }),
          runningExitProps: panel
            .getAnimations()
            .filter((a) => a.playState === "running")
            .map((a) => (a as CSSTransition).transitionProperty),
        }
      })
      if (exitState.supportsTopLayerExit) {
        expect(exitState.displayImmediately).not.toBe("none")
        expect(exitState.runningExitProps).toEqual(expect.arrayContaining(["opacity", "transform"]))
        // The positioner waits for the content. A running transition of `display`
        // would lay out the page in every frame.
        expect(exitState.positioner.sort()).toEqual([
          ["display", 250, 0],
          ["overlay", 250, 0],
        ])
      }

      // Reopening ends that wait, so a second exit gets its full time again.
      const waiting = await host.evaluate((el) => {
        const pos = el.shadowRoot!.querySelector<HTMLElement>("[part~='positioner']")!
        ;(el as HTMLElement & { open: boolean }).open = true
        void getComputedStyle(pos).display
        const animations = pos.getAnimations().length
        ;(el as HTMLElement & { open: boolean }).open = false
        return animations
      })
      expect(waiting).toBe(0)
      await expect(content).toBeHidden()

      // prefers-reduced-motion: reduce collapses the exit to 1ms on both positioner and content.
      await page.emulateMedia({ reducedMotion: "reduce" })
      await host.evaluate((el) => {
        ;(el as HTMLElement & { open: boolean }).open = true
      })
      await expect(content).toBeVisible()
      const reducedDurations = await host.evaluate((el) => {
        const pos = el.shadowRoot!.querySelector<HTMLElement>("[part~='positioner']")!
        const panel = el.shadowRoot!.querySelector<HTMLElement>("[part~='content']")!
        ;(el as HTMLElement & { open: boolean }).open = false
        return {
          positioner: getComputedStyle(pos).transitionDelay,
          content: getComputedStyle(panel).transitionDuration,
        }
      })
      expect(reducedDurations.positioner).toContain("0.001s")
      expect(reducedDurations.content).toContain("0.001s")
    })
  }
})
