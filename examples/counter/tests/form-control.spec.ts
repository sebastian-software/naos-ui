import { expect, test, type Page } from "@playwright/test"

// `formControl()` compiles a component into a form-associated Custom Element.
// `<demo-quantity>` is the smallest component that uses every part of it.

async function mount(page: Page, html: string) {
  await page.goto("/")
  await page.evaluate((html) => {
    const form = document.createElement("form")
    form.id = "quantity-form"
    form.innerHTML = html
    form.addEventListener("submit", (event) => {
      event.preventDefault()
      form.dataset.submitted = JSON.stringify([...new FormData(form)])
    })
    document.body.prepend(form)
  }, html)
  const form = page.locator("#quantity-form")
  const values = () =>
    form.evaluate((element) => Object.fromEntries(new FormData(element as HTMLFormElement)))
  return { form, values }
}

test("a compiled form control submits its live value and resets to its default", async ({
  page,
}) => {
  const { form, values } = await mount(
    page,
    `<demo-quantity name="seats" label="Seats" value="2"></demo-quantity>
     <button type="submit">Submit</button><button type="reset">Reset</button>`,
  )
  const quantity = form.locator("demo-quantity")
  expect(await values()).toEqual({ seats: "2" })

  await quantity.getByRole("button", { name: "Increase" }).click()
  await expect(quantity.locator("output")).toHaveText("3")
  await form.getByRole("button", { name: "Submit" }).click()
  await expect(form).toHaveAttribute("data-submitted", '[["seats","3"]]')

  await form.getByRole("button", { name: "Reset" }).click()
  await expect(quantity.locator("output")).toHaveText("2")
  expect(await values()).toEqual({ seats: "2" })
})

test("a compiled form control blocks an invalid submit until it is fixed", async ({ page }) => {
  const { form } = await mount(
    page,
    `<demo-quantity name="seats" label="Seats" min="1"></demo-quantity>
     <button type="submit">Submit</button>`,
  )
  const quantity = form.locator("demo-quantity")
  const submit = form.getByRole("button", { name: "Submit" })
  const validity = () =>
    quantity.evaluate((element) => {
      const control = element as HTMLElement & {
        validationMessage: string
        checkValidity(): boolean
      }
      return { message: control.validationMessage, valid: control.checkValidity() }
    })
  expect(await validity()).toEqual({ message: "Choose at least 1.", valid: false })
  await submit.click()
  await expect(form).not.toHaveAttribute("data-submitted")

  await quantity.getByRole("button", { name: "Increase" }).click()
  await expect(quantity.locator("output")).toHaveText("1")
  expect(await validity()).toEqual({ message: "", valid: true })
  await submit.click()
  await expect(form).toHaveAttribute("data-submitted", '[["seats","1"]]')
})

test("a disabled fieldset disables a compiled form control without overwriting its own state", async ({
  page,
}) => {
  const { form, values } = await mount(
    page,
    `<fieldset>
       <demo-quantity id="inherited" name="seats" value="2"></demo-quantity>
       <demo-quantity id="own" name="guests" value="3" disabled></demo-quantity>
     </fieldset>`,
  )
  const inherited = form.locator("#inherited")
  const increase = inherited.getByRole("button", { name: "Increase" })
  const setFieldset = (disabled: boolean) =>
    form.locator("fieldset").evaluate((element: HTMLFieldSetElement, disabled) => {
      element.disabled = disabled
    }, disabled)

  await expect(increase).toBeEnabled()
  expect(await values()).toEqual({ seats: "2" })

  await setFieldset(true)
  await expect(increase).toBeDisabled()
  await expect(inherited).not.toHaveAttribute("disabled")
  expect(await values()).toEqual({})

  await setFieldset(false)
  await expect(increase).toBeEnabled()
  await expect(form.locator("#own").getByRole("button", { name: "Increase" })).toBeDisabled()
  expect(await values()).toEqual({ seats: "2" })
})

test("a disabled fieldset disables a control whose prop type the compiler does not resolve", async ({
  page,
}) => {
  const { form, values } = await mount(
    page,
    `<fieldset disabled>
       <demo-form-control-probe name="seats"></demo-form-control-probe>
     </fieldset>`,
  )
  const probe = form.locator("demo-form-control-probe")
  await expect(probe.getByRole("button")).toBeDisabled()
  expect(await values()).toEqual({})

  await form.locator("fieldset").evaluate((element: HTMLFieldSetElement) => {
    element.disabled = false
  })
  await expect(probe.getByRole("button")).toBeEnabled()
  expect(await values()).toEqual({ seats: "2" })

  await probe.evaluate((element) => {
    ;(element as HTMLElement & { disabled: boolean }).disabled = true
  })
  await expect(probe.getByRole("button")).toBeDisabled()
})

test("a reset without a callback initializes the state again from the current props", async ({
  page,
}) => {
  const { form, values } = await mount(
    page,
    `<demo-form-control-probe name="seats" value="2"></demo-form-control-probe>
     <button type="reset">Reset</button>`,
  )
  const probe = form.locator("demo-form-control-probe")
  const reset = form.getByRole("button", { name: "Reset" })
  await probe.getByRole("button").click()
  expect(await values()).toEqual({ seats: "3" })
  await reset.click()
  expect(await values()).toEqual({ seats: "2" })

  await probe.evaluate((element) => {
    ;(element as HTMLElement & { value: number }).value = 7
  })
  expect(await values()).toEqual({ seats: "2" })
  await reset.click()
  expect(await values()).toEqual({ seats: "7" })
})

// `form.parentNode` and `document.parentNode` return an element of that name.
// The tests click inside the page, because a Playwright click walks up through
// the form itself and hangs.
test("an element named like a DOM property does not hide the parent component", async ({
  page,
}) => {
  await page.goto("/")
  const result = await page.evaluate(() => {
    const image = document.createElement("img")
    image.name = "parentNode"
    const outer = document.createElement("demo-disclosure")
    outer.innerHTML = `<form><input name="parentNode" value="field">
      <demo-quantity name="seats" label="Seats" value="2"></demo-quantity></form>`
    document.body.prepend(image, outer)

    const depth = (element: Element) => {
      const kernel = Object.getOwnPropertySymbols(element).find(
        (symbol) => symbol.description === "naos.kernel",
      )!
      return (element as unknown as Record<symbol, { depth: number }>)[kernel]!.depth
    }
    const form = outer.querySelector("form")!
    return {
      depths: [depth(outer), depth(form.querySelector("demo-quantity")!)],
      hidden: [
        (document as Document).parentNode === (image as unknown),
        form.parentNode === (form.firstElementChild as unknown),
      ],
      values: Object.fromEntries(new FormData(form)),
    }
  })
  expect(result).toEqual({
    depths: [0, 1],
    hidden: [true, true],
    values: { parentNode: "field", seats: "2" },
  })
})

test("list rows find their record through a form with such a field", async ({ page }) => {
  await page.goto("/")
  const clicked = await page.evaluate(async () => {
    const probe = document.createElement("demo-row-form-probe")
    document.body.prepend(probe)
    const root = probe.shadowRoot ?? probe
    const results: (string | null)[] = []
    for (const selector of [
      "[data-form-rows] form:nth-of-type(2)",
      "[data-nested-rows] > div:nth-of-type(2) button",
    ]) {
      root.querySelector<HTMLElement>(selector)!.click()
      await new Promise(requestAnimationFrame)
      results.push(root.querySelector("output")!.textContent)
    }
    return results
  })
  expect(clicked).toEqual(["form b", "button b"])
})
