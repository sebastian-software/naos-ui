// @vitest-environment happy-dom
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { transformComponent } from "@naos-ui/compiler"
import { flush } from "@naos-ui/testing"
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest"

import "../dist/dialog.mjs"
import "../dist/dropdown.mjs"
import "../dist/menu.mjs"
import "../dist/menu-item.mjs"
import "../dist/popover.mjs"
import "../dist/tooltip.mjs"

const sourceDirectory = dirname(fileURLToPath(import.meta.url))
const distDirectory = resolve(sourceDirectory, "../dist")

const parentSource = `
import { state } from "@naos-ui/core"
import { NaosDialog } from "./dialog.wc.tsx"
import { NaosDropdown } from "./dropdown.wc.tsx"
import { NaosMenu } from "./menu.wc.tsx"
import { NaosMenuItem } from "./menu-item.wc.tsx"
import { NaosPopover } from "./popover.wc.tsx"
import { NaosTooltip } from "./tooltip.wc.tsx"

export function NaosReflectionParent() {
  const label = state("Open")
  const checked = state(false)
  const disabled = state(false)

  return (
    <section>
      <NaosDialog modal={false} label={label()} />
      <NaosDropdown label={label()} />
      <NaosPopover label={label()} />
      <NaosTooltip disabled={disabled()} label={label()} />
      <NaosMenu disabled={disabled()} label={label()}>
        <NaosMenuItem type="checkbox" value="grid" label="Grid" checked={checked()} />
      </NaosMenu>
      <button class="label" onClick={() => label.set("Close")} />
      <button class="checked" onClick={() => checked.set(!checked())} />
      <button class="disabled" onClick={() => disabled.set(!disabled())} />
    </section>
  )
}
`

const overlays = ["naos-dialog", "naos-dropdown", "naos-popover", "naos-tooltip", "naos-menu"]

let directory = ""

beforeAll(async () => {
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
  document.body.replaceChildren()
})

async function mountParent() {
  const host = document.createElement("naos-reflection-parent")
  document.body.append(host)
  await flush()
  const root = host.shadowRoot!
  const control = (tag: string) => root.querySelector(tag) as HTMLElement & Record<string, unknown>
  return {
    control,
    states: () => overlays.map((tag) => control(tag).open),
    async write(open: boolean) {
      for (const tag of overlays) control(tag).open = open
      await flush()
    },
    async click(name: string) {
      root.querySelector<HTMLButtonElement>(`button.${name}`)!.click()
      await flush()
    },
  }
}

describe("compiled parents rendering primitives (#575)", () => {
  it.each(overlays)("opens and closes %s from script without reporting a change", async (tag) => {
    const { control } = await mountParent()
    const element = control(tag)
    const changed = vi.fn()
    element.addEventListener("naos-open-change", changed)
    expect(element.open).toBe(false)
    for (const open of [true, false]) {
      element.open = open
      await flush()
      expect(element.open).toBe(open)
    }
    expect(changed).not.toHaveBeenCalled()
  })

  it("applies later props without resetting the live .open a script wrote", async () => {
    const { control, states, click, write } = await mountParent()
    await write(true)

    await click("label")
    for (const tag of overlays) {
      const trigger = control(tag).shadowRoot!.querySelector('[part~="trigger"]')
      expect(trigger?.textContent, tag).toContain("Close")
    }
    expect(states()).toEqual(overlays.map(() => true))
  })
})

describe("reflected attributes the primitives depend on (#532)", () => {
  it("follows a parent's checked state on a menu item, back and forth", async () => {
    const { control, click } = await mountParent()
    const item = control("naos-menu-item")
    control("naos-menu").open = true
    expect(item.getAttribute("role")).toBe("menuitemcheckbox")
    expect(item.getAttribute("aria-checked")).toBe("false")

    await click("checked")
    expect(item.hasAttribute("checked")).toBe(true)
    expect(item.getAttribute("aria-checked")).toBe("true")

    await click("checked")
    expect(item.hasAttribute("checked")).toBe(false)
    expect(item.getAttribute("aria-checked")).toBe("false")
  })

  it("closes a tooltip and a menu the parent disables, and keeps them closed", async () => {
    const { control, click, write } = await mountParent()
    await write(true)
    await click("disabled")
    for (const tag of ["naos-tooltip", "naos-menu"]) {
      expect(control(tag).hasAttribute("disabled")).toBe(true)
      expect(control(tag).open).toBe(false)
      control(tag).open = true
      expect(control(tag).open).toBe(false)
    }
  })

  it("reflects only the props a primitive opts in", async () => {
    const { control, click } = await mountParent()
    await click("label")
    await click("disabled")
    // Menus read `label` and `disabled` back from the host; the rest keep labels in the shadow tree.
    expect(control("naos-menu").getAttribute("label")).toBe("Close")
    expect(control("naos-menu").hasAttribute("disabled")).toBe(true)
    expect(control("naos-tooltip").hasAttribute("disabled")).toBe(true)
  })
})
