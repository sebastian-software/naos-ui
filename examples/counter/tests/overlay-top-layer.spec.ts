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

  test("naos-popover already escapes overflow:hidden + transform ancestor in the top layer", async ({
    page,
  }) => {
    const clip = await mountInClippedAncestor(
      page,
      `<naos-popover id="overlay" label="Open">Popover body escaping clipping</naos-popover>`,
    )
    const host = clip.locator("#overlay")
    const trigger = host.locator("[part~='trigger']")
    const content = host.locator("[part~='content']")

    await trigger.click()
    await expect(content).toBeVisible()
    await expect.poll(() => isPopoverOpen(content)).toBe(true)
    await expectEscapesClipAndHits(page, clip, host, content)

    await page.keyboard.press("Escape")
    await expect(content).toBeHidden()
    await expect.poll(() => isPopoverOpen(content)).toBe(false)
  })
})
