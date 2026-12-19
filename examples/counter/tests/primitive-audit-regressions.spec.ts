import { expect, test, type Locator, type Page } from "@playwright/test"

async function mount(page: Page, id: string, html: string, style = "") {
  await page.goto("/")
  await page.evaluate(
    ({ id, html, style }) => {
      const area = document.createElement("div")
      area.id = id
      area.style.cssText = `position: fixed; top: 0; left: 0; z-index: 99999; ${style}`
      area.innerHTML = html
      document.body.append(area)
    },
    { id, html, style },
  )
  return page.locator(`#${id}`)
}

const formValue = (page: Page, id: string, name: string) =>
  page
    .locator(`#${id} form`)
    .evaluate((form, name) => new FormData(form as HTMLFormElement).get(name), name)

test.describe("naos-number-input range (#304)", () => {
  test("has no range unless min and max are set", async ({ page }) => {
    const area = await mount(page, "number-range", '<form><naos-number-input name="qty"></form>')
    const field = area.locator("[part~='input']")
    await field.fill("150")
    await field.press("Tab")
    await expect(field).toHaveValue("150")
    expect(await formValue(page, "number-range", "qty")).toBe("150")
    await field.fill("-5")
    await field.press("Tab")
    await expect(field).toHaveValue("-5")
    expect(await formValue(page, "number-range", "qty")).toBe("-5")
    await expect(field).not.toHaveAttribute("aria-valuemin")
    await expect(field).not.toHaveAttribute("aria-valuemax")
  })

  test("clamps an initial value outside a set range like typed input", async ({ page }) => {
    const area = await mount(
      page,
      "number-initial",
      '<form><naos-number-input name="n" value="250" min="0" max="100"></naos-number-input></form>',
    )
    const field = area.locator("[part~='input']")
    await expect(field).toHaveValue("100")
    expect(await formValue(page, "number-initial", "n")).toBe("100")
    await field.fill("150")
    await field.press("Tab")
    await expect(field).toHaveValue("100")
    await field.fill("42")
    await field.press("Tab")
    await expect(field).toHaveValue("42")
    expect(await formValue(page, "number-initial", "n")).toBe("42")
    await area.locator("form").evaluate((form: HTMLFormElement) => form.reset())
    await expect(field).toHaveValue("100")
    expect(await formValue(page, "number-initial", "n")).toBe("100")
  })
})

// Chromium and WebKit use the cross-root element reference, Firefox the attribute.
const activeDescendant = (input: Locator) =>
  input.evaluate(
    (element: HTMLInputElement & { ariaActiveDescendantElement?: Element | null }) =>
      element.ariaActiveDescendantElement?.getAttribute("value") ??
      element.getAttribute("aria-activedescendant"),
  )

test.describe("naos-combobox light-DOM filtering (#305)", () => {
  const markup = `<naos-combobox>
    <naos-combobox-item value="apple">Apple</naos-combobox-item>
    <naos-combobox-item value="banana">Banana</naos-combobox-item>
    <naos-combobox-item value="cherry">Cherry</naos-combobox-item>
    <naos-combobox-item value="mango">Mango</naos-combobox-item>
  </naos-combobox>`

  test("hides items that don't match and skips them in navigation", async ({ page }) => {
    const area = await mount(page, "combobox-filter", markup)
    await area.locator("naos-combobox").evaluate((element) => {
      element.addEventListener("naos-change", (event) => {
        element.setAttribute("data-changed", (event as CustomEvent<{ value: string }>).detail.value)
      })
    })
    const input = area.locator("[part~='input']")
    const item = (value: string) => area.locator(`naos-combobox-item[value='${value}']`)
    await input.pressSequentially("an")
    await expect(item("banana")).toBeVisible()
    await expect(item("mango")).toBeVisible()
    await expect(item("apple")).toBeHidden()
    await expect(item("cherry")).toBeHidden()
    await expect(item("banana")).toHaveAttribute("data-highlighted", "")
    await input.press("ArrowDown")
    await expect(item("mango")).toHaveAttribute("data-highlighted", "")
    await input.press("ArrowDown")
    await expect(item("banana")).toHaveAttribute("data-highlighted", "")
    await input.press("Enter")
    await expect(area.locator("naos-combobox")).toHaveAttribute("data-changed", "banana")
    await expect(input).toHaveValue("Banana")
    await input.click()
    for (const value of ["apple", "banana", "cherry", "mango"]) {
      await expect(item(value)).toBeVisible()
    }
  })

  test("shows the no-match state and keeps an author's hidden item hidden", async ({ page }) => {
    const area = await mount(page, "combobox-empty", markup)
    await area
      .locator("naos-combobox-item[value='cherry']")
      .evaluate((el: HTMLElement) => (el.hidden = true))
    const input = area.locator("[part~='input']")
    const status = area.locator("naos-combobox [part~='status']")
    await input.pressSequentially("zz")
    await expect(status).toHaveText("No matching options")
    await expect(status).toBeVisible()
    await expect(area.locator("naos-combobox-item:visible")).toHaveCount(0)
    expect(await activeDescendant(input)).toBeNull()
    await input.press("Escape")
    await expect(status).toBeHidden()
    await expect(area.locator("naos-combobox-item[value='apple']")).not.toHaveAttribute("hidden")
    await expect(area.locator("naos-combobox-item[value='cherry']")).toHaveAttribute("hidden", "")
  })
})

test.describe("naos-combobox light-DOM filtering edge cases (#305)", () => {
  test("never offers an item the author hid", async ({ page }) => {
    const area = await mount(
      page,
      "combobox-author-hidden",
      `<naos-combobox>
        <naos-combobox-item value="apple">Apple</naos-combobox-item>
        <naos-combobox-item value="cherry" hidden>Cherry</naos-combobox-item>
      </naos-combobox>`,
    )
    const input = area.locator("[part~='input']")
    await input.pressSequentially("ch")
    await expect(area.locator("naos-combobox [part~='status']")).toHaveText("No matching options")
    expect(await activeDescendant(input)).toBeNull()
    await input.press("ArrowDown")
    expect(await activeDescendant(input)).toBeNull()
  })

  test("keeps the label of a selected item the author hides", async ({ page }) => {
    const area = await mount(
      page,
      "combobox-hidden-selected",
      `<form><naos-combobox name="fruit" value="cherry">
        <naos-combobox-item value="apple">Apple</naos-combobox-item>
        <naos-combobox-item value="cherry">Cherry</naos-combobox-item>
      </naos-combobox></form>`,
    )
    const input = area.locator("[part~='input']")
    await expect(input).toHaveValue("Cherry")
    await area
      .locator("naos-combobox-item[value='cherry']")
      .evaluate((el: HTMLElement) => (el.hidden = true))
    await area.locator("naos-combobox-item[value='apple']").evaluate((el) => el.append(""))
    await expect(input).toHaveValue("Cherry")
    expect(await formValue(page, "combobox-hidden-selected", "fruit")).toBe("cherry")
  })

  test("won't choose a highlighted item the author hides", async ({ page }) => {
    const area = await mount(
      page,
      "combobox-hide-highlighted",
      `<naos-combobox free-text>
        <naos-combobox-item value="apple">Apple</naos-combobox-item>
        <naos-combobox-item value="cherry">Cherry</naos-combobox-item>
      </naos-combobox>`,
    )
    const combobox = area.locator("naos-combobox")
    await combobox.evaluate((element) => {
      element.addEventListener("naos-change", (event) => {
        element.setAttribute("data-changed", (event as CustomEvent<{ value: string }>).detail.value)
      })
    })
    const input = area.locator("[part~='input']")
    const cherry = area.locator("naos-combobox-item[value='cherry']")
    await input.pressSequentially("Che")
    await expect(cherry).toHaveAttribute("data-highlighted", "")
    await cherry.evaluate((el: HTMLElement) => {
      el.hidden = true
      el.click()
    })
    await expect(combobox).not.toHaveAttribute("data-changed")
    await input.press("Enter")
    await expect(combobox).toHaveAttribute("data-changed", "Che")
  })

  test("keeps typed text while filtering after a pointer choice", async ({ page }) => {
    const area = await mount(
      page,
      "combobox-typed",
      `<naos-combobox value="apple">
        <naos-combobox-item value="apple">Apple</naos-combobox-item>
        <naos-combobox-item value="cherry">Cherry</naos-combobox-item>
      </naos-combobox>`,
    )
    const input = area.locator("[part~='input']")
    await input.click()
    await area.locator("naos-combobox-item[value='cherry']").click()
    await expect(input).toHaveValue("Cherry")
    await input.fill("Apple")
    await expect(area.locator("naos-combobox-item[value='cherry']")).toBeHidden()
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(resolve)))
    await expect(input).toHaveValue("Apple")
  })

  test("doesn't highlight an unrelated option when filtering is off", async ({ page }) => {
    const area = await mount(
      page,
      "combobox-no-filter",
      `<naos-combobox free-text>
        <naos-combobox-item value="apple">Apple</naos-combobox-item>
        <naos-combobox-item value="banana">Banana</naos-combobox-item>
      </naos-combobox>`,
    )
    const combobox = area.locator("naos-combobox")
    await combobox.evaluate((element) => {
      ;(element as HTMLElement & { filter: false }).filter = false
      element.addEventListener("naos-change", (event) => {
        element.setAttribute("data-changed", (event as CustomEvent<{ value: string }>).detail.value)
      })
    })
    const input = area.locator("[part~='input']")
    await input.pressSequentially("zzz")
    await expect(area.locator("naos-combobox-item[value='apple']")).toBeVisible()
    expect(await activeDescendant(input)).toBeNull()
    await input.press("Enter")
    await expect(combobox).toHaveAttribute("data-changed", "zzz")
  })

  test("leaves one status node after reconnecting", async ({ page }) => {
    const area = await mount(
      page,
      "combobox-reconnect",
      `<naos-combobox>
        <naos-combobox-item value="apple">Apple</naos-combobox-item>
      </naos-combobox>`,
    )
    const combobox = area.locator("naos-combobox")
    const input = area.locator("[part~='input']")
    await input.pressSequentially("zz")
    await expect(area.locator("naos-combobox [part~='status']")).toBeVisible()
    await input.press("Escape")
    await combobox.evaluate((element) => {
      const parent = element.parentElement!
      element.remove()
      parent.append(element)
    })
    await input.fill("")
    await input.pressSequentially("zz")
    await expect(area.locator("naos-combobox [part~='status']")).toHaveCount(1)
    await expect(area.locator("naos-combobox [part~='status']")).toBeVisible()
  })
})

test.describe("naos-tooltip hoverable content (#306)", () => {
  test("stays open while the pointer is over the tooltip", async ({ page }) => {
    const area = await mount(
      page,
      "tooltip-hover",
      '<naos-tooltip label="Help">A longer explanation people need to read</naos-tooltip>',
      "top: 120px; left: 120px",
    )
    await page.emulateMedia({ reducedMotion: "reduce" })
    const trigger = area.locator("[part~='trigger']")
    const content = area.locator("[part~='content']")
    await trigger.hover()
    await expect(content).toBeVisible()
    const box = (await content.boundingBox())!
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 4 })
    await page.waitForTimeout(400)
    await expect(content).toBeVisible()
    await page.mouse.move(box.x + box.width + 300, box.y + 300)
    await expect(content).toBeHidden()
  })
})

test.describe("keyboard after a pointer open without focus (#308)", () => {
  // Safari doesn't focus a clicked button. A synthetic click doesn't move
  // focus in any browser, so it stands in for that click everywhere.
  const blurAndClick = (page: Page, selector: string) =>
    page.locator(selector).evaluate((trigger: HTMLElement) => {
      ;(document.activeElement as HTMLElement | null)?.blur()
      trigger.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true }))
    })

  test("naos-select takes arrow keys and End after opening", async ({ page }) => {
    const area = await mount(
      page,
      "select-pointer",
      `<naos-select>
        <naos-select-item value="one">One</naos-select-item>
        <naos-select-item value="two">Two</naos-select-item>
        <naos-select-item value="three">Three</naos-select-item>
      </naos-select>`,
    )
    await blurAndClick(page, "#select-pointer naos-select [part~='trigger']")
    await expect(area.locator("naos-select [part~='content']")).toBeVisible()
    await page.keyboard.press("End")
    await expect(area.locator("naos-select-item[value='three']")).toHaveAttribute(
      "data-highlighted",
      "",
    )
    await page.keyboard.press("Enter")
    expect(await area.locator("naos-select").evaluate((el) => (el as HTMLInputElement).value)).toBe(
      "three",
    )
  })

  test("naos-select opened with a real click takes End", async ({ page }) => {
    const area = await mount(
      page,
      "select-click",
      `<naos-select>
        <naos-select-item value="one">One</naos-select-item>
        <naos-select-item value="two">Two</naos-select-item>
      </naos-select>`,
    )
    await area.locator("naos-select [part~='trigger']").click()
    await page.keyboard.press("End")
    await expect(area.locator("naos-select-item[value='two']")).toHaveAttribute(
      "data-highlighted",
      "",
    )
  })

  test("naos-dropdown closes on Escape after opening", async ({ page }) => {
    const area = await mount(
      page,
      "dropdown-pointer",
      "<naos-dropdown><p>Panel</p></naos-dropdown>",
    )
    const root = area.locator("naos-dropdown [part~='root']")
    await blurAndClick(page, "#dropdown-pointer naos-dropdown [part~='trigger']")
    await expect(root).toHaveAttribute("data-state", "open")
    await page.keyboard.press("Escape")
    await expect(root).toHaveAttribute("data-state", "closed")
  })
})

test.describe("naos-date-picker in narrow containers (#450)", () => {
  for (const width of [220, 140]) {
    test(`keeps the control inside a ${width}px container`, async ({ page }) => {
      const area = await mount(
        page,
        "date-narrow",
        '<naos-date-picker label="Date"></naos-date-picker>',
        `width: ${width}px`,
      )
      const host = area.locator("naos-date-picker")
      const edges = await host.evaluate((element) => {
        const right = (part: string) =>
          element.shadowRoot!.querySelector(`[part~='${part}']`)!.getBoundingClientRect().right
        return {
          host: element.getBoundingClientRect().right,
          control: right("control"),
          input: right("input"),
          trigger: right("trigger"),
          clear: right("clear"),
        }
      })
      expect(edges.host).toBeLessThanOrEqual(width + 0.5)
      for (const part of ["control", "input", "trigger", "clear"] as const) {
        expect(edges[part], part).toBeLessThanOrEqual(edges.host + 0.5)
      }
    })
  }
})
