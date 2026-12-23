// @vitest-environment happy-dom
import { flush, mount } from "@naos-ui/testing"
import { afterEach, describe, expect, it } from "vitest"

import "../dist/context-menu.mjs"
import "../dist/dialog.mjs"
import "../dist/hover-card.mjs"
import "../dist/menu.mjs"
import "../dist/popover.mjs"
import "../dist/tooltip.mjs"
import { getNaosOverlayStateAttributes, type NaosOverlayKind } from "./internal/behavior/overlay.js"

afterEach(() => {
  document.body.replaceChildren()
})

describe("overlays render the shared state attributes directly (#581)", () => {
  type Overlay = HTMLElement & { open: boolean }
  const kinds: NaosOverlayKind[] = [
    "context-menu",
    "dialog",
    "hover-card",
    "menu",
    "popover",
    "tooltip",
  ]

  it.each(kinds)("%s", async (kind) => {
    const modalKind = kind === "dialog" || kind === "popover"
    for (const modal of modalKind ? [true, false] : [false]) {
      const host = document.createElement(`naos-${kind}`) as Overlay
      if (modalKind) host.setAttribute("modal", String(modal))
      await mount(host)
      // The popover content may be portaled to the document.
      const parts = [host.shadowRoot!, document].flatMap((root) =>
        Array.from(root.querySelectorAll<HTMLElement>("[data-naos-overlay]")),
      )
      expect(parts).toHaveLength(kind === "dialog" ? 4 : 3)

      const expectState = (open: boolean) => {
        const expected = getNaosOverlayStateAttributes({ kind, modal, open })
        for (const part of parts) {
          for (const name of ["data-naos-overlay", "data-modal", "data-state", "data-layer"]) {
            expect(part.getAttribute(name), `${part.getAttribute("part")} ${name}`).toBe(
              expected[name] ?? null,
            )
          }
        }
      }
      expectState(false)
      for (const open of [true, false]) {
        host.open = open
        await flush()
        // While the presence phase is still "entering" or "closing" …
        expectState(open)
        await new Promise((resolve) => setTimeout(resolve, 50))
        await flush()
        // … and once it has settled.
        expectState(open)
      }
      host.remove()
    }
  })
})
