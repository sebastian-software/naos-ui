import { expect, test, type Page } from "@playwright/test"

// A form returns its field "style" for `form.style`, and so for every other DOM
// property. These tests run the runtime's helpers on such forms in the page.
// A walk that follows a field instead of the DOM never ends, so they time out
// quickly.
test.describe.configure({ timeout: 15_000 })

async function open(page: Page) {
  await page.goto("/")
  await page.evaluate(async () => {
    const load = (id: string) => import(/* @vite-ignore */ `/@id/${id}`)
    Object.assign(globalThis, {
      actions: await load("@naos-ui/actions"),
      internal: await load("@naos-ui/runtime/internal"),
    })
  })
}

// The modules above, for the code in `page.evaluate()`.
declare const actions: typeof import("@naos-ui/actions")
declare const internal: typeof import("@naos-ui/runtime/internal")

test("style bindings of a form with a field named style", async ({ page }) => {
  await open(page)
  const styles = await page.evaluate(() => {
    const form = document.createElement("form")
    form.innerHTML = `<select name="style"><option>Modern</option></select>`
    const style = () => form.getAttribute("style")
    const seen: (string | null)[] = []
    const previous = internal.setStyleProp(form, "color", "red", null)
    seen.push(style())
    internal.setStyleProp(form, "--gap", "4px", null)
    internal.setStyleProp(form, "color", null, previous)
    seen.push(style())
    internal.applySpreadAttributes(form, internal.spreadCache(), { style: { top: "1px" } })
    seen.push(style())
    return seen
  })
  expect(styles).toEqual(["color: red;", "--gap: 4px;", "--gap: 4px; top: 1px;"])
})

test("list rows that are forms keep their order with a field named nextSibling", async ({
  page,
}) => {
  await open(page)
  const orders = await page.evaluate(() => {
    const list = document.createElement("div")
    const rows = ["a", "b", "c"].map((id) => {
      const form = document.createElement("form")
      form.id = id
      form.innerHTML = `<input name="nextSibling">`
      return form
    })
    const order = () => Array.from(list.children, (row) => row.id).join("")
    const seen: string[] = []
    for (const next of [rows, [rows[2]!, rows[0]!, rows[1]!], [rows[1]!]]) {
      internal.reconcileKeyedNodes(list, next)
      seen.push(order())
    }
    return seen
  })
  expect(orders).toEqual(["abc", "cab", "b"])
})

test("hydration finds markers on and in a form with fields named like node properties", async ({
  page,
}) => {
  await open(page)
  const found = await page.evaluate(() => {
    const root = document.createElement("div")
    root.innerHTML = `<form data-naos-node="0"><input name="nodeType"><input name="childNodes">
      <b data-naos-node="1"></b></form>`
    const markers = internal.hydrationMarkers(root)
    const fragment = document.createDocumentFragment()
    fragment.append(root.cloneNode(true))
    return [
      internal.hydrationElement(markers, "0").localName,
      internal.hydrationElement(markers, "1").localName,
      (internal.resolveTemplateHoles(fragment, [[0, 0, 3]], [])[0] as Element).localName,
    ]
  })
  expect(found).toEqual(["form", "b", "b"])
})

test("a hydrated root drops its prerendered styles next to a form with associated fields", async ({
  page,
}) => {
  await open(page)
  const left = await page.evaluate(() => {
    const host = document.createElement("div")
    document.body.append(host)
    const root = host.attachShadow({ mode: "open" })
    // The field comes before its form, so following it would go back forever.
    root.innerHTML = `<style data-naos-style>b{}</style><input form="f" name="nextSibling">
      <form id="f"></form><style data-naos-style>i{}</style><style>u{}</style>`
    const kernel = internal.createKernel(host, {
      styles: () => [new CSSStyleSheet()],
      hydrate() {},
    })
    internal.connect(kernel)
    return Array.from(root.children, (node) => node.outerHTML)
  })
  expect(left).toEqual([
    `<input form="f" name="nextSibling">`,
    `<form id="f"></form>`,
    `<style>u{}</style>`,
  ])
})

test("template holes in a form with fields named like node properties", async ({ page }) => {
  await open(page)
  const holes = await page.evaluate(() => {
    const image = document.createElement("img")
    image.name = "createTreeWalker"
    document.body.append(image)
    const template = internal.createTemplate`<form><b><!--naos-hole--></b><input name="firstChild"><input name="nodeType"></form><form><input name="nextSibling"></form><!--naos-hole-->`
    const hole = template.content.querySelector("b")!.firstChild
    return [
      hole?.nodeType,
      template.content.lastChild?.nodeType,
      template.content.childNodes.length,
    ]
  })
  expect(holes).toEqual([3, 3, 3])
})

test("delegated rows reach a form with a field named addEventListener", async ({ page }) => {
  await open(page)
  const clicked = await page.evaluate(() => {
    const list = document.createElement("div")
    list.innerHTML = `<form><input name="addEventListener"><b></b></form><form><b></b></form>`
    document.body.append(list)
    const seen: string[] = []
    const [field, method] = list.children
    // A form with a method of its own keeps it.
    Object.assign(method!, {
      addEventListener(this: Element, ...listener: Parameters<Element["addEventListener"]>) {
        seen.push("method")
        Element.prototype.addEventListener.apply(this, listener)
      },
    })
    Object.assign(field!, { [internal.ROW]: { node: field, value: "field row" } })
    Object.assign(method!, { [internal.ROW]: { node: method, value: "method row" } })
    internal.delegateRows<{ value: string }>(list, "click", {
      node: (_event, row) => seen.push(row.value),
    })
    for (const target of list.querySelectorAll("b")) target.click()
    return seen
  })
  expect(clicked).toEqual(["field row", "method", "method row"])
})

test("the form status search stops at forms and documents that hide their properties", async ({
  page,
}) => {
  await open(page)
  const [outside, inside] = await page.evaluate(() => {
    const names = ["nodeType", "localName", "namespaceURI", "parentNode"]
    const images = names.map((name) => Object.assign(document.createElement("img"), { name }))
    const outside = document.createElement("div")
    const form = document.createElement("form")
    form.innerHTML = names.map((name) => `<input name="${name}">`).join("") + "<b></b>"
    document.body.append(...images, outside, form)
    actions.formAction(() => 1, 0).enhance(form)
    return [outside, form.querySelector("b")!].map((from) => actions.getFormStatus(from))
  })
  expect(outside).toBeNull()
  expect(inside).toEqual({ pending: false })
})
