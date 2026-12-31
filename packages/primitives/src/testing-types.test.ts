import { mount } from "@naos-ui/testing"
import type { NaosMountedComponent } from "@naos-ui/testing"
import { describe, expect, it } from "vitest"

import type { NaosMenuElement, NaosMenuElementEventMap } from "../dist/menu.mjs"
import type {} from "../dist/menu-item.mjs"
import type {} from "../dist/toast.mjs"
import type {} from "../dist/toast-root.mjs"

// Compile-time checks of @naos-ui/testing against the declarations the compiler
// generates, run by tsc. Nothing is registered here, so probe() is never called.
declare const element: NaosMenuElement

async function probe() {
  const menu = await mount("naos-menu", { props: { disabled: true, label: "File" } })
  await menu.setProps({ label: "Edit", open: true })
  const typed: NaosMenuElement = menu.element

  // @ts-expect-error misspelled prop, by tag
  await mount("naos-menu", { props: { lable: "File" } })
  // @ts-expect-error misspelled prop, by element
  await mount(element, { props: { lable: "File" } })
  // @ts-expect-error misspelled prop
  await menu.setProps({ lable: "File" })
  // @ts-expect-error open is a boolean prop, by tag
  await mount("naos-menu", { props: { open: "yes" } })
  // @ts-expect-error open is a boolean prop, by element
  await mount(element, { props: { open: "yes" } })
  // @ts-expect-error open is a boolean prop
  await menu.setProps({ open: "yes" })

  const region = await mount("naos-toast-root", { props: { i18n: { close: "Schließen" } } })
  await region.setProps({ i18n: undefined })
  // @ts-expect-error unknown key inside a rich prop
  await region.setProps({ i18n: { dismiss: "Schließen" } })

  // Parameterized tests: every tag's own props are fine, unknown ones aren't.
  for (const tag of ["naos-menu", "naos-menu-item"] as const) {
    await (await mount(tag, { props: { label: "File" } })).setProps({ value: "file" })
    // @ts-expect-error misspelled prop on every element of the union
    await mount(tag, { props: { lable: "File" } })
  }

  // capture() takes the detail type from the caller, for example from the
  // generated event map.
  const opened: boolean | undefined = menu.capture<{ open: boolean }>("naos-open-change").last
    ?.detail.open
  const selected = menu.capture<NaosMenuElementEventMap["naos-select"]["detail"]>("naos-select")
  const value: string | undefined = selected.last?.detail.value
  const untyped: unknown = menu.capture("naos-open-change").last?.detail

  const handles: NaosMountedComponent[] = [menu, region]
  return [typed, opened, value, untyped, handles]
}

describe("@naos-ui/testing with generated declarations", () => {
  it("type-checks the calls in probe()", () => {
    expect(typeof probe).toBe("function")
  })
})
