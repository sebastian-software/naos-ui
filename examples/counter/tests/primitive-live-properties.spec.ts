import { expect, test, type Page } from "@playwright/test"

type Live = HTMLElement & { open: boolean; value: unknown }

/** Mounts `html` in a fixed form and records the events a script write must not fire. */
async function mountForm(page: Page, html: string) {
  await page.goto("/")
  await page.emulateMedia({ reducedMotion: "reduce" })
  await page.evaluate((markup) => {
    const form = document.createElement("form")
    form.id = "live-form"
    form.style.cssText = "position: fixed; top: 0; left: 0; z-index: 99999; background: white"
    form.innerHTML = markup
    const log: string[] = []
    ;(window as unknown as { liveLog: string[] }).liveLog = log
    for (const type of ["naos-change", "naos-input", "naos-open-change", "naos-complete"]) {
      form.addEventListener(type, (event) => {
        log.push(
          `${(event.target as Element).id}:${type}:${JSON.stringify((event as CustomEvent).detail)}`,
        )
      })
    }
    document.body.append(form)
  }, html)
  return {
    form: page.locator("#live-form"),
    log: () => page.evaluate(() => (window as unknown as { liveLog: string[] }).liveLog.splice(0)),
    formValue: (name: string) =>
      page.evaluate(
        (field) => new FormData(document.querySelector<HTMLFormElement>("#live-form")!).get(field),
        name,
      ),
    reset: () =>
      page.evaluate(() => document.querySelector<HTMLFormElement>("#live-form")!.reset()),
  }
}

const read = (page: Page, id: string, name: "open" | "value") =>
  page.evaluate(
    ([target, key]) => (document.getElementById(target!) as Live)[key as "value"],
    [id, name],
  )

const write = (page: Page, id: string, name: "open" | "value", value: unknown) =>
  page.evaluate(
    ([target, key, next]) => {
      ;(document.getElementById(target as string) as unknown as Record<string, unknown>)[
        key as string
      ] = next
    },
    [id, name, value] as const,
  )

test("combobox .value follows the picked option and applies later writes (#301)", async ({
  page,
}) => {
  const { form, log, formValue, reset } = await mountForm(
    page,
    `<naos-combobox id="fruit" name="fruit" value="a" label="Fruit">
      <naos-combobox-item value="a" label="Apple"></naos-combobox-item>
      <naos-combobox-item value="b" label="Banana"></naos-combobox-item>
      <naos-combobox-item value="c" label="Cherry"></naos-combobox-item>
    </naos-combobox>`,
  )
  const combobox = form.locator("#fruit")
  const input = combobox.locator("[part~='input']")
  await expect(input).toHaveValue("Apple")
  await combobox.locator("[part~='trigger']").click()
  await combobox.locator("naos-combobox-item[value='b']").click()
  await expect(input).toHaveValue("Banana")
  expect(await read(page, "fruit", "value")).toBe("b")
  expect(await log()).toContain('fruit:naos-change:{"value":"b"}')

  // Written while the list is open: it closes, and nothing is reported.
  await combobox.locator("[part~='trigger']").click()
  await expect(combobox.locator("[part~='content']")).toBeVisible()
  await log()
  await write(page, "fruit", "value", "c")
  expect(await read(page, "fruit", "value")).toBe("c")
  expect(await formValue("fruit")).toBe("c")
  await expect(input).toHaveValue("Cherry")
  await expect(combobox.locator("[part~='content']")).toBeHidden()
  // Like a native control, a script write doesn't report a change, an input
  // or the list closing.
  expect(await log()).toEqual([])
  // The attribute still holds the reset value.
  await expect(combobox).toHaveAttribute("value", "a")
  await reset()
  await expect(input).toHaveValue("Apple")
  expect(await read(page, "fruit", "value")).toBe("a")
})

test("number input, slider, pin input and date picker apply .value writes (#301)", async ({
  page,
}) => {
  const { form, log, formValue, reset } = await mountForm(
    page,
    `<naos-number-input id="count" name="count" value="2" min="1" max="9" label="Count"></naos-number-input>
    <naos-slider id="volume" name="volume" value="50" label="Volume"></naos-slider>
    <naos-pin-input id="pin" name="pin" value="12" label="Code"></naos-pin-input>
    <naos-date-picker id="day" name="day" value="2026-06-18" label="Day"></naos-date-picker>`,
  )

  // User input still updates the property and reports a change.
  await form.locator("#count [part~='increment']").click()
  expect(await read(page, "count", "value")).toBe("3")
  await form.locator("#volume [part~='thumb']").focus()
  await page.keyboard.press("ArrowRight")
  expect(await read(page, "volume", "value")).toBe(51)
  await form.locator("#pin [part~='input']").nth(2).fill("3")
  expect(await read(page, "pin", "value")).toBe("123")
  await form.locator("#day [part~='trigger']").click()
  await form.locator("#day [part~='cell-trigger'][data-value='2026-06-19']").click()
  expect(await read(page, "day", "value")).toBe("2026-06-19")
  const reported = await log()
  for (const id of ["count", "volume", "pin", "day"])
    expect(reported.some((entry) => entry.startsWith(`${id}:naos-change:`))).toBe(true)

  await write(page, "count", "value", "7")
  await write(page, "volume", "value", 20)
  await write(page, "pin", "value", "9876")
  await write(page, "day", "value", "2026-03-14")

  expect(await read(page, "count", "value")).toBe("7")
  expect(await read(page, "volume", "value")).toBe(20)
  expect(await read(page, "pin", "value")).toBe("9876")
  expect(await read(page, "day", "value")).toBe("2026-03-14")
  expect(await formValue("count")).toBe("7")
  expect(await formValue("volume")).toBe("20")
  expect(await formValue("pin")).toBe("9876")
  expect(await formValue("day")).toBe("2026-03-14")
  await expect(form.locator("#count [part~='input']")).toHaveValue("7")
  await expect(form.locator("#volume [part~='thumb']")).toHaveAttribute("aria-valuenow", "20")
  await expect(form.locator("#pin [part~='input']").nth(3)).toHaveValue("6")
  await expect(form.locator("#day [part~='root']")).toHaveAttribute("data-value", "2026-03-14")
  // Script writes report nothing, not even the pin input's completion.
  expect(await log()).toEqual([])

  // The controls keep their own rules: the range clamps, the pattern filters.
  await write(page, "count", "value", "40")
  await write(page, "pin", "value", "4a5")
  expect(await read(page, "count", "value")).toBe("9")
  expect(await read(page, "pin", "value")).toBe("45")
  expect(await log()).toEqual([])

  // The attributes keep the reset values.
  await expect(form.locator("#count")).toHaveAttribute("value", "2")
  await reset()
  expect(await read(page, "count", "value")).toBe("2")
  expect(await read(page, "volume", "value")).toBe(50)
  expect(await read(page, "pin", "value")).toBe("12")
  expect(await read(page, "day", "value")).toBe("2026-06-18")
  // The pin input reported its reset before this change and still does.
  expect(await log()).toContain('pin:naos-change:{"complete":false,"value":"12"}')
})

for (const tag of ["naos-menu", "naos-context-menu", "naos-tooltip", "naos-hover-card"]) {
  test(`${tag} .open follows the overlay and applies later writes (#301)`, async ({ page }) => {
    const items = tag.endsWith("menu")
      ? `<naos-menu-item value="copy" label="Copy"></naos-menu-item>`
      : ""
    const { form, log } = await mountForm(page, `<${tag} id="overlay">${items}</${tag}>`)
    const overlay = form.locator("#overlay")
    const content = overlay.locator("[part~='content']")
    const trigger = overlay.locator("[part~='trigger']")

    await write(page, "overlay", "open", true)
    await expect(content).toBeVisible()
    expect(await read(page, "overlay", "open")).toBe(true)
    await write(page, "overlay", "open", false)
    await expect(content).toBeHidden()
    expect(await read(page, "overlay", "open")).toBe(false)
    expect(await log()).toEqual([])
    await expect(overlay).not.toHaveAttribute("open")

    // User interaction still reports, and the property follows it.
    if (tag === "naos-menu") await trigger.click()
    else if (tag === "naos-context-menu") await trigger.click({ button: "right" })
    else await trigger.focus()
    await expect(content).toBeVisible()
    expect(await read(page, "overlay", "open")).toBe(true)
    expect(await log()).toEqual(['overlay:naos-open-change:{"open":true}'])
    await page.keyboard.press("Escape")
    await expect(content).toBeHidden()
    expect(await read(page, "overlay", "open")).toBe(false)
  })
}

test("menu applies an .open veto from its own open-change listener (#301)", async ({ page }) => {
  const { form } = await mountForm(
    page,
    `<naos-menu id="overlay"><naos-menu-item value="copy" label="Copy"></naos-menu-item></naos-menu>`,
  )
  await page.evaluate(() => {
    const menu = document.getElementById("overlay") as Live
    menu.addEventListener("naos-open-change", (event) => {
      if ((event as CustomEvent<{ open: boolean }>).detail.open) menu.open = false
    })
  })
  const overlay = form.locator("#overlay")
  await overlay.locator("[part~='trigger']").click()
  await expect(overlay.locator("[part~='content']")).toBeHidden()
  expect(await read(page, "overlay", "open")).toBe(false)
  await expect(overlay.locator("[part~='trigger']")).toHaveAttribute("aria-expanded", "false")
})

test("combobox and pin input apply a .value write from their own change listener (#301)", async ({
  page,
}) => {
  const { form, formValue } = await mountForm(
    page,
    `<naos-combobox id="fruit" name="fruit" value="a" label="Fruit">
      <naos-combobox-item value="a" label="Apple"></naos-combobox-item>
      <naos-combobox-item value="b" label="Banana"></naos-combobox-item>
      <naos-combobox-item value="c" label="Cherry"></naos-combobox-item>
    </naos-combobox>
    <naos-pin-input id="pin" name="pin" value="12" label="Code"></naos-pin-input>`,
  )
  await page.evaluate(() => {
    const fruit = document.getElementById("fruit") as Live
    fruit.addEventListener("naos-change", (event) => {
      if ((event as CustomEvent<{ value: string }>).detail.value === "b") fruit.value = "c"
    })
    const pin = document.getElementById("pin") as Live
    pin.addEventListener("naos-change", (event) => {
      const { value } = (event as CustomEvent<{ value: string }>).detail
      if (value === "123") pin.value = "12"
      if (value === "125") pin.value = "99"
    })
  })
  const combobox = form.locator("#fruit")
  await combobox.locator("[part~='trigger']").click()
  await combobox.locator("naos-combobox-item[value='b']").click()
  expect(await read(page, "fruit", "value")).toBe("c")
  expect(await formValue("fruit")).toBe("c")
  await expect(combobox.locator("[part~='input']")).toHaveValue("Cherry")

  const inputs = form.locator("#pin [part~='input']")
  // A veto: the typed digit doesn't stick.
  await inputs.nth(2).fill("3")
  await expect.poll(() => read(page, "pin", "value")).toBe("12")
  await expect(inputs.nth(2)).toHaveValue("")
  expect(await formValue("pin")).toBe("12")
  // A rewrite: the listener's value wins, and the controller agrees with it.
  await inputs.nth(2).fill("5")
  await expect.poll(() => read(page, "pin", "value")).toBe("99")
  await expect(inputs.nth(0)).toHaveValue("9")
  await expect(inputs.nth(2)).toHaveValue("")
  await write(page, "pin", "value", "125")
  expect(await read(page, "pin", "value")).toBe("125")
})

test("disabled controls keep their value when they refuse a write (#301)", async ({ page }) => {
  const { form, formValue, log } = await mountForm(
    page,
    `<naos-slider id="volume" name="volume" value="50" disabled label="Volume"></naos-slider>
    <naos-date-picker id="day" name="day" value="2026-06-18" disabled label="Day"></naos-date-picker>
    <naos-date-picker id="fixed" name="fixed" value="2026-06-18" read-only label="Fixed"></naos-date-picker>
    <naos-number-input id="count" name="count" value="2" label="Count"></naos-number-input>`,
  )
  // Reconnecting a locked control used to leave it out of step with its state.
  await page.evaluate(async () => {
    const form = document.getElementById("live-form")!
    const nodes = [...form.children]
    for (const node of nodes) node.remove()
    await new Promise((resolve) => setTimeout(resolve, 0))
    form.append(...nodes)
  })
  await write(page, "volume", "value", 20)
  await write(page, "day", "value", "2026-03-14")
  expect(await read(page, "volume", "value")).toBe(50)
  expect(await read(page, "day", "value")).toBe("2026-06-18")
  // Read-only only stops the user, like a native input.
  await write(page, "fixed", "value", "2026-03-14")
  expect(await formValue("fixed")).toBe("2026-03-14")

  // Whitespace clears a number input, as on a native one.
  await write(page, "count", "value", "  ")
  expect(await read(page, "count", "value")).toBe("")
  await expect(form.locator("#count [part~='input']")).toHaveValue("")
  expect(await log()).toEqual([])
})

test("a deferred pin input write yields to later writes and cancels the completion (#301)", async ({
  page,
}) => {
  const { form, log } = await mountForm(
    page,
    `<naos-pin-input id="pin" name="pin" value="123" label="Code"></naos-pin-input>`,
  )
  await page.evaluate(() => {
    const pin = document.getElementById("pin") as Live
    // Runs first and queues its write before the rewrite below is deferred, so
    // the deferred rewrite is the stale one by the time it would apply.
    pin.addEventListener("naos-change", (event) => {
      if ((event as CustomEvent<{ value: string }>).detail.value === "1235")
        queueMicrotask(() => (pin.value = "56"))
    })
    pin.addEventListener("naos-change", (event) => {
      const { value } = (event as CustomEvent<{ value: string }>).detail
      // A veto of the completing digit, and a rewrite a later write overrides.
      if (value === "1234") pin.value = "123"
      if (value === "1235") pin.value = "99"
    })
  })
  const inputs = form.locator("#pin [part~='input']")
  await inputs.nth(3).fill("4")
  await expect.poll(() => read(page, "pin", "value")).toBe("123")
  expect(await log()).toEqual(['pin:naos-change:{"complete":true,"value":"1234"}'])

  await inputs.nth(3).fill("5")
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 0)))
  expect(await read(page, "pin", "value")).toBe("56")
})

test("free-text combobox shows a custom value its change listener writes (#301)", async ({
  page,
}) => {
  const { form, log } = await mountForm(
    page,
    `<naos-combobox id="fruit" name="fruit" value="a" free-text label="Fruit">
      <naos-combobox-item value="a" label="Apple"></naos-combobox-item>
      <naos-combobox-item value="b" label="Banana"></naos-combobox-item>
    </naos-combobox>`,
  )
  await page.evaluate(() => {
    const fruit = document.getElementById("fruit") as Live
    fruit.addEventListener("naos-change", (event) => {
      if ((event as CustomEvent<{ value: string }>).detail.value === "b") fruit.value = "Mango"
    })
  })
  const combobox = form.locator("#fruit")
  await combobox.locator("[part~='trigger']").click()
  await log()
  await combobox.locator("naos-combobox-item[value='b']").click()
  expect(await read(page, "fruit", "value")).toBe("Mango")
  await expect(combobox.locator("[part~='input']")).toHaveValue("Mango")
  expect((await log()).filter((entry) => entry.includes("naos-input"))).toEqual([])
})

test("slider and date picker apply writes after their state drifted from the control (#301)", async ({
  page,
}) => {
  const { form } = await mountForm(
    page,
    `<naos-slider id="volume" name="volume" value="50" label="Volume"></naos-slider>
    <naos-date-picker id="day" name="day" value="2026-06-18" label="Day"></naos-date-picker>`,
  )
  // Move the inner controls without telling the hosts, as a refused restore
  // after reconnecting a disabled control would.
  await page.evaluate(() => {
    const inner = (id: string, tag: string) =>
      document.getElementById(id)!.shadowRoot!.querySelector(tag) as unknown as {
        value: unknown
      }
    inner("volume", "ui-slider").value = 0
    inner("day", "ui-date-picker").value = null
  })
  // Writing the value the control already holds still updates the host.
  await write(page, "volume", "value", 0)
  expect(await read(page, "volume", "value")).toBe(0)
  await write(page, "day", "value", "")
  expect(await read(page, "day", "value")).toBe("")
  await expect(form.locator("#day [part~='root']")).toHaveAttribute("data-value", "")
})

test("slider and date picker refuse writes while disabled, even after drifting (#301)", async ({
  page,
}) => {
  await mountForm(
    page,
    `<naos-slider id="volume" name="volume" value="50" label="Volume"></naos-slider>
    <naos-slider id="loose" name="loose" value="50" label="Loose"></naos-slider>
    <naos-date-picker id="day" name="day" value="2026-06-18" label="Day"></naos-date-picker>`,
  )
  // Drift the inner controls, then disable two of the hosts.
  await page.evaluate(async () => {
    const inner = (id: string, tag: string) =>
      document.getElementById(id)!.shadowRoot!.querySelector(tag) as unknown as {
        value: unknown
      }
    inner("volume", "ui-slider").value = 0
    inner("loose", "ui-slider").value = 0
    inner("day", "ui-date-picker").value = null
    for (const id of ["volume", "day"])
      (document.getElementById(id) as HTMLElement & { disabled: boolean }).disabled = true
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
  await write(page, "volume", "value", 0)
  await write(page, "day", "value", "")
  expect(await read(page, "volume", "value")).toBe(50)
  expect(await read(page, "day", "value")).toBe("2026-06-18")
  // An enabled slider reports what it clamped a write to.
  await write(page, "loose", "value", -10)
  expect(await read(page, "loose", "value")).toBe(0)
})

test("pin input still reports completion when a listener writes the code back (#301)", async ({
  page,
}) => {
  const { form, log } = await mountForm(
    page,
    `<naos-pin-input id="pin" name="pin" value="123" label="Code"></naos-pin-input>`,
  )
  await page.evaluate(() => {
    const pin = document.getElementById("pin") as Live
    pin.addEventListener("naos-change", (event) => {
      pin.value = (event as CustomEvent<{ value: string }>).detail.value
    })
  })
  await form.locator("#pin [part~='input']").nth(3).fill("4")
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 0)))
  expect(await read(page, "pin", "value")).toBe("1234")
  expect(await log()).toEqual([
    'pin:naos-change:{"complete":true,"value":"1234"}',
    'pin:naos-complete:{"value":"1234"}',
  ])
})
