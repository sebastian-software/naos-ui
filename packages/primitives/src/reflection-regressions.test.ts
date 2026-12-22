// @vitest-environment happy-dom
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { transformComponent } from "@naos-ui/compiler"
import { flush } from "@naos-ui/testing"
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest"

import "../dist/checkbox.mjs"
import "../dist/segmented-control.mjs"
import "../dist/segmented-item.mjs"
import "../dist/select.mjs"
import "../dist/select-item.mjs"
import "../dist/slider.mjs"
import "../dist/switch.mjs"
import "../dist/toggle.mjs"

const sourceDirectory = dirname(fileURLToPath(import.meta.url))
const distDirectory = resolve(sourceDirectory, "../dist")

const parentSource = `
import { state } from "@naos-ui/core"
import { NaosCheckbox } from "./checkbox.wc.tsx"
import { NaosSegmentedControl } from "./segmented-control.wc.tsx"
import { NaosSegmentedItem } from "./segmented-item.wc.tsx"
import { NaosSelect } from "./select.wc.tsx"
import { NaosSelectItem } from "./select-item.wc.tsx"
import { NaosSlider } from "./slider.wc.tsx"

export function NaosReflectionParent() {
  const value = state("A")
  const amount = state(20)
  const checked = state(false)
  const mixed = state(false)

  return (
    <section>
      <NaosSegmentedControl value={value()}>
        <NaosSegmentedItem value="A" label="A" />
        <NaosSegmentedItem value="B" label="B" />
      </NaosSegmentedControl>
      <NaosSelect value={value()}>
        <NaosSelectItem value="A" label="A" />
        <NaosSelectItem value="B" label="B" />
      </NaosSelect>
      <NaosSlider value={amount()} />
      <NaosCheckbox checked={checked()} indeterminate={mixed()} />
      <button class="value" onClick={() => { value.set(value() === "A" ? "B" : "A"); amount.set(amount() + 20) }} />
      <button class="checked" onClick={() => checked.set(!checked())} />
      <button class="mixed" onClick={() => mixed.set(!mixed())} />
    </section>
  )
}
`

type Control = HTMLElement & Record<string, unknown> & { formResetCallback(): void }

let directory = ""

beforeAll(async () => {
  if (typeof HTMLElement.prototype.attachInternals !== "function") {
    HTMLElement.prototype.attachInternals = function attachInternals() {
      return {
        form: null,
        labels: [] as unknown as NodeList,
        shadowRoot: null,
        states: new Set(),
        validationMessage: "",
        validity: { valid: true } as ValidityState,
        willValidate: false,
        checkValidity: () => true,
        reportValidity: () => true,
        setFormValue: () => {},
        setValidity: () => {},
      } as unknown as ElementInternals
    }
  }
  directory = mkdtempSync(join(sourceDirectory, ".tmp-reflection-regressions-"))
  const { code } = transformComponent({
    filename: join(sourceDirectory, "reflection-parent.wc.tsx"),
    packageJsonPath: resolve(sourceDirectory, "../package.json"),
    source: parentSource,
  })
  const output = join(directory, "reflection-parent.gen.js")
  writeFileSync(
    output,
    code.replaceAll(
      /"\.\/([a-z-]+)\.wc\.tsx"/g,
      (_match, name: string) => `"${pathToFileURL(join(distDirectory, `${name}.mjs`)).href}"`,
    ),
  )
  await import(pathToFileURL(output).href)
})

afterAll(() => {
  if (directory) rmSync(directory, { force: true, recursive: true })
})

afterEach(() => {
  vi.restoreAllMocks()
  document.body.replaceChildren()
})

async function mountParent() {
  const host = document.createElement("naos-reflection-parent")
  document.body.append(host)
  await flush()
  const root = host.shadowRoot!
  return {
    control: (tag: string) => root.querySelector(tag) as Control,
    async click(name: string) {
      root.querySelector<HTMLButtonElement>(`button.${name}`)!.click()
      await flush()
    },
  }
}

describe("compiled parents controlling live primitives (#575)", () => {
  it("applies later values to segmented control, select and slider", async () => {
    const { control, click } = await mountParent()
    const values = () => [
      control("naos-segmented-control").value,
      control("naos-select").value,
      Number(control("naos-slider").value),
    ]
    expect(values()).toEqual(["A", "A", 20])

    await click("value")
    expect(values()).toEqual(["B", "B", 40])

    await click("value")
    expect(values()).toEqual(["A", "A", 60])
  })

  it("overrides the live value a script set in between", async () => {
    const { control, click } = await mountParent()
    control("naos-segmented-control").value = "B"
    control("naos-select").value = ""
    await flush()

    await click("value")
    await click("value")

    expect(control("naos-segmented-control").value).toBe("A")
    expect(control("naos-select").value).toBe("A")
  })

  it("reports no change event for a parent update", async () => {
    const { control, click } = await mountParent()
    const changed = vi.fn()
    control("naos-segmented-control").addEventListener("naos-change", changed)
    control("naos-select").addEventListener("naos-change", changed)

    await click("value")

    expect(changed).not.toHaveBeenCalled()
  })

  it("updates a checkbox's default and its live state until that is dirty", async () => {
    const { control, click } = await mountParent()
    const checkbox = control("naos-checkbox")

    await click("checked")
    expect(checkbox.hasAttribute("checked")).toBe(true)
    expect(checkbox.checked).toBe(true)

    await click("mixed")
    expect(checkbox.hasAttribute("indeterminate")).toBe(true)
    expect(checkbox.indeterminate).toBe(true)

    await click("mixed")
    await click("checked")
    expect(checkbox.hasAttribute("checked")).toBe(false)
    expect([checkbox.checked, checkbox.indeterminate]).toEqual([false, false])

    // A property write marks checkedness dirty; the parent then sets the default only.
    checkbox.checked = false
    await click("checked")
    expect(checkbox.hasAttribute("checked")).toBe(true)
    expect(checkbox.checked).toBe(false)
  })
})

describe("reflected reset defaults (#575)", () => {
  const cases = [
    { tag: "naos-checkbox", property: "checked" },
    { tag: "naos-switch", property: "checked" },
    { tag: "naos-toggle", property: "pressed" },
  ] as const

  /** happy-dom does not run `formResetCallback()` from `form.reset()`. */
  async function reset(form: HTMLFormElement, control: Control) {
    const callback = vi.spyOn(control, "formResetCallback")
    form.reset()
    if (callback.mock.calls.length === 0) control.formResetCallback()
    await flush()
  }

  function insert(control: Control) {
    const form = document.createElement("form")
    form.append(control)
    document.body.append(form)
    return form
  }

  it.each(cases)("$tag resets to $property written before it connects", async (entry) => {
    const control = document.createElement(entry.tag) as unknown as Control
    control[entry.property] = true
    expect(control.hasAttribute(entry.property)).toBe(true)

    const form = insert(control)
    await flush()
    expect(control[entry.property]).toBe(true)

    control[entry.property] = false
    await flush()
    // Connected writes are live state; the attribute stays the default.
    expect(control[entry.property]).toBe(false)
    expect(control.hasAttribute(entry.property)).toBe(true)

    await reset(form, control)
    expect(control[entry.property]).toBe(true)
  })

  it.each(cases)("$tag follows its $property attribute until it is dirty", async (entry) => {
    const control = document.createElement(entry.tag) as unknown as Control
    const form = insert(control)
    await flush()

    control.setAttribute(entry.property, "")
    await flush()
    expect(control[entry.property]).toBe(true)
    control.removeAttribute(entry.property)
    await flush()
    expect(control[entry.property]).toBe(false)

    control[entry.property] = true
    expect(control.hasAttribute(entry.property)).toBe(false)
    await reset(form, control)
    expect(control[entry.property]).toBe(false)
  })

  it("reflects a checkbox's indeterminate written before it connects", async () => {
    const control = document.createElement("naos-checkbox") as unknown as Control
    control.indeterminate = true
    expect(control.hasAttribute("indeterminate")).toBe(true)
    insert(control)
    await flush()
    expect(control.indeterminate).toBe(true)

    control.indeterminate = false
    await flush()
    expect(control.indeterminate).toBe(false)
    expect(control.hasAttribute("indeterminate")).toBe(true)
  })
})
