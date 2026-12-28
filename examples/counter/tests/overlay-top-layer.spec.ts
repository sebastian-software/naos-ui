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
})
