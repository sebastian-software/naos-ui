import { afterEach, describe, expect, it, vi } from "vitest"

import {
  K,
  KERNEL_EFFECTS_CONNECTED,
  KERNEL_MOUNTED,
  KERNEL_PROP_FLUSH_QUEUED,
  type Kernel,
  type KernelSpec,
  attrChanged,
  booleanProp,
  connect,
  createKernel,
  defineProps,
  disconnect,
  flushSync,
  markDirty,
  numberProp,
  propsSpec,
  scheduleFlush,
  childText,
  setChildAttr,
  setChildProp,
  setProp,
  stringProp,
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
    const oldValue = this.attributes.get(name) ?? null
    this.attributes.set(name, value)
    this.writes.push(`${name}=${value}`)
    this.observed?.(name, oldValue, value)
  }

  removeAttribute(name: string): void {
    const oldValue = this.attributes.get(name) ?? null
    if (oldValue === null) return
    this.attributes.delete(name)
    this.writes.push(`-${name}`)
    this.observed?.(name, oldValue, null)
  }
}

const childSpec = {
  shadow: false,
  defaults: { label: "", count: 0, active: false, items: undefined },
  props: {
    items: { coerce: (value: unknown) => value, reflect: false },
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

/** A boolean prop that defaults to `true`, parsed like the generated attribute table. */
const trueDefaultSpec = {
  defaults: { enabled: true },
  props: {
    enabled: { attribute: "enabled", coerce: (value: unknown) => Boolean(value), reflect: true },
  },
  attrs: {
    enabled: {
      prop: "enabled",
      parse: (value: string | null) => value !== null && value !== "false",
    },
  },
} satisfies Partial<KernelSpec>

/** A `value` prop: generated parents write it with `setChildAttr()` and `setChildProp()`. */
const valueSpec = {
  defaults: { value: "" },
  props: { value: { ...childSpec.props.label, attribute: "value" } },
  attrs: { value: { prop: "value", parse: childSpec.attrs.label.parse } },
} satisfies Partial<KernelSpec>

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
  kernel.flags |= KERNEL_MOUNTED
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
    expect(card.element.getAttribute("active")).toBe("")
  })

  it("runs the child pass before the parent's effects", () => {
    const card = mounted()
    const order: string[] = []
    const host = createKernel(new FakeElement() as unknown as HTMLElement, {
      shadow: false,
      update: () => setChildAttr(card.element as unknown as Element, "label", "x"),
      effects: () => order.push(`effects after ${card.passes.length} child pass`),
    })
    host.flags |= KERNEL_MOUNTED | KERNEL_EFFECTS_CONNECTED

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

  it("passes false to a boolean prop that defaults to true (#287)", () => {
    const toggle = mounted(trueDefaultSpec)
    const element = toggle.element as unknown as Element
    let enabled: boolean | null | undefined = false
    const host = parent(() => setChildAttr(element, "enabled", enabled))

    flushSync(host)

    expect(toggle.kernel.props.enabled).toBe(false)
    expect(toggle.passes).toEqual([new Set(["enabled"])])
    expect(toggle.element.writes).toEqual([])

    enabled = true
    flushSync(host)
    expect(toggle.kernel.props.enabled).toBe(true)

    enabled = false
    flushSync(host)
    expect(toggle.kernel.props.enabled).toBe(false)
    expect(toggle.element.getAttribute("enabled")).toBeNull()
  })

  it.each([undefined, null])(
    "restores the declared default for %s, like a missing attribute",
    (value) => {
      const toggle = mounted(trueDefaultSpec)
      const element = toggle.element as unknown as Element
      let enabled: boolean | null | undefined = value
      const host = parent(() => setChildAttr(element, "enabled", enabled))

      // First render: the default stays, without a pass.
      flushSync(host)
      expect(toggle.kernel.props.enabled).toBe(true)
      expect(toggle.passes).toEqual([])

      // After `true`, the attribute is removed and the default comes back
      // without passing through `false`.
      enabled = true
      flushSync(host)
      toggle.passes.length = 0
      enabled = value
      flushSync(host)
      expect(toggle.element.getAttribute("enabled")).toBeNull()
      expect(toggle.kernel.props.enabled).toBe(true)
      expect(toggle.passes).toEqual([])

      // After `false`, the default comes back in one pass.
      enabled = false
      flushSync(host)
      toggle.passes.length = 0
      enabled = value
      flushSync(host)
      expect(toggle.kernel.props.enabled).toBe(true)
      expect(toggle.passes).toEqual([new Set(["enabled"])])
    },
  )

  it("passes false to an unmounted child before its first render (#287)", () => {
    const toggle = child(trueDefaultSpec)
    const host = parent(() => setChildAttr(toggle.element as unknown as Element, "enabled", false))

    flushSync(host)
    connect(toggle.kernel)

    expect(toggle.passes).toEqual([null])
    expect(toggle.kernel.props.enabled).toBe(false)
  })

  it("passes false to a child that upgrades after the parent wrote it (#287)", () => {
    const element = new ChildElement() as FakeElement & Record<string, unknown>
    const kept = new ChildElement() as FakeElement & Record<string, unknown>
    const restored = new ChildElement() as FakeElement & Record<string, unknown>
    const host = parent(() => {
      setChildAttr(element as unknown as Element, "enabled", false)
      setChildAttr(kept as unknown as Element, "enabled", false)
      setChildAttr(kept as unknown as Element, "enabled", true)
      setChildAttr(restored as unknown as Element, "enabled", false)
      setChildAttr(restored as unknown as Element, "enabled", undefined)
    })
    flushSync(host)

    const upgrade = (target: FakeElement) =>
      createKernel(target as unknown as HTMLElement, { ...childSpec, ...trueDefaultSpec })

    expect(upgrade(element).props.enabled).toBe(false)
    // A later write that set the attribute wins through its upgrade reaction.
    expect(kept.getAttribute("enabled")).toBe("true")
    expect(upgrade(kept).props.enabled).toBe(true)
    // A later `undefined` drops the pending `false`: the default stays.
    expect(upgrade(restored).props.enabled).toBe(true)
    // The removal applies once, to the first kernel.
    expect(upgrade(element).props.enabled).toBe(true)
  })

  it("leaves other props at their default when an absent attribute is removed again", () => {
    const card = mounted()
    const host = parent(() => {
      setChildAttr(card.element as unknown as Element, "label", null)
      setChildAttr(card.element as unknown as Element, "count", undefined)
    })

    flushSync(host)

    expect(card.passes).toEqual([])
    expect(card.kernel.props).toMatchObject({ label: "", count: 0 })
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
    expect((card.kernel.flags & KERNEL_PROP_FLUSH_QUEUED) !== 0).toBe(false)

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
    expect((leaf.kernel.flags & KERNEL_PROP_FLUSH_QUEUED) !== 0).toBe(false)
    expect((middle.kernel.flags & KERNEL_PROP_FLUSH_QUEUED) !== 0).toBe(false)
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

  it("leaves a prop with an attribute to the attribute write (#238)", () => {
    const card = mounted()
    const prototype = Object.getPrototypeOf(card.element) as object
    const accessor = Object.getOwnPropertyDescriptor(prototype, "count")!
    const assigned: unknown[] = []
    Object.defineProperty(prototype, "count", {
      ...accessor,
      set(value: unknown) {
        assigned.push(value)
        accessor.set!.call(this, value)
      },
    })
    try {
      // Outside an update pass, each write would flush on its own.
      setChildAttr(card.element as unknown as Element, "count", 7)
      setChildProp(card.element as unknown as Element, "count", "7", "")
    } finally {
      Object.defineProperty(prototype, "count", accessor)
    }

    expect(assigned).toEqual([])
    expect(card.kernel.props.count).toBe(7)
    expect(card.passes).toEqual([new Set(["count"])])
  })

  it("still assigns a prop through an accessor the element installed itself", () => {
    // Primitives such as select install a live `value` the prop only seeds.
    const card = mounted(valueSpec)
    const assigned: unknown[] = []
    Object.defineProperty(card.element, "value", {
      configurable: true,
      get: () => card.kernel.props.value,
      set: (value: unknown) => {
        assigned.push(value)
      },
    })

    setChildAttr(card.element as unknown as Element, "value", 7)
    setChildProp(card.element as unknown as Element, "value", "7", "")
    setChildProp(card.element as unknown as Element, "value", null, "")

    expect(assigned).toEqual(["7"])
  })

  it("drops an older pre-upgrade property when a parent writes before the first connect", () => {
    const card = child()
    Object.defineProperty(card.element, "count", {
      configurable: true,
      enumerable: true,
      value: 3,
      writable: true,
    })

    setChildAttr(card.element as unknown as Element, "count", 7)
    setChildProp(card.element as unknown as Element, "count", "7", "")
    connect(card.kernel)

    expect(card.kernel.props.count).toBe(7)
  })

  it("leaves null and undefined of a Naos prop to the attribute write (#287)", () => {
    const card = mounted({ defaults: { ...childSpec.defaults, label: "fallback" } })
    card.element.label = "set"
    const element = card.element as unknown as Element
    let label: string | null | undefined = "x"
    const host = parent(() => {
      setChildAttr(element, "label", label)
      setChildProp(element, "label", label, "")
    })
    flushSync(host)
    expect(card.kernel.props.label).toBe("x")

    for (const value of [undefined, null]) {
      label = "x"
      flushSync(host)
      label = value
      flushSync(host)
      expect(card.kernel.props.label).toBe("fallback")
    }
  })

  it("assigns the empty value for null to a property without an attribute prop", () => {
    // A form model's live `value` is a property, not an attribute prop.
    const card = mounted()
    const live = card.element as FakeElement & { value?: unknown }
    const host = parent(() => setChildProp(card.element as unknown as Element, "value", null, ""))

    flushSync(host)

    expect(live.value).toBe("")
  })

  describe("null for a custom element without a kernel", () => {
    class Defined extends FakeElement {}
    const registry = new Map<string, CustomElementConstructor>()
    const write = (element: FakeElement, value: unknown) =>
      flushSync(parent(() => setChildProp(element as unknown as Element, "value", value, "")))

    afterEach(() => {
      registry.clear()
      vi.unstubAllGlobals()
    })

    it("leaves an element that has not upgraded at its defaults", () => {
      vi.stubGlobal("customElements", { get: (name: string) => registry.get(name) })
      const pending = new FakeElement() as FakeElement & { value?: unknown }

      // An earlier write is dropped, so the upgrade does not adopt it.
      write(pending, "x")
      expect(pending.value).toBe("x")
      write(pending, undefined)
      expect(Object.hasOwn(pending, "value")).toBe(false)

      // Registered, but this element has not upgraded yet (disconnected).
      registry.set("x-child", Defined as unknown as CustomElementConstructor)
      write(pending, "y")
      write(pending, null)
      expect(Object.hasOwn(pending, "value")).toBe(false)
    })

    it("assigns the empty value to an upgraded third-party element", () => {
      vi.stubGlobal("customElements", { get: (name: string) => registry.get(name) })
      registry.set("x-child", Defined as unknown as CustomElementConstructor)
      const upgraded = new Defined() as Defined & { value?: unknown }

      write(upgraded, null)

      expect(upgraded.value).toBe("")
    })

    it("keeps own fields of an upgraded third-party element on child writes", () => {
      vi.stubGlobal("customElements", { get: (name: string) => registry.get(name) })
      registry.set("x-child", Defined as unknown as CustomElementConstructor)
      const upgraded = new Defined() as Defined & { label?: string }
      upgraded.label = "field"
      const writeAttr = (value: unknown) =>
        flushSync(parent(() => setChildAttr(upgraded as unknown as Element, "label", value)))

      writeAttr(null)
      writeAttr("text")
      writeAttr(["rich"])

      expect(upgraded.label).toBe("field")
      expect(upgraded.getAttribute("label")).toBe("rich")
    })

    it("drops an earlier rich value of a pending element on a later write", () => {
      vi.stubGlobal("customElements", { get: (name: string) => registry.get(name) })
      const pending = new FakeElement() as FakeElement & { items?: unknown }
      const writeAttr = (value: unknown) =>
        flushSync(parent(() => setChildAttr(pending as unknown as Element, "items", value)))

      writeAttr(["a"])
      expect(pending.items).toEqual(["a"])
      expect(pending.getAttribute("items")).toBeNull()

      writeAttr("text")
      expect(Object.hasOwn(pending, "items")).toBe(false)
      expect(pending.getAttribute("items")).toBe("text")

      writeAttr({ b: 1 })
      writeAttr(null)
      expect(Object.hasOwn(pending, "items")).toBe(false)
    })

    it("uses the element's own registry", () => {
      vi.stubGlobal("customElements", { get: () => undefined })
      const own = new Map([["x-child", Defined as unknown as CustomElementConstructor]])
      const upgraded = new Defined() as Defined & {
        value?: unknown
        customElementRegistry?: unknown
      }
      upgraded.customElementRegistry = { get: (name: string) => own.get(name) }

      write(upgraded, null)

      expect(upgraded.value).toBe("")
    })

    it("drops a pre-upgrade write on an upgraded child that has not connected yet", () => {
      const card = child({ defaults: { ...childSpec.defaults, label: "fallback" } })
      const element = card.element as unknown as Element
      Object.defineProperty(card.element, "label", {
        configurable: true,
        enumerable: true,
        value: "stale",
        writable: true,
      })

      flushSync(parent(() => setChildProp(element, "label", null, "")))
      connect(card.kernel)

      expect(Object.hasOwn(card.element, "label")).toBe(false)
      expect(card.kernel.props.label).toBe("fallback")
    })

    it("assigns the empty value without a custom element registry", () => {
      vi.stubGlobal("customElements", undefined)
      const element = new FakeElement() as FakeElement & { value?: unknown }

      write(element, undefined)

      expect(element.value).toBe("")
    })
  })

  it("removes an attribute without a prop with its own reaction", () => {
    const card = mounted()
    const seen: string[] = []
    card.element.observed = (name, oldValue, newValue) => {
      seen.push(`${name}:${oldValue}->${newValue}`)
      attrChanged(card.kernel, name, oldValue, newValue)
    }
    card.element.setAttribute("checked", "")
    seen.length = 0
    const host = parent(() => setChildAttr(card.element as unknown as Element, "checked", false))

    flushSync(host)

    expect(seen).toEqual(["checked:->null"])
    expect(card.element.getAttribute("checked")).toBeNull()
  })

  it("assigns a declared rich prop as a property, batched with attribute props (#230)", () => {
    const card = mounted()
    const items = ["a", "b"]
    const host = parent(() => {
      setChildAttr(card.element as unknown as Element, "items", items)
      setChildAttr(card.element as unknown as Element, "label", "Card")
    })

    flushSync(host)

    expect(card.kernel.props.items).toBe(items)
    expect(card.element.getAttribute("items")).toBeNull()
    expect(card.passes).toEqual([new Set(["items", "label"])])
  })

  it("flushes a rich prop on every assignment, also of the same mutated array", () => {
    const card = mounted()
    const items = ["a"]
    const host = parent(() => setChildAttr(card.element as unknown as Element, "items", items))

    flushSync(host)
    items.push("b")
    markDirty(host, "items")
    flushSync(host)

    expect(card.kernel.props.items).toBe(items)
    expect(card.passes).toEqual([new Set(["items"]), new Set(["items"])])
  })

  it("finds a rich prop by its authored name and restores its default for null", () => {
    class RichChild extends FakeElement {}
    const richSpec = {
      shadow: false,
      defaults: { todoItems: ["default"] },
      props: {
        todoItems: { attribute: "todo-items", coerce: (value: unknown) => value, reflect: false },
      },
      attrs: {},
    } satisfies Partial<KernelSpec>
    defineProps(RichChild as unknown as CustomElementConstructor, richSpec)
    const element = new RichChild()
    const passes: unknown[] = []
    const kernel = createKernel(element as unknown as HTMLElement, {
      ...richSpec,
      update: () => passes.push(kernel.props.todoItems),
    })
    ;(element as unknown as { [K]: Kernel })[K] = kernel
    connect(kernel)
    passes.length = 0
    const items = ["a"]
    let next: unknown = items
    const host = parent(() =>
      setChildAttr(element as unknown as Element, "todo-items", next, true, "todoItems"),
    )

    flushSync(host)
    expect(passes).toEqual([items])
    expect(element.getAttribute("todo-items")).toBeNull()

    next = null
    markDirty(host, "items")
    flushSync(host)
    expect(kernel.props.todoItems).toEqual(["default"])
    expect(kernel.props.todoItems).not.toBe(richSpec.defaults.todoItems)
  })

  it("keeps attribute writes for names the Naos child does not declare as rich props", () => {
    const card = mounted()
    // Like a real element, only observed attributes react.
    const observed = card.element.observed!
    card.element.observed = (name, oldValue, newValue) => {
      if (Object.hasOwn(childSpec.attrs, name)) observed(name, oldValue, newValue)
    }
    const host = parent(() => {
      setChildAttr(card.element as unknown as Element, "title", ["a", "b"])
      setChildAttr(card.element as unknown as Element, "constructor", ["c"])
    })

    flushSync(host)

    expect(card.element.getAttribute("title")).toBe("a,b")
    expect(card.element.getAttribute("constructor")).toBe("c")
  })

  it("keeps own fields of an upgraded element without a Naos kernel", () => {
    const plain = new FakeElement() as FakeElement & { label?: string }
    plain.label = "field"
    const host = parent(() => setChildAttr(plain as unknown as Element, "label", null))

    flushSync(host)

    expect(plain.label).toBe("field")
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

describe("inbound attribute writes (#575)", () => {
  const unreflectedSpec = {
    defaults: { label: "fallback" },
    props: { label: { ...childSpec.props.label, reflect: false } },
    attrs: {
      label: { prop: "label", parse: (value: string | null) => value ?? "fallback" },
    },
  } satisfies Partial<KernelSpec>

  /** The class accessors come from `childSpec`, so write like a property would. */
  const writeLabel = (card: Child, value: unknown) =>
    setProp(card.kernel, "label", unreflectedSpec.props.label, value)

  it("applies an attribute write that repeats the attribute's value", () => {
    const card = mounted(unreflectedSpec)
    card.element.setAttribute("label", "A")
    writeLabel(card, "B")
    expect(card.element.getAttribute("label")).toBe("A")
    card.passes.length = 0

    card.element.setAttribute("label", "A")
    expect(card.kernel.props.label).toBe("A")
    expect(card.passes).toEqual([new Set(["label"])])

    card.element.setAttribute("label", "A")
    expect(card.passes).toHaveLength(1)
  })

  it("follows an attribute that is removed and added again", () => {
    const card = mounted(unreflectedSpec)
    card.element.setAttribute("label", "A")
    writeLabel(card, "B")
    card.element.removeAttribute("label")
    expect(card.kernel.props.label).toBe("fallback")
    writeLabel(card, "B")
    card.element.setAttribute("label", "A")
    expect(card.kernel.props.label).toBe("A")
  })

  it("still ignores a stale reaction", () => {
    const card = mounted(unreflectedSpec)
    card.element.setAttribute("label", "new")
    attrChanged(card.kernel, "label", "old", "old")
    expect(card.kernel.props.label).toBe("new")
  })
})

describe("reflected parent writes of an unchanged value (#575)", () => {
  const defaultedSpec = {
    defaults: { ...childSpec.defaults, label: "def" },
    attrs: {
      ...childSpec.attrs,
      label: { prop: "label", parse: (value: string | null) => value ?? "def" },
    },
  } satisfies Partial<KernelSpec>

  it("reflects a value equal to the default without flushing", () => {
    const card = mounted(defaultedSpec)
    const host = parent(() => setChildAttr(card.element as unknown as Element, "label", "def"))

    flushSync(host)
    expect(card.element.getAttribute("label")).toBe("def")
    flushSync(host)

    expect(card.element.writes).toEqual(["label=def"])
    expect(card.passes).toEqual([])
    expect(card.kernel.dirtyMask).toBe(0)
  })

  it("removes a present attribute for null when the prop already holds its default", () => {
    const card = mounted(defaultedSpec)
    card.element.setAttribute("label", "def")
    card.element.writes.length = 0
    const host = parent(() => setChildAttr(card.element as unknown as Element, "label", null))

    flushSync(host)
    expect(card.element.getAttribute("label")).toBeNull()
    flushSync(host)

    expect(card.element.writes).toEqual(["-label"])
    expect(card.kernel.props.label).toBe("def")
    expect(card.passes).toEqual([])
  })

  it("leaves a mounted child alone when a compiled prop already has the value", () => {
    const spec = propsSpec({ shadow: false, defaults: { label: "a", count: 1, active: true } }, [
      stringProp,
      numberProp,
      booleanProp,
    ])
    const coerce = Object.values(spec.props!).map((definition) => vi.spyOn(definition, "coerce"))
    const card = mounted(spec)
    const element = card.element as unknown as Element
    const write = (label: unknown, count: unknown, active: unknown) => {
      setChildAttr(element, "label", label)
      setChildAttr(element, "count", count)
      setChildAttr(element, "active", active)
    }

    write("a", 1, true)
    // Nothing was looked at beyond the current value.
    for (const spy of coerce) expect(spy).not.toHaveBeenCalled()
    write("a", "1", "yes")
    expect(card.passes).toEqual([])
    expect(card.element.writes).toEqual([])

    // Values that differ, and the ones that restore a default, still arrive.
    write("b", 2, false)
    expect(card.kernel.props).toMatchObject({ label: "b", count: 2, active: false })
    write(null, undefined, null)
    expect(card.kernel.props).toMatchObject({ label: "a", count: 1, active: true })
    expect(card.passes).toHaveLength(6)
  })

  it("evaluates a default once per write that restores it", () => {
    let next = 0
    const countUp: typeof numberProp = () => numberProp(() => (next += 1))
    const card = mounted(propsSpec({ shadow: false, defaults: { count: 0 } }, [countUp]))
    for (const value of [Number.NaN, "bad", Number.POSITIVE_INFINITY]) {
      setChildAttr(card.element as unknown as Element, "count", value)
    }
    expect(next).toBe(3)
    expect(card.kernel.props.count).toBe(3)
  })

  it("writes an attribute that is named like an Object member", () => {
    const card = mounted(propsSpec({ shadow: false, defaults: { label: "" } }, [stringProp]))
    card.element.observed = undefined
    for (const name of ["constructor", "toString", "__proto__"]) {
      setChildAttr(card.element as unknown as Element, name, "x")
    }
    expect(card.element.writes).toEqual(["constructor=x", "toString=x", "__proto__=x"])
    expect(card.passes).toEqual([])
  })

  it("does not remove an absent attribute for an unchanged false", () => {
    const card = mounted()
    const remove = vi.spyOn(card.element, "removeAttribute")
    flushSync(parent(() => setChildAttr(card.element as unknown as Element, "active", false)))
    expect(remove).not.toHaveBeenCalled()
  })
})

describe("live accessors on the class prototype (#575)", () => {
  function liveChild(name: string, spec: Partial<KernelSpec> = {}) {
    const kernelSpec = { ...childSpec, ...spec } as KernelSpec
    class LiveElement extends FakeElement {}
    defineProps(LiveElement as unknown as CustomElementConstructor, kernelSpec)
    const create = () => {
      const element = new LiveElement() as FakeElement & Record<string, unknown>
      const kernel = createKernel(element as unknown as HTMLElement, kernelSpec)
      ;(element as unknown as { [K]: Kernel })[K] = kernel
      return { element: element as unknown as Element, kernel }
    }
    const writes: unknown[] = []
    Object.defineProperty(LiveElement.prototype, Symbol.for("naos.live"), {
      value: new Set([name]),
    })
    Object.defineProperty(LiveElement.prototype, name, {
      configurable: true,
      get: () => writes.at(-1),
      set(value) {
        writes.push(value)
      },
    })
    return { create, writes }
  }

  it("belong to their own class, not to a subclass that installed none", () => {
    class Base extends FakeElement {}
    class Sub extends Base {}
    Object.defineProperty(Base.prototype, Symbol.for("naos.live"), { value: new Set(["value"]) })
    const spec = { ...childSpec, ...valueSpec } as KernelSpec
    const written = (type: typeof Base) => {
      const writes: unknown[] = []
      Object.defineProperty(type.prototype, "value", {
        configurable: true,
        set(value) {
          writes.push(value)
        },
      })
      const element = new type()
      const kernel = createKernel(element as unknown as HTMLElement, spec)
      ;(element as unknown as { [K]: Kernel })[K] = kernel
      connect(kernel)
      setChildProp(element as unknown as Element, "value", "7", "")
      return writes
    }
    expect(written(Base)).toEqual(["7"])
    expect(written(Sub)).toEqual([])
  })

  it("receive a parent's dynamic writes once the child is mounted", () => {
    const { create, writes } = liveChild("value", valueSpec)
    const { element, kernel } = create()
    const write = (value: unknown) => {
      setChildAttr(element, "value", value)
      setChildProp(element, "value", value, "")
    }

    write("A")
    expect(writes).toEqual([])
    connect(kernel)
    write("B")
    write(null)

    expect(writes).toEqual(["B"])
    expect(kernel.props.value).toBe("")
  })

  it("receive changed values that a parent writes as an attribute only", () => {
    const { create, writes } = liveChild("active")
    const { element, kernel } = create()

    // Before the first connect the prop supplies the initial state.
    setChildAttr(element, "active", true)
    connect(kernel)
    expect(writes).toEqual([])

    for (const value of [false, true, undefined, true]) setChildAttr(element, "active", value)
    expect(writes).toEqual([false, true, false, true])
  })

  it("do not receive an unchanged value, whatever the live state is now", () => {
    const { create, writes } = liveChild("active")
    const { element, kernel } = create()
    connect(kernel)
    const host = parent(() => setChildAttr(element, "active", true))

    flushSync(host)
    ;(element as unknown as { active: boolean }).active = false
    flushSync(host)

    expect(writes).toEqual([true, false])
  })

  it("receive the write after the child applied every prop of the parent pass", () => {
    const order: string[] = []
    const { create, writes } = liveChild("active", {
      update: (kernel) => order.push(`${kernel.props.label}:${writes.length}`),
      effects: () => order.push(`effects:${writes.length}`),
    })
    const { element, kernel } = create()
    connect(kernel)
    order.length = 0

    flushSync(
      parent(() => {
        setChildAttr(element, "active", true)
        setChildAttr(element, "label", "after")
      }),
    )

    expect(order).toEqual(["after:0", "effects:0"])
    expect(writes).toEqual([true])
  })

  it("take an instance accessor for live state too", () => {
    const card = mounted()
    const writes: unknown[] = []
    Object.defineProperty(card.element, "active", {
      configurable: true,
      get: () => writes.at(-1),
      set(value: unknown) {
        writes.push(value)
      },
    })

    setChildAttr(card.element as unknown as Element, "active", true)

    expect(writes).toEqual([true])
  })

  it("reports a throwing accessor and still flushes the other children", () => {
    const report = vi.fn()
    vi.stubGlobal("reportError", report)
    const failing = mounted()
    Object.defineProperty(failing.element, "active", {
      configurable: true,
      get: () => false,
      set() {
        throw new Error("live failure")
      },
    })
    const healthy = mounted()

    flushSync(
      parent(() => {
        setChildAttr(failing.element as unknown as Element, "active", true)
        setChildAttr(healthy.element as unknown as Element, "active", true)
      }),
    )

    expect(report).toHaveBeenCalledTimes(1)
    expect(healthy.passes).toEqual([new Set(["active"])])
    vi.unstubAllGlobals()
  })

  it("skips the generated prop accessor, which already has the value", () => {
    const card = mounted()
    const element = card.element as unknown as Element
    setChildAttr(element, "count", 7)
    card.passes.length = 0
    setChildProp(element, "count", "8", "")
    expect(card.kernel.props.count).toBe(7)
    expect(card.passes).toEqual([])
  })
})

describe("child prop batching edge cases", () => {
  it("still flushes the other written children when one child's update throws", () => {
    const report = vi.fn()
    vi.stubGlobal("reportError", report)
    const failing = mounted({
      update: (kernel) => {
        if (kernel.props.label === "a") throw new Error("child failure")
      },
    })
    const healthy = mounted()
    const host = parent(() => {
      setChildAttr(failing.element as unknown as Element, "label", "a")
      setChildAttr(healthy.element as unknown as Element, "label", "b")
    })

    flushSync(host)

    expect(report).toHaveBeenCalledTimes(1)
    expect(healthy.passes).toEqual([new Set(["label"])])
    expect((failing.kernel.flags & KERNEL_PROP_FLUSH_QUEUED) !== 0).toBe(false)
    expect((healthy.kernel.flags & KERNEL_PROP_FLUSH_QUEUED) !== 0).toBe(false)
    vi.unstubAllGlobals()
  })

  it("does not leave a child queued after it disconnects within the pass", () => {
    const effects: string[] = []
    const card = mounted({
      effects: (kernel) => effects.push(String(kernel.props.label)),
    })
    effects.length = 0
    const host = parent(() => {
      setChildAttr(card.element as unknown as Element, "label", "gone")
      disconnect(card.kernel)
    })

    flushSync(host)

    // A disconnected child does not run effects with the deferred value.
    expect(effects).toEqual([])
    expect((card.kernel.flags & KERNEL_PROP_FLUSH_QUEUED) !== 0).toBe(false)

    connect(card.kernel)
    expect(effects).toEqual(["gone"])

    // Later parent passes still batch this child.
    const next = parent(() => setChildAttr(card.element as unknown as Element, "label", "back"))
    card.passes.length = 0
    flushSync(next)
    expect(card.passes).toEqual([new Set(["label"])])
  })

  it("folds a pending scheduled child flush into the deferred flush", async () => {
    const card = mounted()
    markDirty(card.kernel, "label")
    scheduleFlush(card.kernel)
    const host = parent(() => setChildAttr(card.element as unknown as Element, "count", 8))

    flushSync(host)
    await Promise.resolve()
    await Promise.resolve()

    expect(card.passes).toEqual([new Set(["label", "count"])])
  })

  it("flushes many written children once each and resets the queue", () => {
    const cards = Array.from({ length: 50 }, () => mounted())
    let round = 0
    const host = parent(() => {
      round += 1
      for (const card of cards) {
        setChildAttr(card.element as unknown as Element, "label", `r${round}`)
        setChildAttr(card.element as unknown as Element, "count", round)
      }
    })

    flushSync(host)
    flushSync(host)

    for (const card of cards) {
      expect(card.passes).toEqual([new Set(["label", "count"]), new Set(["label", "count"])])
      expect(card.kernel.props).toMatchObject({ label: "r2", count: 2 })
    }
  })

  it("keeps a child that writes its own prop from an effect synchronous", () => {
    const card = mounted({
      effects: (kernel) => {
        if (kernel.props.label === "derive") {
          ;(kernel.element as unknown as Record<string, unknown>).count = 42
        }
      },
    })
    card.kernel.flags |= KERNEL_EFFECTS_CONNECTED
    const host = parent(() => setChildAttr(card.element as unknown as Element, "label", "derive"))

    flushSync(host)

    expect(card.kernel.props.count).toBe(42)
    expect(card.passes).toEqual([new Set(["label"]), new Set(["count"])])
  })
})

describe("rich prop writes", () => {
  it("rerenders when the same mutated object is assigned again", () => {
    const card = mounted()
    const items = ["a"]
    card.element.items = items
    items.push("b")
    card.passes.length = 0

    card.element.items = items

    expect(card.passes).toEqual([new Set(["items"])])
  })
})

describe("child text", () => {
  it("renders null, undefined and booleans as nothing, like JSX (#320)", () => {
    expect([null, undefined, false, true].map(childText)).toEqual(["", "", "", ""])
    expect([0, Number.NaN, "", "x", 12n].map(childText)).toEqual(["0", "NaN", "", "x", "12"])
  })
})

describe("direct kernel prop writes & adoptUpgradeProps (#532)", () => {
  it("makes zero DOM writes on unchanged props and avoids attrChanged round-trips on changed props", () => {
    const card = mounted()
    const setAttrSpy = vi.spyOn(card.element, "setAttribute")
    const removeAttrSpy = vi.spyOn(card.element, "removeAttribute")
    let attrChangedCalls = 0
    card.element.observed = (name, oldValue, newValue) => {
      attrChangedCalls += 1
      attrChanged(card.kernel, name, oldValue, newValue)
    }

    // First write changes label & count & active: one reflect each,
    // and attrChanged sees reflecting flag (no re-parse or duplicate update pass).
    const host1 = parent(() => {
      setChildAttr(card.element as unknown as Element, "label", "Hello")
      setChildAttr(card.element as unknown as Element, "count", 7)
      setChildAttr(card.element as unknown as Element, "active", true)
    })
    flushSync(host1)
    expect(setAttrSpy).toHaveBeenCalledTimes(3)
    expect(removeAttrSpy).toHaveBeenCalledTimes(0)
    expect(card.element.attributes.get("label")).toBe("Hello")
    expect(card.element.attributes.get("count")).toBe("7")
    expect(card.element.attributes.get("active")).toBe("")
    expect(card.kernel.props).toMatchObject({ label: "Hello", count: 7, active: true })
    expect(card.passes).toEqual([new Set(["label", "count", "active"])])
    expect(attrChangedCalls).toBe(3)

    // Unchanged writes make ZERO DOM writes (setAttribute, removeAttribute) and 0 passes.
    setAttrSpy.mockClear()
    removeAttrSpy.mockClear()
    card.passes.length = 0
    attrChangedCalls = 0
    const host2 = parent(() => {
      setChildAttr(card.element as unknown as Element, "label", "Hello")
      setChildAttr(card.element as unknown as Element, "count", 7)
      setChildAttr(card.element as unknown as Element, "active", true)
    })
    flushSync(host2)
    expect(setAttrSpy).toHaveBeenCalledTimes(0)
    expect(removeAttrSpy).toHaveBeenCalledTimes(0)
    expect(attrChangedCalls).toBe(0)
    expect(card.passes).toEqual([])

    // Removing via null/undefined falls back to default and removes reflected attribute once.
    const host3 = parent(() => {
      setChildAttr(card.element as unknown as Element, "label", null)
      setChildAttr(card.element as unknown as Element, "count", Number.NaN)
      setChildAttr(card.element as unknown as Element, "active", false)
    })
    flushSync(host3)
    expect(removeAttrSpy).toHaveBeenCalledTimes(2) // label (removed on null), active (removed on false)
    expect(setAttrSpy).toHaveBeenCalledTimes(1) // count coerced NaN -> default 0 reflected as "0"
    expect(card.kernel.props).toMatchObject({ label: "", count: 0, active: false })
    expect(card.passes).toEqual([new Set(["label", "count", "active"])])
  })

  it("handles non-reflected rich props and non-Naos elements cleanly", () => {
    const card = mounted()
    const setAttrSpy = vi.spyOn(card.element, "setAttribute")
    const items = ["a", "b"]
    const host = parent(() => {
      setChildAttr(card.element as unknown as Element, "items", items)
    })
    flushSync(host)
    // Rich prop is non-reflected, so zero DOM attribute writes.
    expect(setAttrSpy).toHaveBeenCalledTimes(0)
    expect(card.kernel.props.items).toBe(items)
    expect(card.passes).toEqual([new Set(["items"])])

    // Plain element without a Naos kernel still writes attributes directly.
    const plain = new FakeElement()
    setChildAttr(plain as unknown as Element, "data-x", "ok")
    expect(plain.getAttribute("data-x")).toBe("ok")
  })

  it("adopts genuine pre-upgrade own properties while skipping getOwnPropertyDescriptor for prototype props and post-upgrade mounts", () => {
    class UpgradeElement extends FakeElement {
      declare label?: string
      declare count?: number
    }
    defineProps(UpgradeElement as unknown as CustomElementConstructor, childSpec)

    // Pre-upgrade own property set directly on instance before kernel connects.
    const preUpgrade = new UpgradeElement()
    Object.defineProperty(preUpgrade, "label", {
      value: "PreUpgrade",
      writable: true,
      enumerable: true,
      configurable: true,
    })
    const preKernel = createKernel(preUpgrade as unknown as HTMLElement, childSpec)
    ;(preUpgrade as unknown as Record<symbol, Kernel>)[K] = preKernel
    connect(preKernel)
    expect(preKernel.props.label).toBe("PreUpgrade")
    expect(Object.hasOwn(preUpgrade, "label")).toBe(false)

    // Element with no own properties: Object.hasOwn fast-path avoids Object.getOwnPropertyDescriptor.
    const descSpy = vi.spyOn(Object, "getOwnPropertyDescriptor")
    const cleanEl = new UpgradeElement()
    const cleanKernel = createKernel(cleanEl as unknown as HTMLElement, childSpec)
    ;(cleanEl as unknown as Record<symbol, Kernel>)[K] = cleanKernel
    descSpy.mockClear()
    connect(cleanKernel)
    const propLookups = descSpy.mock.calls.filter(([target]) => target === cleanEl)
    expect(propLookups).toHaveLength(0)

    // Post-upgrade mount() suppresses adoptUpgradeProps loop for child kernels created during mount.
    const hostEl = new FakeElement()
    let mountedChild!: UpgradeElement
    const hostKernel = createKernel(hostEl as unknown as HTMLElement, {
      shadow: false,
      mount() {
        mountedChild = new UpgradeElement()
        const ck = createKernel(mountedChild as unknown as HTMLElement, childSpec)
        ;(mountedChild as unknown as Record<symbol, Kernel>)[K] = ck
        connect(ck)
      },
    })
    const hasOwnSpy = vi.spyOn(Object, "hasOwn")
    connect(hostKernel)
    const childHasOwnCalls = hasOwnSpy.mock.calls.filter(([target]) => target === mountedChild)
    expect(childHasOwnCalls).toHaveLength(0)
    descSpy.mockRestore()
    hasOwnSpy.mockRestore()
  })
})
