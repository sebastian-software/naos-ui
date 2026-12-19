// @vitest-environment happy-dom
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { type DefaultTreeAdapterMap, parseFragment } from "parse5"
import { afterAll, beforeAll, describe, expect, it } from "vitest"

import { type DomBackend, renderDeclarativeShadowDom, transformComponent } from "./index.js"

// #403: a prerendered `<form action={...}>` must not submit its fields as a
// GET to the current page before the element upgrades. The prerender writes
// a `javascript:` guard action (plus `method="post"`); hydration replaces it
// with a string URL or wires the form action, and the upgraded form submits
// through it.

type ParsedNode = DefaultTreeAdapterMap["childNode"]
type ParsedElement = DefaultTreeAdapterMap["element"]

const sourceDirectory = dirname(fileURLToPath(import.meta.url))
const runtimeEntry = resolve(sourceDirectory, "../../runtime/src/internal.ts")
const actionsEntry = resolve(sourceDirectory, "../../actions/src/index.ts")
const packageJsonPath = resolve(sourceDirectory, "../package.json")

const loginSource = `
import { login } from "./form-actions.js"

export function LoginForm() {
  return (
    <form action={login}>
      <input name="user" value="ada" />
      <input name="password" type="password" value="secret" />
      <button>Sign in</button>
    </form>
  )
}
`

// The URL is a module export, so the prerender cannot see it.
const searchSource = `
import { searchUrl } from "./form-actions.js"

export function SearchForm() {
  return (
    <form action={searchUrl}>
      <input name="q" />
    </form>
  )
}
`

let directory = ""
let actionsModule: {
  login: { state(): string; pending(): boolean }
  searchUrl: string
}
const fileUrl = (path: string) => pathToFileURL(path).href
const tick = () => new Promise((resolve) => setTimeout(resolve, 0))
let nextTag = 0

function compile(source: string, name: string, domBackend?: DomBackend) {
  const filename = join(sourceDirectory, `${name}.wc.tsx`)
  const result = transformComponent({ domBackend, filename, packageJsonPath, source })
  const html = renderDeclarativeShadowDom({ filename, packageJsonPath, source }).html
  return { code: result.code, html, tagName: result.tagName }
}

function materialize(node: ParsedNode): Node {
  if (node.nodeName === "#text") return document.createTextNode((node as { value: string }).value)
  if (node.nodeName === "#comment") return document.createComment((node as { data: string }).data)
  const element = node as ParsedElement
  const created = document.createElementNS(element.namespaceURI, element.tagName)
  for (const attribute of element.attrs) created.setAttribute(attribute.name, attribute.value)
  for (const child of element.childNodes) created.append(materialize(child))
  return created
}

/** Writes the compiled module under a fresh tag name next to the actions module. */
function writeModule(code: string, tagName: string, uniqueTag: string) {
  const file = join(directory, `${uniqueTag}.gen.js`)
  writeFileSync(
    file,
    code
      .replaceAll(`"${tagName}"`, JSON.stringify(uniqueTag))
      .replaceAll('"@naos-ui/runtime/internal"', JSON.stringify(fileUrl(runtimeEntry))),
  )
  return file
}

/** Attaches the parsed shadow tree to a host, as the parser would, without loading the module. */
function prerender(html: string, tagName: string, uniqueTag: string) {
  const fragment = parseFragment(html.replaceAll(tagName, uniqueTag))
  const parsedHost = fragment.childNodes.find((node): node is ParsedElement => "tagName" in node)!
  const template = parsedHost.childNodes.find(
    (node): node is DefaultTreeAdapterMap["template"] =>
      "tagName" in node && node.tagName === "template",
  )!
  const host = document.createElement(uniqueTag)
  const root = host.attachShadow({ mode: "open" })
  for (const child of template.content.childNodes) root.append(materialize(child))
  document.body.append(host)
  return { host, root }
}

async function load(file: string) {
  const errors: unknown[] = []
  const onError = (event: ErrorEvent) => errors.push(event.error ?? event.message)
  window.addEventListener("error", onError)
  await import(/* @vite-ignore */ fileUrl(file)).catch((error: unknown) => errors.push(error))
  await tick()
  window.removeEventListener("error", onError)
  return errors
}

const formAttributes = (form: Element) =>
  Object.fromEntries([...form.attributes].map(({ name, value }) => [name, value]))

beforeAll(async () => {
  const buildDirectory = resolve(sourceDirectory, "../build")
  mkdirSync(buildDirectory, { recursive: true })
  directory = mkdtempSync(join(buildDirectory, "dsd-form-action-"))
  const actionsFile = join(directory, "form-actions.js")
  writeFileSync(
    actionsFile,
    `import { formAction } from ${JSON.stringify(fileUrl(actionsEntry))}
export const login = formAction(async (_state, data) => data.get("user") + ":" + data.get("password"), "")
export const searchUrl = "/search"
`,
  )
  actionsModule = await import(/* @vite-ignore */ fileUrl(actionsFile))
})

afterAll(() => {
  document.body.replaceChildren()
  if (directory) rmSync(directory, { force: true, recursive: true })
})

describe("prerendered <form action={...}> (#403)", () => {
  // The template backend does not take <form> yet; `auto` falls back.
  for (const backend of ["imperative", "auto"] as const) {
    it(`guards the form until upgrade, then submits through the action (${backend})`, async () => {
      const { code, html, tagName } = compile(loginSource, "login-form", backend)
      const uniqueTag = `${tagName}-${nextTag++}`
      const { root } = prerender(html, tagName, uniqueTag)
      const form = root.querySelector("form")!

      // Before upgrade: a submission cannot reach the server with the fields.
      expect(form.getAttribute("method")).toBe("post")
      expect(form.getAttribute("action")).toMatch(/^javascript:throw new Error\(/)
      expect(form.getAttribute("action")).not.toContain("secret")

      const errors = await load(writeModule(code, tagName, uniqueTag))
      expect(errors).toEqual([])
      // Hydration kept the server form and its guard.
      expect(root.querySelector("form")).toBe(form)
      expect(form.getAttribute("action")).toMatch(/^javascript:/)

      const submit = new SubmitEvent("submit", { bubbles: true, cancelable: true })
      form.dispatchEvent(submit)
      expect(submit.defaultPrevented).toBe(true)
      await tick()
      expect(actionsModule.login.state()).toBe("ada:secret")

      // A client-rendered form ends with the same attributes.
      const fresh = document.createElement(uniqueTag)
      document.body.append(fresh)
      await tick()
      const freshForm = fresh.shadowRoot!.querySelector("form")!
      expect(formAttributes(freshForm)).toEqual(
        Object.fromEntries(
          Object.entries(formAttributes(form)).filter(([name]) => !name.startsWith("data-naos-")),
        ),
      )
    })
  }

  it("replaces the guard with a string URL known only at runtime", async () => {
    const { code, html, tagName } = compile(searchSource, "search-form")
    const uniqueTag = `${tagName}-${nextTag++}`
    const { root } = prerender(html, tagName, uniqueTag)
    const form = root.querySelector("form")!
    expect(form.getAttribute("action")).toMatch(/^javascript:/)
    expect(form.getAttribute("method")).toBe("post")

    const errors = await load(writeModule(code, tagName, uniqueTag))
    expect(errors).toEqual([])
    expect(root.querySelector("form")).toBe(form)
    // Native submission to the URL, with the method the author wrote (none).
    expect(form.getAttribute("action")).toBe(actionsModule.searchUrl)
    expect(form.hasAttribute("method")).toBe(false)

    const fresh = document.createElement(uniqueTag)
    document.body.append(fresh)
    await tick()
    const freshForm = fresh.shadowRoot!.querySelector("form")!
    expect(freshForm.getAttribute("action")).toBe(actionsModule.searchUrl)
    expect(freshForm.hasAttribute("method")).toBe(false)
  })
})
