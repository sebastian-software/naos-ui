// @vitest-environment happy-dom
import { flush, mount } from "@naos-ui/testing"
import { afterEach, describe, expect, it } from "vitest"

import "../dist/toast.mjs"
import "../dist/toast-root.mjs"

afterEach(() => {
  document.body.replaceChildren()
})

async function show(props: Record<string, unknown>) {
  const toast = await mount("naos-toast", { props: { duration: 0, ...props } })
  const created = toast.capture<{ id: string }>("naos-create")
  toast.queryPart<HTMLButtonElement>("trigger")!.click()
  await flush()
  return { toast, id: created.last!.detail.id }
}

describe("naos-toast and naos-toast-root", () => {
  it("shows a toast in the region, reports it and dismisses it", async () => {
    const region = await mount("naos-toast-root", { props: { label: "Updates" } })
    const statuses = region.capture<{ id: string; status: string }>("naos-status-change")
    const root = region.queryPart<HTMLElement>("root")!
    expect(root.getAttribute("role")).toBe("region")
    expect(root.getAttribute("aria-label")).toBe("Updates")

    const { id } = await show({ title: "Saved", description: "Draft stored", type: "success" })
    const shown = region.queryPart<HTMLElement>("toast")!
    expect(shown.dataset.type).toBe("success")
    expect(region.queryPart("title")?.textContent).toBe("Saved")
    expect(region.queryPart("description")?.textContent).toBe("Draft stored")
    expect(root.getAttribute("data-count")).toBe("1")
    expect(statuses.details).toEqual([{ id, status: "visible" }])

    region.queryPart<HTMLButtonElement>("close")!.click()
    await flush()
    expect(root.getAttribute("data-count")).toBe("0")
    expect(statuses.details.slice(1)).toEqual([
      { id, status: "dismissing" },
      { id, status: "unmounted" },
    ])
  })

  it("takes its text from i18n, also for toasts already shown (#307)", async () => {
    const region = await mount("naos-toast-root", { props: { i18n: { close: "Schließen" } } })
    await show({ i18n: { dismiss: "Verwerfen" } })
    const close = region.queryPart<HTMLButtonElement>("close")!
    expect(close.getAttribute("aria-label")).toBe("Schließen")
    expect(region.queryPart("toast")?.textContent).toContain("Verwerfen")

    await region.setProps({ i18n: undefined })
    expect(close.getAttribute("aria-label")).toBe("Dismiss notification")
    close.click()
    await flush()
  })

  it("builds only the toasts it shows when many arrive at once", async () => {
    const region = await mount("naos-toast-root")
    const root = region.queryPart<HTMLElement>("root")!
    const statuses = region.capture<{ id: string; status: string }>("naos-status-change")
    const toast = await mount("naos-toast", { props: { duration: 0 } })
    const created = toast.capture<{ id: string }>("naos-create")
    const built = new Set<Node>()
    const observer = new MutationObserver((records) => {
      for (const { addedNodes } of records)
        for (const node of addedNodes) if (node.nodeName === "UI-TOAST") built.add(node)
    })
    observer.observe(root, { childList: true, subtree: true })

    for (let index = 0; index < 10; index += 1)
      toast.queryPart<HTMLButtonElement>("trigger")!.click()
    await flush()
    const ids = created.details.map(({ id }) => id)
    expect(ids).toHaveLength(10)
    expect(built.size).toBe(4)
    expect(statuses.details).toEqual(ids.slice(-4).map((id) => ({ id, status: "visible" })))

    // The older ones follow as room appears, and every toast is reported gone.
    for (let index = 0; index < 10; index += 1) {
      region.queryPart<HTMLButtonElement>("close")!.click()
      await flush()
    }
    observer.disconnect()
    expect(root.getAttribute("data-count")).toBe("0")
    expect(built.size).toBe(10)
    for (const id of ids)
      expect(statuses.details.filter((detail) => detail.id === id).map((x) => x.status)).toEqual([
        "visible",
        "dismissing",
        "unmounted",
      ])
  })

  it("reports a toast closed right before the region moves", async () => {
    const region = await mount("naos-toast-root")
    const statuses = region.capture<{ id: string; status: string }>("naos-status-change")
    await show({})
    region.queryPart<HTMLButtonElement>("close")!.click()
    region.element.remove()
    document.body.append(region.element)
    await flush()
    expect(statuses.details.map((detail) => detail.status)).toEqual([
      "visible",
      "dismissing",
      "unmounted",
    ])
  })

  it("shows a toast added right before the region moves", async () => {
    const region = await mount("naos-toast-root")
    const statuses = region.capture<{ id: string; status: string }>("naos-status-change")
    const toast = await mount("naos-toast", { props: { duration: 0 } })
    toast.queryPart<HTMLButtonElement>("trigger")!.click()
    region.element.remove()
    await flush()
    document.body.append(region.element)
    await flush()
    expect(region.queryPart("root")!.getAttribute("data-count")).toBe("1")
    expect(statuses.details.map((detail) => detail.status)).toEqual(["visible"])
    region.queryPart<HTMLButtonElement>("close")!.click()
    await flush()
    expect(region.queryPart("toast")).toBeNull()
  })
})
