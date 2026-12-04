import { describe, expect, it, vi } from "vitest"

import {
  K,
  type Kernel,
  type KernelSpec,
  attrChanged,
  connect,
  createKernel,
  defineProps,
  flushSync,
  setChildAttr,
  setChildProp,
  setProp,
} from "./internal.js"

/** Minimal element that runs observed-attribute reactions synchronously, like a Custom Element. */
class FakeElement extends EventTarget {
  id = ""
  localName = "x-child"
  shadowRoot: ShadowRoot | null = null
  attributes = new Map<string, string>()
  writes: string[] = []
  observed?: (name: string, oldValue: string | null, newValue: string | null) => void

  getRootNode(): Node {
    return { querySelectorAll: () => [this] } as unknown as Node
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null
  }

  setAttribute(name: string, value: string): void {
    const oldValue = this.getAttribute(name)
    this.attributes.set(name, value)
    this.writes.push(`${name}=${value}`)
    this.observed?.(name, oldValue, value)
  }

  removeAttribute(name: string): void {
    const oldValue = this.getAttribute(name)
    if (oldValue === null) return
    this.attributes.delete(name)
    this.writes.push(`-${name}`)
    this.observed?.(name, oldValue, null)
  }
}

const childSpec = {
  shadow: false,
  defaults: { label: "", count: 0, active: false },
  props: {
    label: {
      attribute: "label",
      coerce: (value: unknown) => (value == null ? "" : String(value)),
      reflect: true,
    },
    count: {
      attribute: "count",
      coerce: (value: unknown) => (Number.isFinite(Number(value)) ? Number(value) : 0),
      reflect: true,
    },
    active: { attribute: "active", coerce: (value: unknown) => Boolean(value), reflect: true },
  },
  attrs: {
    label: { prop: "label", parse: (value: string | null) => value ?? "" },
    count: {
      prop: "count",
      parse: (value: string | null) => (Number.isFinite(Number(value)) ? Number(value) : 0),
    },
    active: { prop: "active", parse: (value: string | null) => value !== null },
  },
} satisfies KernelSpec

class ChildElement extends FakeElement {}
defineProps(ChildElement as unknown as CustomElementConstructor, childSpec)

type Child = {
  element: FakeElement & Record<string, unknown>
  kernel: Kernel
  passes: Array<ReadonlySet<string> | null>
}

function child(spec: Partial<KernelSpec> = {}): Child {
  const element = new ChildElement() as FakeElement & Record<string, unknown>
  const passes: Array<ReadonlySet<string> | null> = []
  const kernel = createKernel(element as unknown as HTMLElement, {
    ...childSpec,
    update: (_kernel, dirty) => passes.push(dirty === null ? null : new Set(dirty)),
    ...spec,
  })
  ;(element as unknown as { [K]: Kernel })[K] = kernel
  element.observed = (name, oldValue, newValue) => attrChanged(kernel, name, oldValue, newValue)
  return { element, kernel, passes }
}

function mounted(spec: Partial<KernelSpec> = {}): Child {
  const result = child(spec)
  connect(result.kernel)
  result.passes.length = 0
  return result
}

/** A parent kernel whose generated update pass runs `write`. */
function parent(write: () => void): Kernel {
  const kernel = createKernel(new FakeElement() as unknown as HTMLElement, {
    shadow: false,
    update: () => write(),
  })
  kernel.mounted = true
  return kernel
}

describe("child component props", () => {
  it("flushes a child once at the end of the parent update pass", () => {
    const card = mounted()
    const order: string[] = []
    const host = parent(() => {
      setChildAttr(card.element as unknown as Element, "label", "Card")
      setChildAttr(card.element as unknown as Element, "count", 2)
      setChildAttr(card.element as unknown as Element, "active", true)
      order.push(`writes:${card.passes.length}`)
    })

    flushSync(host)

    expect(order).toEqual(["writes:0"])
    expect(card.passes).toEqual([new Set(["label", "count", "active"])])
    expect(card.kernel.props).toMatchObject({ label: "Card", count: 2, active: true })
    expect(card.element.getAttribute("active")).toBe("true")
  })

  it("runs the child pass before the parent's effects", () => {
    const card = mounted()
    const order: string[] = []
    const host = createKernel(new FakeElement() as unknown as HTMLElement, {
      shadow: false,
      update: () => setChildAttr(card.element as unknown as Element, "label", "x"),
      effects: () => order.push(`effects after ${card.passes.length} child pass`),
    })
    host.mounted = true
    host.effectsConnected = true

    flushSync(host)

    expect(order).toEqual(["effects after 1 child pass"])
  })

  it("skips unchanged child attributes without a write or a flush", () => {
    const card = mounted()
    const host = parent(() => {
      setChildAttr(card.element as unknown as Element, "label", "Card")
      setChildAttr(card.element as unknown as Element, "active", false)
    })
    flushSync(host)
    card.element.writes.length = 0
    card.passes.length = 0

    flushSync(host)

    expect(card.element.writes).toEqual([])
    expect(card.passes).toEqual([])
  })

  it("keeps setAttr semantics for removals, booleans and aria values", () => {
    const card = mounted()
    const element = card.element as unknown as Element
    const host = parent(() => {
      setChildAttr(element, "label", null)
      setChildAttr(element, "active", false)
      setChildAttr(element, "aria-pressed", false, false)
    })
    card.element.setAttribute("label", "before")
    card.element.setAttribute("active", "")

    flushSync(host)

    expect(card.element.getAttribute("label")).toBeNull()
    expect(card.element.getAttribute("active")).toBeNull()
    expect(card.element.getAttribute("aria-pressed")).toBe("false")
    expect(card.kernel.props).toMatchObject({ label: "", active: false })
  })

  it("writes plain attributes to elements without a Naos kernel", () => {
    const plain = new FakeElement()
    const seen: string[] = []
    plain.observed = (name, oldValue, newValue) => seen.push(`${name}:${oldValue}->${newValue}`)
    plain.setAttribute("label", "same")
    seen.length = 0
    const host = parent(() => setChildAttr(plain as unknown as Element, "label", "same"))

    flushSync(host)

    // A third-party element still observes the unchanged write.
    expect(seen).toEqual(["label:same->same"])
  })

  it("flushes synchronously when written outside an update pass", () => {
    const card = mounted()

    setChildAttr(card.element as unknown as Element, "count", 4)

    expect(card.passes).toEqual([new Set(["count"])])
  })

  it("keeps direct attribute and property writes synchronous during a parent pass", () => {
    const card = mounted()
    const observed: number[] = []
    const host = parent(() => {
      card.element.setAttribute("count", "7")
      observed.push(card.passes.length)
      card.element.label = "direct"
      observed.push(card.passes.length)
    })

    flushSync(host)

    expect(observed).toEqual([1, 2])
  })

  it("does not queue unmounted children; their first connect renders everything", () => {
    const card = child()
    const host = parent(() => setChildAttr(card.element as unknown as Element, "label", "new"))

    flushSync(host)
    expect(card.passes).toEqual([])
    expect(card.kernel.propFlushQueued).toBe(false)

    connect(card.kernel)
    expect(card.passes).toEqual([null])
    expect(card.kernel.props.label).toBe("new")
  })

  it("does not flush a queued child again after something else flushed it", () => {
    const card = mounted()
    const host = parent(() => {
      setChildAttr(card.element as unknown as Element, "label", "moved")
      // A keyed move reconnects the child, which flushes it in full.
      connect(card.kernel)
    })

    flushSync(host)

    expect(card.passes).toEqual([null])
  })

  it("lets nested passes drain their own children", () => {
    const leaf = mounted()
    const middle = mounted({
      update: () => setChildAttr(leaf.element as unknown as Element, "count", 3),
    })
    const host = parent(() => setChildAttr(middle.element as unknown as Element, "label", "m"))

    flushSync(host)

    expect(leaf.passes).toEqual([new Set(["count"])])
    expect(leaf.kernel.propFlushQueued).toBe(false)
    expect(middle.kernel.propFlushQueued).toBe(false)
  })

  it("flushes written children even when the parent pass throws", () => {
    const card = mounted()
    vi.stubGlobal("reportError", vi.fn())
    const host = parent(() => {
      setChildAttr(card.element as unknown as Element, "label", "partial")
      throw new Error("parent failure")
    })

    flushSync(host)

    expect(card.passes).toEqual([new Set(["label"])])
    vi.unstubAllGlobals()
  })

  it("batches a child attribute and property write of the same prop into one flush", () => {
    const card = mounted()
    const host = parent(() => {
      setChildAttr(card.element as unknown as Element, "count", 5)
      setChildProp(card.element as unknown as Element, "count", "5")
    })

    flushSync(host)

    expect(card.passes).toEqual([new Set(["count"])])
    expect(card.kernel.props.count).toBe(5)
  })

  it("assigns plain properties on elements without a Naos kernel", () => {
    const plain = new FakeElement() as FakeElement & { value?: string }
    const host = parent(() => setChildProp(plain as unknown as Element, "value", "next"))

    flushSync(host)

    expect(plain.value).toBe("next")
  })
})

describe("prop writes", () => {
  it("reflects a property write and flushes once", () => {
    const card = mounted()

    card.element.count = 4

    expect(card.passes).toEqual([new Set(["count"])])
    expect(card.element.getAttribute("count")).toBe("4")
    expect(card.element.writes).toEqual(["count=4"])
  })

  it("reflects booleans as attribute presence", () => {
    const card = mounted()

    card.element.active = true
    card.element.setAttribute("active", "true")
    card.element.writes.length = 0
    card.element.active = "yes"
    card.element.active = false

    expect(card.element.writes).toEqual(["active=", "-active"])
    expect(card.passes).toEqual([new Set(["active"]), new Set(["active"])])
  })

  it("does not flush when a property is set to its current value", () => {
    const card = mounted()
    card.element.label = "same"
    card.passes.length = 0

    card.element.label = "same"

    expect(card.passes).toEqual([])
  })

  it("still reflects an unchanged default value", () => {
    const card = mounted()

    card.element.label = ""

    expect(card.passes).toEqual([])
    expect(card.element.getAttribute("label")).toBe("")
  })

  it("does not flush when an attribute parses to the current value", () => {
    const card = mounted()
    card.element.setAttribute("count", "5")
    card.passes.length = 0

    card.element.setAttribute("count", "5.0")
    attrChanged(card.kernel, "count", "5.0", "5.00")

    expect(card.passes).toEqual([])
    expect(card.kernel.props.count).toBe(5)
  })

  it("applies the coerced value when reflection writes the attribute", () => {
    const card = mounted()
    const spy = vi.fn()
    card.element.observed = (name, oldValue, newValue) => {
      spy(name)
      attrChanged(card.kernel, name, oldValue, newValue)
    }

    setProp(card.kernel, "count", childSpec.props.count, "12")

    expect(spy).toHaveBeenCalledWith("count")
    expect(card.kernel.props.count).toBe(12)
    expect(card.passes).toHaveLength(1)
  })
})
