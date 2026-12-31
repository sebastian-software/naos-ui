import { describe, expect, it } from "vitest"

import {
  nextDisclosureOpen,
  shouldCloseDisclosureForKey,
  shouldIgnoreOutsidePointer,
} from "./disclosure.js"
import {
  createNaosOverlayLayerStack,
  getNaosOverlayGeometryStyle,
  getNaosOverlayStateAttributes,
  isNaosOverlayOutsideEventPath,
  shouldCloseNaosOverlayForKey,
} from "./overlay.js"
import { getNaosPresenceMotionAttributes } from "./presence.js"
import {
  clearPointPosition,
  hideTopLayerPopover,
  positionAtPoint,
  showTopLayerPopover,
  supportsCssAnchorPositioning,
} from "./top-layer.js"

describe("primitive behavior kernels", () => {
  it("maps disclosure transitions", () => {
    expect(nextDisclosureOpen(false)).toBe(true)
    expect(shouldCloseDisclosureForKey("Escape")).toBe(true)
    expect(shouldCloseDisclosureForKey("Enter")).toBe(false)
  })

  it("detects presses inside a root through retargeted shadow paths", () => {
    const root = {} as EventTarget
    const outerHost = {} as EventTarget
    const pressFrom = (path: EventTarget[]) =>
      ({ composedPath: () => path, target: outerHost }) as unknown as Event

    // A document listener sees the target retargeted to the outer host.
    expect(shouldIgnoreOutsidePointer(root, pressFrom([{} as EventTarget, root, outerHost]))).toBe(
      true,
    )
    expect(shouldIgnoreOutsidePointer(root, pressFrom([{} as EventTarget, outerHost]))).toBe(false)
  })

  it("maps overlay state attributes for public styling hooks", () => {
    expect(
      getNaosOverlayStateAttributes({
        align: "start",
        anchorHidden: true,
        kind: "popover",
        layer: 3,
        modal: true,
        open: true,
        side: "bottom",
      }),
    ).toEqual({
      "data-align": "start",
      "data-anchor-hidden": "",
      "data-naos-overlay": "popover",
      "data-layer": "3",
      "data-modal": "",
      "data-side": "bottom",
      "data-state": "open",
    })
  })

  it("maps overlay geometry to Naos CSS variables", () => {
    expect(
      getNaosOverlayGeometryStyle({
        anchorHeight: 32,
        anchorWidth: "var(--trigger-width)",
        availableHeight: 240,
        transformOrigin: "top left",
      }),
    ).toEqual({
      "--naos-anchor-height": "32px",
      "--naos-anchor-width": "var(--trigger-width)",
      "--naos-available-height": "240px",
      "--naos-transform-origin": "top left",
    })
  })

  it("tracks the active overlay layer", () => {
    const closed: string[] = []
    const stack = createNaosOverlayLayerStack()
    const unregisterFirst = stack.register({
      close: (reason) => closed.push(`first:${reason}`),
      id: "first",
    })
    const unregisterSecond = stack.register({
      close: (reason) => closed.push(`second:${reason}`),
      id: "second",
      modal: true,
    })

    expect(stack.size()).toBe(2)
    expect(stack.isTopLayer("second")).toBe(true)
    expect(stack.closeTop("escape")).toBe(true)
    expect(closed).toEqual(["second:escape"])

    unregisterSecond()
    expect(stack.topLayer()?.id).toBe("first")
    unregisterFirst()
    expect(stack.closeTop("escape")).toBe(false)
  })

  it("detects overlay escape and outside interaction", () => {
    const content = new EventTarget()
    const trigger = new EventTarget()
    const outside = new EventTarget()

    expect(shouldCloseNaosOverlayForKey({ key: "Escape" })).toBe(true)
    expect(shouldCloseNaosOverlayForKey({ defaultPrevented: true, key: "Escape" })).toBe(false)
    expect(shouldCloseNaosOverlayForKey({ key: "Enter" })).toBe(false)
    expect(isNaosOverlayOutsideEventPath([outside], [content, trigger])).toBe(true)
    expect(isNaosOverlayOutsideEventPath([content, outside], [content, trigger])).toBe(false)
  })

  it("maps presence motion to a stable spring token class", () => {
    const motion = getNaosPresenceMotionAttributes()

    expect(motion).toEqual({
      class: "naos-motion-presence-spring-snappy",
    })
    expect(getNaosPresenceMotionAttributes()).toBe(motion)
  })

  it("guards top-layer popover calls on feature support, connection, and open state", () => {
    let open = false
    let showCalls = 0
    let hideCalls = 0
    const fakeElement = {
      isConnected: false,
      matches: (selector: string) => selector === ":popover-open" && open,
      setAttribute: () => undefined,
      removeAttribute: () => undefined,
      showPopover: () => {
        showCalls += 1
        open = true
      },
      hidePopover: () => {
        hideCalls += 1
        open = false
      },
    } as unknown as HTMLElement
    const triggerAttrs = new Set<string>()
    const trigger = {
      setAttribute: (name: string) => triggerAttrs.add(name),
    } as unknown as HTMLElement

    // Disconnected elements never throw or enter the top layer.
    expect(showTopLayerPopover(fakeElement, trigger)).toBe(false)
    expect(showCalls).toBe(0)
    expect(triggerAttrs.size).toBe(0)

    // Connected elements promote once and ignore duplicate show calls.
    Object.defineProperty(fakeElement, "isConnected", { value: true, configurable: true })
    expect(showTopLayerPopover(fakeElement, trigger)).toBe(true)
    expect(showTopLayerPopover(fakeElement, trigger)).toBe(true)
    expect(showCalls).toBe(1)
    // The trigger becomes the anchor with the first open, not before.
    expect(triggerAttrs).toEqual(new Set(["data-anchor"]))

    // Hiding only runs while open and ignores duplicate hide calls.
    hideTopLayerPopover(fakeElement)
    hideTopLayerPopover(fakeElement)
    expect(hideCalls).toBe(1)

    // Canceled beforetoggle leaves :popover-open false and reports false.
    const canceled = {
      isConnected: true,
      matches: () => false,
      showPopover: () => undefined,
      removeAttribute: () => undefined,
      setAttribute: () => undefined,
    } as unknown as HTMLElement
    triggerAttrs.clear()
    expect(showTopLayerPopover(canceled, trigger)).toBe(false)
    expect(triggerAttrs.size).toBe(0)

    // Runtimes without Popover API (such as happy-dom) degrade cleanly and mark fallback.
    const attrs = new Map<string, string>()
    const unsupported = {
      isConnected: true,
      setAttribute: (name: string, value: string) => attrs.set(name, value),
      removeAttribute: (name: string) => attrs.delete(name),
    } as unknown as HTMLElement
    expect(showTopLayerPopover(unsupported, trigger)).toBe(true)
    expect(attrs.has("data-popover-fallback")).toBe(true)
    expect(() => hideTopLayerPopover(unsupported)).not.toThrow()
    expect(showTopLayerPopover(null, trigger)).toBe(false)
    expect(() => hideTopLayerPopover(undefined)).not.toThrow()
  })

  it("feature-detects CSS Anchor Positioning safely across runtimes", () => {
    const originalCss = globalThis.CSS
    try {
      Object.defineProperty(globalThis, "CSS", { value: undefined, configurable: true })
      expect(supportsCssAnchorPositioning()).toBe(false)

      Object.defineProperty(globalThis, "CSS", {
        value: { supports: (query: string) => query === "position-anchor: --naos" },
        configurable: true,
      })
      expect(supportsCssAnchorPositioning()).toBe(false)

      Object.defineProperty(globalThis, "CSS", {
        value: {
          supports: (query: string) =>
            query === "position-anchor: --naos" || query === "position-area: top",
        },
        configurable: true,
      })
      expect(supportsCssAnchorPositioning()).toBe(true)
    } finally {
      Object.defineProperty(globalThis, "CSS", { value: originalCss, configurable: true })
    }
  })

  it("clamps one-shot point positioning inside the viewport and clears it cleanly", () => {
    const attributes = new Map<string, string>()
    const styles = new Map<string, string>()
    const fakeElement = {
      setAttribute: (name: string, value: string) => attributes.set(name, value),
      removeAttribute: (name: string) => attributes.delete(name),
      getBoundingClientRect: () => ({ width: 200, height: 150 }),
      ownerDocument: {
        documentElement: { clientWidth: 800, clientHeight: 600 },
      },
      style: {
        get left() {
          return styles.get("left") ?? ""
        },
        set left(value: string) {
          styles.set("left", value)
        },
        get top() {
          return styles.get("top") ?? ""
        },
        set top(value: string) {
          styles.set("top", value)
        },
        removeProperty: (name: string) => {
          styles.delete(name)
          return ""
        },
      },
    } as unknown as HTMLElement

    positionAtPoint(fakeElement, { x: 250, y: 120 })
    expect(attributes.has("data-point-positioned")).toBe(true)
    expect(styles.get("left")).toBe("250px")
    expect(styles.get("top")).toBe("120px")

    // Near bottom-right corner clamps within the 8px viewport margin.
    positionAtPoint(fakeElement, { x: 780, y: 580 })
    expect(styles.get("left")).toBe("592px")
    expect(styles.get("top")).toBe("442px")

    clearPointPosition(fakeElement)
    expect(attributes.has("data-point-positioned")).toBe(false)
    expect(styles.has("left")).toBe(false)
    expect(styles.has("top")).toBe(false)
  })
})
