// @vitest-environment happy-dom
import { flush, mount } from "@naos-ui/testing"
import { afterEach, describe, expect, it, vi } from "vitest"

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

  it("does not build every toast when many arrive at once", async () => {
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

    for (let index = 0; index < 20; index += 1)
      toast.queryPart<HTMLButtonElement>("trigger")!.click()
    await flush()
    observer.disconnect()
    const ids = created.details.map(({ id }) => id)
    const shown = [...root.querySelectorAll("ui-toast")].map((item) => item.getAttribute("toast"))
    expect(shown).toEqual(ids.slice(-4).reverse())
    // The first four, and the four that stay.
    expect(built.size).toBe(8)
    const last = new Map(statuses.details.map(({ id, status }) => [id, status]))
    expect(ids.map((id) => last.get(id))).toEqual([
      ...Array<string>(16).fill("queued"),
      ...Array<string>(4).fill("visible"),
    ])

    while (region.queryPart("close")) {
      region.queryPart<HTMLButtonElement>("close")!.click()
      await flush()
    }
    const gone = statuses.details.filter(({ status }) => status === "unmounted")
    expect(gone.map(({ id }) => id).sort()).toEqual([...ids].sort())
  })

  it("shows the newest toasts in a region that moved while they arrived", async () => {
    const region = await mount("naos-toast-root")
    const toast = await mount("naos-toast", { props: { duration: 0 } })
    const created = toast.capture<{ id: string }>("naos-create")
    for (let index = 0; index < 6; index += 1)
      toast.queryPart<HTMLButtonElement>("trigger")!.click()
    region.element.remove()
    await flush()
    document.body.append(region.element)
    await flush()
    const ids = created.details.map(({ id }) => id)
    const shown = [...region.queryPart("root")!.querySelectorAll("ui-toast")]
    expect(shown.map((item) => item.getAttribute("toast"))).toEqual(ids.slice(-4).reverse())
    expect(region.queryPart("root")!.getAttribute("data-count")).toBe("4")
    while (region.queryPart("close")) {
      region.queryPart<HTMLButtonElement>("close")!.click()
      await flush()
    }
  })

  it("lets toasts added in one go time out in order", async () => {
    const region = await mount("naos-toast-root")
    const statuses = region.capture<{ id: string; status: string }>("naos-status-change")
    const toast = await mount("naos-toast", { props: { duration: 30 } })
    const created = toast.capture<{ id: string }>("naos-create")
    for (let index = 0; index < 8; index += 1)
      toast.queryPart<HTMLButtonElement>("trigger")!.click()
    await vi.waitFor(() => expect(region.queryPart("close")).toBeNull())
    const ids = created.details.map(({ id }) => id)
    const gone = statuses.details.filter(({ status }) => status === "unmounted")
    expect(gone.slice(0, 4).map(({ id }) => id)).toEqual(ids.slice(4))
  })

  it("keeps that order when a status handler adds more toasts", async () => {
    const region = await mount("naos-toast-root")
    const statuses = region.capture<{ id: string; status: string }>("naos-status-change")
    const toast = await mount("naos-toast", { props: { duration: 30 } })
    // Browsers ignore a click on a button whose click is still running.
    const other = await mount("naos-toast", { props: { duration: 30 } })
    const add = (from: typeof toast, count: number) => {
      for (let index = 0; index < count; index += 1)
        from.queryPart<HTMLButtonElement>("trigger")!.click()
    }
    let shown = 0
    region.element.addEventListener("naos-status-change", (event) => {
      const { status } = (event as CustomEvent<{ status: string }>).detail
      if (status === "visible" && ++shown === 5) add(other, 4)
    })
    add(toast, 5)
    const ids = [...new Set(statuses.details.map(({ id }) => id))]
    expect(ids).toHaveLength(9)
    await vi.waitFor(() => expect(region.queryPart("close")).toBeNull())
    const gone = statuses.details.filter(({ status }) => status === "unmounted")
    expect(gone.slice(0, 4).map(({ id }) => id)).toEqual(ids.slice(5))
  })

  it("keeps the time of a toast that newer ones push out", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    try {
      const region = await mount("naos-toast-root")
      const toast = await mount("naos-toast", { props: { duration: 5000 } })
      const created = toast.capture<{ id: string }>("naos-create")
      for (let index = 0; index < 5; index += 1)
        toast.queryPart<HTMLButtonElement>("trigger")!.click()
      // The same task goes on for longer than a toast stays.
      vi.setSystemTime(Date.now() + 10_000)
      await flush()
      region.queryPart<HTMLButtonElement>("close")!.click()
      await flush()
      await new Promise((resolve) => setTimeout(resolve, 20))
      const shown = [...region.queryPart("root")!.querySelectorAll("ui-toast")]
      expect(shown.at(-1)?.getAttribute("toast")).toBe(created.details[0]!.id)
      while (region.queryPart("close")) {
        region.queryPart<HTMLButtonElement>("close")!.click()
        await flush()
      }
    } finally {
      vi.useRealTimers()
    }
  })
})
