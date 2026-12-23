// @vitest-environment happy-dom
import { mount } from "@naos-ui/testing"
import { describe, expect, it } from "vitest"

import "../dist/dropdown.mjs"
import "../dist/menu.mjs"

describe("overlay primitives through @naos-ui/testing", () => {
  it("mounts with initial props and exposes its parts", async () => {
    const component = await mount("naos-dropdown", { props: { label: "Filters" } })

    const trigger = component.queryPart<HTMLButtonElement>("trigger")
    expect(trigger?.textContent).toContain("Filters")
    expect(trigger?.getAttribute("aria-expanded")).toBe("false")
    component.unmount()
  })

  it("updates rendered output when props change", async () => {
    const component = await mount("naos-dropdown", { props: { label: "Filters" } })

    await component.setProps({ label: "Sorting", open: true })

    expect(component.queryPart("trigger")?.textContent).toContain("Sorting")
    expect(component.queryPart("root")?.getAttribute("data-state")).toBe("open")
    component.unmount()
  })

  it("emits a typed naos-open-change event on activation", async () => {
    const component = await mount("naos-dropdown")
    const changes = component.capture<{ open: boolean }>("naos-open-change")

    component.queryPart<HTMLButtonElement>("trigger")?.click()

    expect(changes.count).toBe(1)
    expect(changes.last?.detail.open).toBe(true)
    component.unmount()
  })

  it("suppresses activation while disabled", async () => {
    const component = await mount("naos-menu", { props: { disabled: true } })
    const changes = component.capture("naos-open-change")

    const trigger = component.queryPart<HTMLButtonElement>("trigger")
    expect(trigger?.disabled).toBe(true)
    trigger?.click()

    expect(changes.count).toBe(0)
    component.unmount()
  })
})
