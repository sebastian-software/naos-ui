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
      virtual: await load("@naos-ui/virtual"),
    })
  })
}

// The modules above, for the code in `page.evaluate()`.
declare const actions: typeof import("@naos-ui/actions")
declare const internal: typeof import("@naos-ui/runtime/internal")
declare const virtual: typeof import("@naos-ui/virtual")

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
  const html = await page.evaluate(() => {
    const template = internal.createTemplate`<form><input name="firstChild"><input name="nodeType"><b><!--naos-hole--></b></form><form><input name="nextSibling"></form><!--naos-hole-->`
    const [first, second, hole] = template.content.childNodes
    return [first!.lastChild!.firstChild?.nodeType, second!.nodeName, hole?.nodeType]
  })
  expect(html).toEqual([3, "FORM", 3])
})

test("delegated rows reach a form with a field named addEventListener", async ({ page }) => {
  await open(page)
  const clicked = await page.evaluate(() => {
    const list = document.createElement("div")
    list.innerHTML = `<form><input name="addEventListener"><b></b></form>`
    document.body.append(list)
    const form = list.firstElementChild!
    const record = { node: form, value: "row" }
    Object.assign(form, { [internal.ROW]: record })
    const seen: string[] = []
    internal.delegateRows<typeof record>(list, "click", {
      node: (_event, row) => seen.push(row.value),
    })
    list.querySelector("b")!.click()
    return seen
  })
  expect(clicked).toEqual(["row"])
})

test("virtual lists walk past a form with fields named like node properties", async ({ page }) => {
  await open(page)
  const result = await page.evaluate(() => {
    const scroller = document.createElement("section")
    scroller.style.cssText = "height: 50px; overflow-y: auto"
    scroller.innerHTML = `<form><input name="parentNode"><ul style="height: 200px">
      <li><form-row></form-row></li></ul></form>`
    document.body.append(scroller)
    const list = scroller.querySelector("ul")!
    // The parser drops nested forms, so this one is built by hand.
    const inner = document.createElement("form")
    inner.innerHTML = `<input name="parentElement"><button type="button">Go</button>`
    list.querySelector("form-row")!.append(inner)
    inner.querySelector("button")!.focus()
    return [
      virtual.resolveScroller(list) === scroller,
      virtual.resolveFocusedChild(list) === list.firstElementChild,
    ]
  })
  expect(result).toEqual([true, true])
})

test("the form status search ends at a document with an element named parentNode", async ({
  page,
}) => {
  await open(page)
  const status = await page.evaluate(() => {
    const image = document.createElement("img")
    image.name = "parentNode"
    const outside = document.createElement("div")
    document.body.append(image, outside)
    return actions.getFormStatus(outside)
  })
  expect(status).toBeNull()
})
