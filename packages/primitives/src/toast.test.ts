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
})
