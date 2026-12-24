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

test("a field named like a DOM property does not hide the ancestors of the form", async ({
  page,
}) => {
  // `form.parentNode` is this input, not the parent of the form.
  const { form, values } = await mount(
    page,
    `<input name="parentNode" value="field">
     <demo-quantity name="seats" label="Seats" value="2"></demo-quantity>`,
  )
  const quantity = form.locator("demo-quantity")
  // A Playwright click would walk up through `form.parentNode` itself and hang.
  await quantity
    .getByRole("button", { name: "Increase" })
    .evaluate((button) => (button as HTMLButtonElement).click())
  await expect(quantity.locator("output")).toHaveText("3")
  expect(await values()).toEqual({ parentNode: "field", seats: "3" })
})
