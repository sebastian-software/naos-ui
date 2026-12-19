import { expect, test, type Page } from "@playwright/test"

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
    await area.locator("form").evaluate((form: HTMLFormElement) => form.reset())
    await expect(field).toHaveValue("100")
    expect(await formValue(page, "number-initial", "n")).toBe("100")
  })
})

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
    await expect(input).not.toHaveAttribute("aria-activedescendant")
    await input.press("Escape")
    await expect(status).toBeHidden()
    await expect(area.locator("naos-combobox-item[value='apple']")).not.toHaveAttribute("hidden")
    await expect(area.locator("naos-combobox-item[value='cherry']")).toHaveAttribute("hidden", "")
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
