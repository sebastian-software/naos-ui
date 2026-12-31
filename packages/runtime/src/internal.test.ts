import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import {
  type HydrationMarkers,
  K,
  KERNEL_EFFECTS_CONNECTED,
  KERNEL_FLUSH_SCHEDULED,
  KERNEL_MOUNTED,
  Kernel,
  KernelCold,
  applySpreadAttributes,
  applyStyleValue,
  attrChanged,
  clearKeyedPool,
  clx,
  computedAccessor,
  connect,
  connectedMove,
  createKernel,
  createRowRef,
  defineComponent,
  defineProps,
  disconnect,
  findHydrationMarker,
  flushSync,
  hydrationChildText,
  hydrationElement,
  hydrationMarkers,
  hydrationText,
  hostApi,
  lazySheet,
  lifecycleSignal,
  listen,
  listenPooled,
  markAllDirty,
  markDirty,
  markStateDirty,
  markStateKeyedDirty,
  markStructuralDirty,
  prepareShadow,
  registerFormEnhancement,
  registerKeyedBinding,
  registerKeyedList,
  reconcileKeyed,
  reconcileKeyedList,
  reconcileKeyedListPooled,
  reconcileKeyedNodes,
  reportError,
  resetRegistrationWarningForTesting,
  resetSpreadWarningsForTesting,
  resolveTemplateHoles,
  runEffect,
  setAttr,
  setChildAttr,
  setStyleProp,
  shouldUpdate,
  stateAccessor,
  unregisterKeyedBinding,
} from "./internal.js"

class FakeElement extends EventTarget {
  id = ""
  localName = "x-kernel"
  shadowRoot: ShadowRoot | null = null
  attributes = new Map<string, string>()

  attachShadow(): ShadowRoot {
    const root = {} as ShadowRoot
    this.shadowRoot = root
    return root
  }

  getRootNode(): Node {
    return {
      querySelectorAll: () => [this],
    } as unknown as Node
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null
  }

  hasAttribute(name: string): boolean {
    return this.attributes.has(name)
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value)
  }

  removeAttribute(name: string): void {
    this.attributes.delete(name)
  }
}

class FakeStyle {
  values = new Map<string, string>()

  setProperty(name: string, value: string): void {
    this.values.set(name, value)
  }

  removeProperty(name: string): string {
    const previous = this.values.get(name) ?? ""
    this.values.delete(name)
    return previous
  }
}

class FakeStyledElement extends FakeElement {
  style = new FakeStyle()
}

/** Reflects `title` and `href` like real elements; `value` and `checked` are live state. */
class FakeFormElement extends FakeStyledElement {
  override localName = "input"
  value = ""
  checked = false
  innerHTML = ""

  get title(): string {
    return this.getAttribute("title") ?? ""
  }

  set title(value: string) {
    this.setAttribute("title", String(value))
  }

  get href(): string {
    return this.getAttribute("href") ?? ""
  }

  set href(value: string) {
    this.setAttribute("href", String(value))
  }
}

/** Reflects `value` like `<option>` and checkbox inputs do. */
class FakeOptionElement extends FakeStyledElement {
  override localName = "option"

  get value(): string {
    return this.getAttribute("value") ?? "Label"
  }

  set value(value: string) {
    this.setAttribute("value", String(value))
  }
}

function spreadCache() {
  return {
    names: new Set<string>(),
    listeners: new Map<string, EventListener>(),
    raw: false,
    styles: new Set<string>(),
  }
}

class FakeTemplateNode {
  childNodes: FakeTemplateNode[] = []
  parentNode: FakeTemplateNode | null = null

  append(...nodes: FakeTemplateNode[]): void {
    for (const node of nodes) {
      node.parentNode = this
      this.childNodes.push(node)
    }
  }

  replaceWith(node: FakeTemplateNode): void {
    if (!this.parentNode) return
    const index = this.parentNode.childNodes.indexOf(this)
    if (index < 0) return
    node.parentNode = this.parentNode
    this.parentNode.childNodes[index] = node
  }
}

class FakeTemplateElement extends FakeTemplateNode {}
class FakeTemplateComment extends FakeTemplateNode {}
class FakeTemplateText extends FakeTemplateNode {}

function kernel(spec: Parameters<typeof createKernel>[1] = {}): Kernel {
  return createKernel(new FakeElement() as unknown as HTMLElement, {
    shadow: false,
    ...spec,
  })
}

describe("shared runtime kernel", () => {
  beforeEach(() => {
    resetRegistrationWarningForTesting()
  })

  it("gates updates by full and dirty passes", () => {
    const dirty = new Set(["count"])

    expect(shouldUpdate(["count"], dirty)).toBe(true)
    expect(shouldUpdate(["label"], dirty)).toBe(false)
    expect(shouldUpdate([], dirty)).toBe(false)
    expect(shouldUpdate(null, dirty)).toBe(true)
    expect(shouldUpdate(["label"], null)).toBe(true)
  })

  it("keeps stable row refs and releases each registration once", () => {
    const instance = kernel()
    const node = new FakeElement() as unknown as HTMLElement
    const update = createRowRef(instance, node)
    const events: string[] = []
    const bind = (name: string) => (element: HTMLElement) => {
      expect(element).toBe(node)
      events.push("bind " + name)
      return () => {
        events.push("release " + name)
      }
    }
    const first = bind("first")
    const second = bind("second")
    update(first)
    connect(instance)
    update(first)
    update(first)
    update(second)
    update()
    update()
    update(first)
    disconnect(instance)
    update(first)
    connect(instance)
    update(first)
    disconnect(instance)
    expect(events).toEqual([
      "bind first",
      "release first",
      "bind second",
      "release second",
      "bind first",
      "release first",
      "bind first",
      "release first",
    ])
  })

  it("runs a late cleanup if the host disconnects inside the ref callback", () => {
    const instance = kernel()
    const update = createRowRef(instance, new FakeElement() as unknown as HTMLElement)
    const cleanup = vi.fn()
    connect(instance)
    update(() => {
      disconnect(instance)
      return cleanup
    })
    update()
    expect(cleanup).toHaveBeenCalledOnce()
  })

  it("resolves clone holes before replacing text comment placeholders", () => {
    vi.stubGlobal("Comment", FakeTemplateComment)
    vi.stubGlobal("Element", FakeTemplateElement)
    vi.stubGlobal("Text", FakeTemplateText)
    vi.stubGlobal("document", { createTextNode: () => new FakeTemplateText() })
    const fragment = new FakeTemplateNode()
    const button = new FakeTemplateElement()
    const textPlaceholder = new FakeTemplateComment()
    fragment.append(button)
    button.append(textPlaceholder)

    const [element, text] = resolveTemplateHoles(
      fragment as unknown as DocumentFragment,
      [[0], [0, 0]],
      [1],
    )

    expect(element).toBe(button)
    expect(text).toBeInstanceOf(FakeTemplateText)
    expect(button.childNodes[0]).toBe(text)
    vi.unstubAllGlobals()
  })

  it("finds hydration markers through nested inert template contents", () => {
    const marker = {} as Element
    function fragment(match: Element | null, children: ParentNode[] = []): ParentNode {
      return {
        querySelector: () => match,
        querySelectorAll: () => children.map((content) => ({ content })),
      } as unknown as ParentNode
    }
    const root = fragment(null, [fragment(null), fragment(null, [fragment(marker)])])
    expect(findHydrationMarker(root, "[data-naos-node]")).toBe(marker)
    expect(findHydrationMarker(fragment(null), "[data-naos-text]")).toBeNull()
  })

  it("collects hydration markers in one tree walk, first match wins, templates last", () => {
    type FakeWalkNode = {
      nodeType: number
      localName?: string
      content?: FakeRoot
      data?: string
      getAttribute?: (name: string) => string | null
    }
    type FakeRoot = ParentNode & { nodes: FakeWalkNode[] }
    const walks: Array<{ root: Node; whatToShow: number }> = []
    vi.stubGlobal("document", {
      createTreeWalker: (scope: FakeRoot, whatToShow: number) => {
        walks.push({ root: scope, whatToShow })
        let index = 0
        return {
          nextNode: () => scope.nodes[index++] ?? null,
        }
      },
    })
    function root(nodes: FakeWalkNode[]): FakeRoot {
      return {
        host: { localName: "x-demo" },
        nodes,
      } as unknown as FakeRoot
    }
    function element(
      attributes: Record<string, string>,
      localName = "span",
      content?: FakeRoot,
    ): FakeWalkNode {
      return {
        nodeType: 1,
        content,
        localName,
        getAttribute: (name: string) => attributes[name] ?? null,
      }
    }
    function comment(data: string): FakeWalkNode {
      return { nodeType: 8, data }
    }
    const inTemplate = element({ "data-naos-node": "node1" })
    const shadowedByTree = element({ "data-naos-node": "node0" })
    const content = root([inTemplate, shadowedByTree])
    const first = element({ "data-naos-node": "node0" })
    const textComment = comment("naos:text0")
    const tree = root([
      element({}, "template", content),
      first,
      textComment,
      comment("/"),
      element({ "data-naos-node": "node0" }),
    ])

    try {
      const markers = hydrationMarkers(tree)

      expect(walks).toEqual([
        { root: tree, whatToShow: 129 },
        { root: content, whatToShow: 129 },
      ])
      expect(hydrationElement(markers, "node0")).toBe(first)
      expect(hydrationElement(markers, "node1")).toBe(inTemplate)
      expect(markers.get("text0")).toBe(textComment)
      expect(() => hydrationElement(markers, "node9")).toThrow(
        'Naos hydration mismatch for <x-demo>: missing [data-naos-node="node9"].',
      )
      expect(() => hydrationElement(markers, "text0")).toThrow(
        'Naos hydration mismatch for <x-demo>: missing [data-naos-node="text0"].',
      )
      expect(() => hydrationText(markers, "text9")).toThrow(
        "Naos hydration mismatch for <x-demo>: missing <!--naos:text9-->.",
      )
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it("walks nested template contents depth first and only real templates", () => {
    type FakeWalkNode = {
      nodeType: number
      localName: string
      content?: unknown
      getAttribute: (name: string) => string | null
    }
    type FakeRoot = ParentNode & { nodes: FakeWalkNode[] }
    vi.stubGlobal("document", {
      createTreeWalker: (scope: FakeRoot) => {
        let index = 0
        return { nextNode: () => scope.nodes[index++] ?? null }
      },
    })
    function root(nodes: FakeWalkNode[]): FakeRoot {
      return { nodes } as unknown as FakeRoot
    }
    function element(
      attributes: Record<string, string>,
      localName: string,
      content?: unknown,
    ): FakeWalkNode {
      return {
        nodeType: 1,
        content,
        localName,
        getAttribute: (name: string) => attributes[name] ?? null,
      }
    }
    const own = element({ "data-naos-node": "node2" }, "span")
    const fromChild = element({ "data-naos-node": "node2" }, "span")
    // A `<meta content>` or a child component's `content` prop is no template.
    const meta = element({ "data-naos-node": "node3" }, "meta", "9.99")
    const tree = root([
      element({}, "template", root([element({}, "template", root([own]))])),
      element({}, "template", root([fromChild])),
      meta,
    ])

    try {
      const markers = hydrationMarkers(tree)

      // Like findHydrationMarker: the first template, including its nested
      // templates, is searched before the next one.
      expect(markers.get("node2")).toBe(own)
      expect(markers.get("node3")).toBe(meta)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it("names a light-DOM host in mismatch errors even when it has a host prop", () => {
    const markers: HydrationMarkers = new Map()
    markers.root = { localName: "x-light", host: "" } as unknown as ParentNode
    expect(() => hydrationElement(markers, "node0")).toThrow(
      'Naos hydration mismatch for <x-light>: missing [data-naos-node="node0"].',
    )
  })

  it("adopts or creates the text node behind comment and text-only markers", () => {
    const created: Array<{ nodeType: number; nextSibling: unknown }> = []
    vi.stubGlobal("document", {
      createTextNode: () => {
        const text = { nodeType: 3, nextSibling: null }
        created.push(text)
        return text
      },
    })
    type FakeChild = {
      nodeType: number
      data?: string
      nextSibling?: FakeChild | null
      removed?: boolean
      insertedAfter?: unknown
      remove?: () => void
      after?: (node: unknown) => void
    }
    function chain(children: FakeChild[]) {
      children.forEach((child, index) => {
        child.nextSibling = children[index + 1] ?? null
        child.remove = () => {
          child.removed = true
        }
        child.after = (node: unknown) => {
          child.insertedAfter = node
        }
      })
      return children
    }
    function parent(children: Array<{ nodeType: number }>, localName = "span") {
      const node = {
        nodeType: 1,
        localName,
        get firstChild() {
          return children[0] ?? null
        },
        append: (child: { nodeType: number }) => children.push(child),
      }
      children.forEach((child, index) =>
        Object.assign(child, { nextSibling: children[index + 1] ?? null }),
      )
      return node as unknown as Element
    }

    // Comment markers: non-empty text, empty text, and malformed boundaries.
    const [start0, serverText0, end0] = chain([
      { nodeType: 8, data: "naos:text0" },
      { nodeType: 3 },
      { nodeType: 8, data: "/" },
    ])
    const [start1, end1] = chain([
      { nodeType: 8, data: "naos:text1" },
      { nodeType: 8, data: "/" },
    ])
    const [startBadElement] = chain([
      { nodeType: 8, data: "naos:text2" },
      { nodeType: 1 },
      { nodeType: 8, data: "/" },
    ])
    const [startMissingEnd] = chain([{ nodeType: 8, data: "naos:text3" }, { nodeType: 3 }])
    // A light-DOM component: the root is the host element itself.
    const markers: HydrationMarkers = new Map<string, Node>([
      ["text0", start0 as unknown as Node],
      ["text1", start1 as unknown as Node],
      ["text2", startBadElement as unknown as Node],
      ["text3", startMissingEnd as unknown as Node],
    ])
    markers.root = { localName: "x-demo" } as unknown as ParentNode

    try {
      expect(hydrationText(markers, "text0")).toBe(serverText0)
      expect(start0!.removed).toBe(true)
      expect(end0!.removed).toBe(true)

      const emptyText = hydrationText(markers, "text1")
      expect(emptyText).toBe(created[0])
      expect(start1!.insertedAfter).toBe(emptyText)
      expect(start1!.removed).toBe(true)
      expect(end1!.removed).toBe(true)

      expect(() => hydrationText(markers, "text2")).toThrow(
        "Naos hydration mismatch for <x-demo>: expected text for <!--naos:text2-->.",
      )
      expect(() => hydrationText(markers, "text3")).toThrow(
        "Naos hydration mismatch for <x-demo>: expected text for <!--naos:text3-->.",
      )

      // Text-only parents (<textarea>, <style>, <title>).
      const textarea = parent([{ nodeType: 3 }], "textarea")
      expect(hydrationChildText(markers, textarea)).toBe(textarea.firstChild)
      expect(hydrationChildText(markers, parent([], "style"))).toBe(created[1])
      expect(() =>
        hydrationChildText(markers, parent([{ nodeType: 3 }, { nodeType: 3 }], "title")),
      ).toThrow("Naos hydration mismatch for <x-demo>: expected one text child in <title>.")
      expect(() => hydrationChildText(markers, parent([{ nodeType: 1 }], "title"))).toThrow(
        "Naos hydration mismatch for <x-demo>: expected one text child in <title>.",
      )
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it("defines data-driven properties and attribute parsing against one kernel record", () => {
    class TestElement extends FakeElement {}
    const instance = new TestElement()
    const instanceKernel = kernel({
      defaults: { count: 0 },
      props: {
        count: {
          attribute: "count",
          source: "count",
          coerce: (value) => Number(value),
          reflect: true,
        },
      },
      attrs: {
        count: { prop: "count", parse: (value) => Number(value ?? 0) },
      },
    })
    instanceKernel.element = instance as unknown as HTMLElement
    ;(instance as unknown as { [K]: Kernel })[K] = instanceKernel
    defineProps(TestElement as unknown as CustomElementConstructor, instanceKernel.spec)
    ;(instance as unknown as { count: number }).count = 4
    expect(instanceKernel.props.count).toBe(4)
    expect(instance.getAttribute("count")).toBe("4")

    instance.setAttribute("count", "6")
    attrChanged(instanceKernel, "count", "4", "6")
    expect(instanceKernel.props.count).toBe(6)

    // A reaction queued before the attribute changed again is ignored.
    attrChanged(instanceKernel, "count", "6", "9")
    expect(instanceKernel.props.count).toBe(6)
  })

  it("removes the attribute when a reflected prop is written null or undefined", () => {
    class TestElement extends FakeElement {}
    const instance = new TestElement() as TestElement & Record<string, unknown>
    // Coercions as the compiler emits them.
    const instanceKernel = kernel({
      defaults: { size: "md", step: 5, enabled: true },
      props: {
        size: {
          attribute: "size",
          coerce: (value) => (value == null ? "" : String(value)),
          reflect: true,
        },
        step: {
          attribute: "step",
          coerce: (value) => (Number.isFinite(Number(value)) ? Number(value) : 5),
          reflect: true,
        },
        enabled: { attribute: "enabled", coerce: (value) => Boolean(value), reflect: true },
      },
    })
    instanceKernel.element = instance as unknown as HTMLElement
    ;(instance as unknown as { [K]: Kernel })[K] = instanceKernel
    defineProps(TestElement as unknown as CustomElementConstructor, instanceKernel.spec)

    instance.size = "lg"
    instance.step = 2
    instance.enabled = false
    expect([instance.getAttribute("size"), instance.getAttribute("step")]).toEqual(["lg", "2"])
    expect(instance.hasAttribute("enabled")).toBe(false)

    for (const cleared of [undefined, null]) {
      instance.size = "lg"
      instance.step = 2
      instance.enabled = false
      instance.size = cleared
      instance.step = cleared
      instance.enabled = cleared
      // The same state as an element whose markup leaves the props out.
      expect(instanceKernel.props).toMatchObject({ size: "md", step: 5, enabled: true })
      expect(["size", "step", "enabled"].map((name) => instance.hasAttribute(name))).toEqual([
        false,
        false,
        false,
      ])
    }
  })

  it("restores defaults and skips unchanged flushes on non-reflected primitive props without mutating attributes", () => {
    class QuietElement extends FakeElement {}
    const instance = new QuietElement() as QuietElement & Record<string, unknown>
    let updates = 0
    const instanceKernel = kernel({
      defaults: { size: "md", step: 5, enabled: true },
      props: {
        size: {
          attribute: "size",
          coerce: (value) => (value == null ? "" : String(value)),
        },
        step: {
          attribute: "step",
          coerce: (value) => (Number.isFinite(Number(value)) ? Number(value) : 5),
        },
        enabled: { attribute: "enabled", coerce: (value) => Boolean(value) },
      },
      attrs: {
        size: { prop: "size", parse: (value) => value ?? "md" },
        step: { prop: "step", parse: (value) => (value == null ? 5 : Number(value)) },
        enabled: { prop: "enabled", parse: (value) => value !== null && value !== "false" },
      },
      update() {
        updates += 1
      },
    })
    instanceKernel.element = instance as unknown as HTMLElement
    ;(instance as unknown as { [K]: Kernel })[K] = instanceKernel
    defineProps(QuietElement as unknown as CustomElementConstructor, instanceKernel.spec)
    connect(instanceKernel)
    updates = 0

    // Initial write of the same default value skips flushing and never reflects.
    instance.size = "md"
    instance.step = 5
    instance.enabled = true
    expect(updates).toBe(0)
    expect(["size", "step", "enabled"].map((name) => instance.hasAttribute(name))).toEqual([
      false,
      false,
      false,
    ])

    // Real writes flush once per change and leave host attributes untouched.
    instance.size = "lg"
    instance.step = 2
    instance.enabled = false
    expect(updates).toBe(3)
    expect(instanceKernel.props).toMatchObject({ size: "lg", step: 2, enabled: false })
    expect(["size", "step", "enabled"].map((name) => instance.hasAttribute(name))).toEqual([
      false,
      false,
      false,
    ])

    // null and undefined restore defaults without reflecting attributes.
    instance.size = null
    instance.step = undefined
    instance.enabled = null
    expect(instanceKernel.props).toMatchObject({ size: "md", step: 5, enabled: true })
    expect(["size", "step", "enabled"].map((name) => instance.hasAttribute(name))).toEqual([
      false,
      false,
      false,
    ])
  })

  it("adopts props assigned before the element upgraded on its first connect", () => {
    class LazyElement extends FakeElement {}
    const seen: unknown[] = []
    const spec: Parameters<typeof createKernel>[1] = {
      shadow: false,
      defaults: { count: 0, text: "" },
      props: {
        count: { attribute: "count", coerce: (value) => Number(value), reflect: true },
        label: { source: "text", coerce: (value) => String(value) },
      },
      initState: (owner) => seen.push(owner.props.count),
    }
    defineProps(LazyElement as unknown as CustomElementConstructor, spec)
    const element = new LazyElement() as unknown as Record<string, unknown> & FakeElement
    // Before the upgrade the writes land as own data properties.
    Object.defineProperty(element, "count", {
      value: "3",
      writable: true,
      configurable: true,
      enumerable: true,
    })
    Object.defineProperty(element, "label", {
      value: 7,
      writable: true,
      configurable: true,
      enumerable: true,
    })

    const instanceKernel = createKernel(element as unknown as HTMLElement, spec)
    ;(element as unknown as { [K]: Kernel })[K] = instanceKernel
    // The upgrade's reaction for an older markup attribute does not win.
    attrChanged(instanceKernel, "count", null, "1")
    connect(instanceKernel)
    expect(seen).toEqual([3])
    expect(Object.keys(element)).not.toContain("count")
    expect(Object.keys(element)).not.toContain("label")
    expect(instanceKernel.props).toEqual({ count: 3, text: "7" })
    expect(element.getAttribute("count")).toBe("3")

    element.count = 5
    element.label = "late"
    expect(instanceKernel.props).toEqual({ count: 5, text: "late" })
    expect(element.count).toBe(5)
    expect(element.label).toBe("late")
  })

  it("restores the default for a null or undefined prop written before the upgrade", () => {
    class LazyElement extends FakeElement {}
    const spec: Parameters<typeof createKernel>[1] = {
      shadow: false,
      defaults: { delay: 300, size: "md" },
      props: {
        delay: {
          attribute: "delay",
          coerce: (value) => (Number.isFinite(Number(value)) ? Number(value) : 300),
          reflect: true,
        },
        size: {
          attribute: "size",
          coerce: (value) => (value == null ? "" : String(value)),
          reflect: true,
        },
      },
    }
    defineProps(LazyElement as unknown as CustomElementConstructor, spec)
    const element = new LazyElement() as unknown as Record<string, unknown> & FakeElement
    element.setAttribute("delay", "50")
    element.setAttribute("size", "lg")
    for (const [name, value] of [
      ["delay", null],
      ["size", undefined],
    ] as const) {
      Object.defineProperty(element, name, { value, writable: true, configurable: true })
    }

    const instanceKernel = createKernel(element as unknown as HTMLElement, spec)
    ;(element as unknown as { [K]: Kernel })[K] = instanceKernel
    connect(instanceKernel)
    expect(instanceKernel.props).toEqual({ delay: 300, size: "md" })
    // Reflected after `onConnected()` like any adopted write, so a component
    // that owns the property there keeps the authored attribute.
    expect(element.getAttribute("delay")).toBe("300")
    expect(element.getAttribute("size")).toBe("md")
  })

  it("leaves the attribute of an adopted prop whose own property the component installed", () => {
    class LazyElement extends FakeElement {}
    let live: unknown
    const spec: Parameters<typeof createKernel>[1] = {
      shadow: false,
      defaults: { checked: false },
      props: {
        checked: { attribute: "checked", coerce: (value) => Boolean(value), reflect: true },
      },
      // As a checkbox does: the property is live state, the attribute the default.
      connected: (owner) => {
        live = owner.props.checked
        Object.defineProperty(owner.element, "checked", {
          configurable: true,
          get: () => live,
          set: (value) => {
            live = value
          },
        })
      },
    }
    defineProps(LazyElement as unknown as CustomElementConstructor, spec)
    const element = new LazyElement() as unknown as Record<string, unknown> & FakeElement
    element.setAttribute("checked", "")
    Object.defineProperty(element, "checked", {
      value: false,
      writable: true,
      configurable: true,
      enumerable: true,
    })

    connect(createKernel(element as unknown as HTMLElement, spec))
    expect(live).toBe(false)
    expect(element.getAttribute("checked")).toBe("")
  })

  it("adopts only pre-upgrade data properties, not accessors a subclass installed", () => {
    class LazyElement extends FakeElement {}
    const spec: Parameters<typeof createKernel>[1] = {
      shadow: false,
      defaults: { count: 0, checked: false },
      props: {
        count: { attribute: "count", coerce: (value) => Number(value), reflect: true },
        checked: { attribute: "checked", coerce: (value) => Boolean(value), reflect: true },
      },
    }
    defineProps(LazyElement as unknown as CustomElementConstructor, spec)
    const element = new LazyElement() as unknown as Record<string, unknown> & FakeElement
    const instanceKernel = createKernel(element as unknown as HTMLElement, spec)
    // A subclass constructor installs accessors after `super()`.
    Object.defineProperty(element, "count", { configurable: true, get: () => 5 })
    Object.defineProperty(element, "checked", { configurable: false, get: () => true })

    expect(() => connect(instanceKernel)).not.toThrow()
    expect(element.count).toBe(5)
    expect(element.checked).toBe(true)
    expect(instanceKernel.props).toEqual({ count: 0, checked: false })
    expect(element.getAttribute("count")).toBeNull()
  })

  it("does not adopt or reflect during a constructor-time prepareShadow()", () => {
    class Root {}
    vi.stubGlobal("ShadowRoot", Root)
    try {
      class LazyElement extends FakeElement {}
      const spec: Parameters<typeof createKernel>[1] = {
        defaults: { count: 0 },
        props: {
          count: { attribute: "count", coerce: (value) => Number(value), reflect: true },
        },
        usesDeclarativeRoot: false,
      }
      defineProps(LazyElement as unknown as CustomElementConstructor, spec)
      const element = new LazyElement() as unknown as HTMLElement & { [K]: Kernel } & FakeElement
      Object.assign(element, { shadowRoot: new Root() })
      element.setAttribute("count", "1")
      Object.defineProperty(element, "count", {
        value: "7",
        writable: true,
        configurable: true,
        enumerable: true,
      })
      const instanceKernel = createKernel(element, spec)
      element[K] = instanceKernel

      // Construction must not add attributes (createElement() rejects it), and
      // a component's onConnected() may still take ownership of the property.
      prepareShadow(element)
      expect(element.getAttribute("count")).toBe("1")
      expect(Object.hasOwn(element, "count")).toBe(true)
      attrChanged(instanceKernel, "count", null, "1")
      connect(instanceKernel)
      expect(Object.hasOwn(element, "count")).toBe(false)
      expect(instanceKernel.props.count).toBe(7)
      expect(element.getAttribute("count")).toBe("7")
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it("does not reflect an adopted prop over a newer attribute change", () => {
    class LazyElement extends FakeElement {}
    let move = true
    const spec: Parameters<typeof createKernel>[1] = {
      shadow: false,
      defaults: { count: 0 },
      props: {
        count: { attribute: "count", coerce: (value) => Number(value), reflect: true },
      },
      attrs: { count: { prop: "count", parse: (value) => Number(value ?? 0) } },
      // A child removes the host during its first mount.
      mount: (owner) => {
        if (!move) return
        move = false
        disconnect(owner)
      },
    }
    defineProps(LazyElement as unknown as CustomElementConstructor, spec)
    const element = new LazyElement() as unknown as Record<string, unknown> & FakeElement
    element.setAttribute("count", "1")
    Object.defineProperty(element, "count", {
      value: 3,
      writable: true,
      configurable: true,
      enumerable: true,
    })
    const instanceKernel = createKernel(element as unknown as HTMLElement, spec)
    ;(element as unknown as { [K]: Kernel })[K] = instanceKernel
    connect(instanceKernel)
    expect(instanceKernel.props.count).toBe(3)

    // Removed while detached: the attribute is newer than the adopted value.
    element.removeAttribute("count")
    attrChanged(instanceKernel, "count", "1", null)
    expect(instanceKernel.props.count).toBe(0)
    connect(instanceKernel)
    expect(element.getAttribute("count")).toBeNull()
    expect(instanceKernel.props.count).toBe(0)
  })

  it("uses the compiler-provided declarative-root marker for mount selection", () => {
    const element = new FakeElement()
    element.shadowRoot = {} as ShadowRoot
    const mount = vi.fn()
    const hydrate = vi.fn()
    const instanceKernel = createKernel(element as unknown as HTMLElement, {
      shadow: true,
      usesDeclarativeRoot: false,
      mount,
      hydrate,
    })

    connect(instanceKernel)

    expect(mount).toHaveBeenCalledOnce()
    expect(hydrate).not.toHaveBeenCalled()
  })

  it("prepares constructor-time controls once and starts lifecycle work on connection", () => {
    class Root {}
    vi.stubGlobal("ShadowRoot", Root)
    try {
      const element = new FakeElement() as unknown as HTMLElement & { [K]: Kernel }
      Object.assign(element, { shadowRoot: new Root() })
      const mount = vi.fn()
      const connected = vi.fn()
      const syncFormValue = vi.fn()
      const kernel = createKernel(element, {
        mount,
        connected,
        syncFormValue,
        usesDeclarativeRoot: false,
      })
      element[K] = kernel

      expect(prepareShadow(element)).toBe(element.shadowRoot)
      prepareShadow(element)
      expect(mount).toHaveBeenCalledOnce()
      expect(connected).not.toHaveBeenCalled()
      expect(syncFormValue).not.toHaveBeenCalled()
      connect(kernel)
      expect(mount).toHaveBeenCalledOnce()
      expect(connected).toHaveBeenCalledOnce()
      expect(syncFormValue).toHaveBeenCalledOnce()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it("enhances mounted forms on each connection and cleans up on disconnection", () => {
    const form = new EventTarget()
    const submit = vi.fn()
    const cleanup = vi.fn(() => form.removeEventListener("submit", submit))
    const enhance = vi.fn(() => {
      form.addEventListener("submit", submit)
      return cleanup
    })
    const mount = vi.fn()
    const initFormActions = vi.fn((kernel: Kernel) => registerFormEnhancement(kernel, enhance))
    const kernel = createKernel(new FakeElement() as unknown as HTMLElement, {
      mount,
      initFormActions,
    })

    connect(kernel)
    form.dispatchEvent(new Event("submit"))
    expect(submit).toHaveBeenCalledTimes(1)
    disconnect(kernel)
    form.dispatchEvent(new Event("submit"))
    expect(submit).toHaveBeenCalledTimes(1)
    expect(cleanup).toHaveBeenCalledTimes(1)

    connect(kernel)
    form.dispatchEvent(new Event("submit"))
    expect(mount).toHaveBeenCalledTimes(1)
    expect(initFormActions).toHaveBeenCalledTimes(1)
    expect(enhance).toHaveBeenCalledTimes(2)
    expect(submit).toHaveBeenCalledTimes(2)
    disconnect(kernel)
    expect(cleanup).toHaveBeenCalledTimes(2)
  })

  it("initializes form actions against the final DOM after hydration remounts", () => {
    let node = "prerendered"
    const order: string[] = []
    const initFormActions = vi.fn((kernel: Kernel) => {
      order.push(`initialize:${node}`)
      registerFormEnhancement(kernel, () => {
        order.push(`enhance:${node}`)
        return () => {}
      })
    })
    const mount = vi.fn(() => {
      node = "remounted"
    })
    const kernel = createKernel(new FakeElement() as unknown as HTMLElement, {
      usesDeclarativeRoot: true,
      hydrate: () => mount(),
      mount,
      initFormActions,
    })
    connect(kernel)
    expect(mount).toHaveBeenCalledOnce()
    expect(initFormActions).toHaveBeenCalledOnce()
    expect(order).toEqual(["initialize:remounted", "enhance:remounted"])
    disconnect(kernel)
  })

  it("aborts lifecycle work before running effect cleanups on disconnect", () => {
    const element = new FakeElement()
    const instanceKernel = kernel()
    instanceKernel.element = element as unknown as HTMLElement
    instanceKernel.flags |= KERNEL_EFFECTS_CONNECTED
    lifecycleSignal(instanceKernel).addEventListener("abort", () => {
      element.setAttribute("data-effect", "aborted")
    })
    runEffect(instanceKernel, 0, null, null, () => () => element.removeAttribute("data-effect"))

    disconnect(instanceKernel)

    expect(element.getAttribute("data-effect")).toBeNull()
    expect(instanceKernel.cold?.effectCleanups).toEqual([undefined])
  })

  it("cancels a queued flush when disconnecting", async () => {
    const update = vi.fn()
    const instanceKernel = kernel({ update })
    instanceKernel.flags |= KERNEL_MOUNTED
    const count = stateAccessor<number>(instanceKernel, "count")
    count.set(0)
    flushSync(instanceKernel)
    update.mockClear()

    count.set(1)
    expect((instanceKernel.flags & KERNEL_FLUSH_SCHEDULED) !== 0).toBe(true)

    disconnect(instanceKernel)
    await Promise.resolve()

    expect((instanceKernel.flags & KERNEL_FLUSH_SCHEDULED) !== 0).toBe(false)
    expect(update).not.toHaveBeenCalled()
  })

  it("batches state updates and invalidates computed values", () => {
    const updates: Array<ReadonlySet<string> | null> = []
    const instanceKernel = kernel({
      update: (_kernel, dirty) => updates.push(dirty),
    })
    instanceKernel.flags |= KERNEL_MOUNTED
    const count = stateAccessor<number>(instanceKernel, "count")
    const doubled = computedAccessor(instanceKernel, "doubled", () => count() * 2)

    instanceKernel.cold!.state!.count = 1
    expect(doubled()).toBe(2)
    count.set(3)
    expect(doubled()).toBe(6)

    flushSync(instanceKernel)
    expect(updates).toHaveLength(1)
    expect(updates[0]).toBe(null)

    markAllDirty(instanceKernel)
    flushSync(instanceKernel)
    expect(updates).toHaveLength(2)
  })

  it("uses the runtime keyed-binding registry for state-driven selector updates", () => {
    const instanceKernel = kernel({
      keyedSelectors: { selected: ["isSelected"] },
    })
    instanceKernel.flags |= KERNEL_MOUNTED
    instanceKernel.dirtyMask = 0
    const selected = stateAccessor<string>(instanceKernel, "selected")
    instanceKernel.cold!.state!.selected = "a"
    const updates: string[] = []
    const updateA = () => {
      updates.push("a")
    }
    const updateB = () => {
      updates.push("b")
    }
    const updateC = () => {
      updates.push("c")
    }
    registerKeyedBinding(instanceKernel, "isSelected", "a", updateA)
    registerKeyedBinding(instanceKernel, "isSelected", "b", updateB)
    registerKeyedBinding(instanceKernel, "isSelected", "c", updateC)

    selected.set("b")
    flushSync(instanceKernel)

    expect(updates).toEqual(["a", "b"])
    expect(instanceKernel.cold?.keyedPending).toBeNull()
    unregisterKeyedBinding(instanceKernel, "isSelected", "a", updateA)
    unregisterKeyedBinding(instanceKernel, "isSelected", "b", updateB)
    unregisterKeyedBinding(instanceKernel, "isSelected", "c", updateC)
    expect(instanceKernel.cold?.keyedBindings?.size ?? 0).toBe(0)
  })

  it("keeps several keyed bindings per key and runs selector changes queued while rendering", () => {
    const updates: string[] = []
    const instanceKernel = kernel({
      keyedSelectors: { selected: ["isSelected"] },
      update: () => {
        // A render that moves the selection queues its rows for the same flush.
        if (instanceKernel.cold?.state?.selected === "a") {
          stateAccessor<string>(instanceKernel, "selected").set("b")
        }
      },
    })
    instanceKernel.flags |= KERNEL_MOUNTED
    instanceKernel.dirtyMask = -1
    const selected = stateAccessor<string>(instanceKernel, "selected")
    instanceKernel.cold!.state!.selected = "a"
    const first = () => updates.push("b1")
    const second = () => updates.push("b2")
    registerKeyedBinding(instanceKernel, "isSelected", "b", first)
    registerKeyedBinding(instanceKernel, "isSelected", "b", second)

    flushSync(instanceKernel)
    expect(updates).toEqual(["b1", "b2"])

    unregisterKeyedBinding(instanceKernel, "isSelected", "b", first)
    selected.set("c")
    flushSync(instanceKernel)
    expect(updates).toEqual(["b1", "b2", "b2"])
    unregisterKeyedBinding(instanceKernel, "isSelected", "b", second)
    expect(instanceKernel.cold?.keyedBindings?.size ?? 0).toBe(0)
  })

  it("matches selector keys by identity and keeps queued changes across a failed flush", () => {
    const updates: string[] = []
    let failing = true
    const instanceKernel = kernel({
      keyedSelectors: { selected: ["isSelected"] },
      update: () => {
        if (failing) throw new Error("render failure")
      },
    })
    instanceKernel.flags |= KERNEL_MOUNTED
    instanceKernel.dirtyMask = 0
    const first = { id: 1 }
    const twin = { id: 1 }
    const selected = stateAccessor<unknown>(instanceKernel, "selected")
    instanceKernel.cold!.state!.selected = null
    registerKeyedBinding(instanceKernel, "isSelected", first, () => updates.push("first"))
    registerKeyedBinding(instanceKernel, "isSelected", twin, () => updates.push("twin"))
    registerKeyedBinding(instanceKernel, "isSelected", Number.NaN, () => updates.push("nan"))
    const reporter = vi.fn()
    vi.stubGlobal("reportError", reporter)

    selected.set(first)
    flushSync(instanceKernel)
    expect(reporter).toHaveBeenCalledOnce()
    expect(updates).toEqual([])

    // The next successful flush still runs the selector change queued before the failure.
    failing = false
    flushSync(instanceKernel)
    expect(updates).toEqual(["first"])

    selected.set(Number.NaN)
    flushSync(instanceKernel)
    expect(updates).toEqual(["first", "first", "nan"])
    vi.unstubAllGlobals()
  })

  it("keeps host update scopes, queued tasks, and failures kernel-owned", async () => {
    const instanceKernel = kernel()
    instanceKernel.flags |= KERNEL_MOUNTED
    const reporter = vi.fn()
    vi.stubGlobal("reportError", reporter)
    const api = hostApi(instanceKernel)()
    const update = api.update()
    const task = vi.fn(() => {
      throw new Error("queued failure")
    })
    api.queueTask(task)

    flushSync(instanceKernel)

    await expect(update).resolves.toBe(instanceKernel.cold?.updateAbort?.signal)
    expect(task).toHaveBeenCalledOnce()
    expect(reporter).toHaveBeenCalledWith(expect.any(Error))
    vi.unstubAllGlobals()
  })

  it("scopes listeners to their latest event run and removes them on disposal", () => {
    const instanceKernel = kernel()
    const target = new EventTarget()
    const signals: AbortSignal[] = []
    const dispose = listen(instanceKernel, target, "change", (_event, signal) => {
      signals.push(signal)
    })

    target.dispatchEvent(new Event("change"))
    target.dispatchEvent(new Event("change"))
    expect(signals).toHaveLength(2)
    expect(signals[0]?.aborted).toBe(true)

    dispose()
    expect(signals[1]?.aborted).toBe(true)
    target.dispatchEvent(new Event("change"))
    expect(signals).toHaveLength(2)
  })

  it("installs one-parameter handlers without per-invocation controllers", () => {
    const instanceKernel = kernel()
    const target = new EventTarget()
    const handler = vi.fn((_event: Event) => undefined)
    const dispose = listen(instanceKernel, target, "change", handler)

    target.dispatchEvent(new Event("change"))
    target.dispatchEvent(new Event("change"))
    expect(handler).toHaveBeenCalledTimes(2)
    expect(handler.mock.calls[0]).toHaveLength(1)
    expect(instanceKernel.cold).toBeNull()

    disconnect(instanceKernel)
    target.dispatchEvent(new Event("change"))
    expect(handler).toHaveBeenCalledTimes(3)
    dispose()
    target.dispatchEvent(new Event("change"))
    expect(handler).toHaveBeenCalledTimes(3)
  })

  it("aborts the latest invocation signal on disconnect with an AbortError reason", () => {
    const instanceKernel = kernel()
    const target = new EventTarget()
    const signals: AbortSignal[] = []
    listen(instanceKernel, target, "change", (_event, signal) => {
      signals.push(signal)
    })

    target.dispatchEvent(new Event("change"))
    expect(instanceKernel.cold?.eventAbortControllers?.size).toBe(1)
    target.dispatchEvent(new Event("change"))
    expect(instanceKernel.cold?.eventAbortControllers?.size).toBe(1)
    disconnect(instanceKernel)

    expect(signals.map((signal) => signal.aborted)).toEqual([true, true])
    const reason: unknown = signals[1]?.reason
    expect(reason).toBeInstanceOf(DOMException)
    expect((reason as DOMException).name).toBe("AbortError")
    expect(instanceKernel.cold?.eventAbortControllers).toBeNull()
  })

  it("creates lifecycle and update controllers only when a signal is requested", async () => {
    const update = vi.fn()
    const instanceKernel = kernel({ update })
    expect(instanceKernel.cold).toBeNull()

    connect(instanceKernel)
    flushSync(instanceKernel)
    disconnect(instanceKernel)
    expect(update).toHaveBeenCalledTimes(2)
    // A disconnect without a requested signal never allocates cold state.
    expect(instanceKernel.cold).toBeNull()
    expect(kernel().cold).toBeNull()

    connect(instanceKernel)
    const api = hostApi(instanceKernel)
    const firstSignal = api().signal
    expect(api().signal).toBe(firstSignal)
    const updated = api().update()
    flushSync(instanceKernel)
    const updateSignal = await updated
    expect(updateSignal.aborted).toBe(false)
    flushSync(instanceKernel)
    expect(updateSignal.aborted).toBe(true)
    expect(instanceKernel.cold?.updateAbort).toBeNull()

    disconnect(instanceKernel)
    expect(firstSignal.aborted).toBe(true)
    expect((firstSignal.reason as DOMException).name).toBe("AbortError")
    // Read while disconnected, the signal is already aborted.
    expect(api().signal).toBe(firstSignal)

    connect(instanceKernel)
    const nextSignal = api().signal
    expect(nextSignal).not.toBe(firstSignal)
    expect(nextSignal.aborted).toBe(false)
  })

  it("returns an aborted host signal while disconnected and a live one after reconnecting", () => {
    const first = kernel()
    const second = kernel()
    connect(first)
    connect(second)
    disconnect(first)
    disconnect(second)

    const signal = hostApi(first)().signal
    expect(signal.aborted).toBe(true)
    expect((signal.reason as DOMException).name).toBe("AbortError")
    expect(hostApi(second)().signal).toBe(signal)

    connect(first)
    const live = hostApi(first)().signal
    expect(live.aborted).toBe(false)
    expect(hostApi(second)().signal.aborted).toBe(true)
    disconnect(first)
    expect(live.aborted).toBe(true)
  })

  it("resolves pending host updates with an aborted signal on disconnect", async () => {
    const instanceKernel = kernel()
    connect(instanceKernel)
    const pending = hostApi(instanceKernel)().update()
    disconnect(instanceKernel)

    const signal = await pending
    expect(signal.aborted).toBe(true)
    expect(instanceKernel.cold?.pendingUpdateResolvers).toBeNull()
    expect(instanceKernel.cold?.updateAbort).toBeNull()
  })

  it("lets effect cleanups observe an aborted host signal on disconnect", () => {
    const instanceKernel = kernel()
    connect(instanceKernel)
    const observed: boolean[] = []
    runEffect(instanceKernel, 0, null, null, () => () => {
      observed.push(hostApi(instanceKernel)().signal.aborted)
    })

    disconnect(instanceKernel)
    expect(observed).toEqual([true])
    expect(hostApi(instanceKernel)().signal.aborted).toBe(true)
    connect(instanceKernel)
    expect(hostApi(instanceKernel)().signal.aborted).toBe(false)
  })

  it("derives the host id lazily on its first read", () => {
    const element = new FakeElement()
    const getRootNode = vi.spyOn(element, "getRootNode")
    const lazy = createKernel(element as unknown as HTMLElement, { shadow: false })
    const host = hostApi(lazy)

    // Before the first connection only the id attribute is known.
    expect(host().id).toBe("")
    connect(lazy)
    // Connecting and reading other host fields never scan the root.
    void host().signal
    void host().element
    expect(getRootNode).not.toHaveBeenCalled()
    expect(lazy.cold?.hostId ?? "").toBe("")

    expect(host().id).toBe("x-kernel-1")
    expect(host().id).toBe("x-kernel-1")
    expect(getRootNode).toHaveBeenCalledOnce()

    // A detached host has no root order to read; the id stays open until the
    // host is connected again.
    disconnect(lazy)
    const detached = createKernel(new FakeElement() as unknown as HTMLElement, { shadow: false })
    connect(detached)
    disconnect(detached)
    expect(hostApi(detached)().id).toBe("")
    expect(detached.cold?.hostId ?? "").toBe("")
    connect(detached)
    expect(hostApi(detached)().id).toBe("x-kernel-1")

    const named = new FakeElement()
    named.id = "own"
    const withAttribute = createKernel(named as unknown as HTMLElement, { shadow: false })
    expect(hostApi(withAttribute)().id).toBe("own")

    const unread = new FakeElement()
    unread.getRootNode = () => {
      throw new Error("the root-local order must not be read")
    }
    const withoutId = createKernel(unread as unknown as HTMLElement, {
      shadow: false,
      hostId: false,
    })
    connect(withoutId)
    expect(withoutId.cold).toBeNull()
  })

  it("connects many hosts in one root without an order scan per host", () => {
    const hosts = Array.from({ length: 50 }, () => new FakeElement())
    let scans = 0
    for (const host of hosts) {
      host.getRootNode = () => {
        scans += 1
        return { querySelectorAll: () => hosts } as unknown as Node
      }
    }
    const kernels = hosts.map((host) =>
      createKernel(host as unknown as HTMLElement, { shadow: false }),
    )
    for (const instance of kernels) connect(instance)
    expect(scans).toBe(0)
    expect(hostApi(kernels[2]!)().id).toBe("x-kernel-3")
    expect(scans).toBe(1)
  })

  it("never hands out an order-derived id that another host in the root holds", () => {
    const hosts = Array.from({ length: 3 }, () => new FakeElement())
    let present = [...hosts]
    const root = { querySelectorAll: () => present } as unknown as Node
    for (const host of hosts) host.getRootNode = () => root
    const [first, second, third] = hosts.map((host) =>
      createKernel(host as unknown as HTMLElement, { shadow: false }),
    )
    for (const instance of [first!, second!, third!]) connect(instance)

    expect(hostApi(second!)().id).toBe("x-kernel-2")
    // The first host leaves, so the third now sits at position 2.
    present = present.filter((host) => host !== hosts[0])
    hosts[0]!.getRootNode = () => hosts[0] as unknown as Node
    disconnect(first!)
    expect(hostApi(third!)().id).toBe("x-kernel-3")
    expect(hostApi(second!)().id).toBe("x-kernel-2")
  })

  it("keeps ids unique when a sibling is removed and others are appended or prepended", () => {
    let present: FakeElement[] = []
    const root = { querySelectorAll: () => present } as unknown as Node
    const add = (where: "append" | "prepend") => {
      const element = new FakeElement()
      element.getRootNode = () => root
      present = where === "append" ? [...present, element] : [element, ...present]
      const instance = createKernel(element as unknown as HTMLElement, { shadow: false })
      connect(instance)
      return { element, instance }
    }
    const hosts = [add("append"), add("append"), add("append")]
    const ids = hosts.map(({ instance }) => hostApi(instance)().id)
    expect(ids).toEqual(["x-kernel-1", "x-kernel-2", "x-kernel-3"])

    // #345: removing the first host and appending one put two hosts at index 2.
    const removed = hosts.shift()!
    present = present.filter((element) => element !== removed.element)
    removed.element.getRootNode = () => removed.element as unknown as Node
    disconnect(removed.instance)
    hosts.push(add("append"), add("prepend"))
    const live = hosts.map(({ instance }) => hostApi(instance)().id)
    expect(new Set(live).size).toBe(live.length)
    expect(live).not.toContain("x-kernel-1")
    // Ids already read stay with their instance.
    expect(live.slice(0, 2)).toEqual(["x-kernel-2", "x-kernel-3"])
  })

  it("skips an order-derived id that an element in the root carries as its id", () => {
    const hosts = Array.from({ length: 2 }, () => new FakeElement())
    const named = new FakeElement()
    named.id = "x-kernel-2"
    const root = {
      querySelectorAll: () => [named, ...hosts],
      getElementById: (id: string) => (id === named.id ? named : null),
    } as unknown as Node
    for (const host of hosts) host.getRootNode = () => root
    const ids = hosts.map((host) => {
      const instance = createKernel(host as unknown as HTMLElement, { shadow: false })
      connect(instance)
      return hostApi(instance)().id
    })
    expect(new Set([named.id, ...ids]).size).toBe(3)
  })

  describe("with hosts that already have an id", () => {
    type Host = { element: FakeElement; instance: Kernel }
    /** A root whose hosts connect and disconnect like in a document. */
    function hostRoot() {
      let hosts: Host[] = []
      const node = {
        querySelectorAll: () => hosts.map(({ element }) => element),
      } as unknown as Node
      return {
        add(host = createHost(), at = hosts.length) {
          hosts = hosts.toSpliced(at, 0, host)
          host.element.getRootNode = () => node
          connect(host.instance)
          return host
        },
        /** Adds hosts with one insertion. All are in the DOM before the first one connects. */
        addTogether(...added: Host[]) {
          hosts = [...hosts, ...added]
          for (const host of added) host.element.getRootNode = () => node
          for (const host of added) {
            connect(host.instance)
            void hostApi(host.instance)().id
          }
        },
        remove(host: Host) {
          hosts = hosts.filter((other) => other !== host)
          host.element.getRootNode = () => host.element as unknown as Node
          disconnect(host.instance)
          return host
        },
        first: () => hosts[0]!,
        ids: () => hosts.map(({ instance }) => hostApi(instance)().id),
      }
    }
    function createHost(id = ""): Host {
      const element = new FakeElement()
      element.id = id
      const instance = createKernel(element as unknown as HTMLElement, { shadow: false })
      ;(element as unknown as { [K]: Kernel })[K] = instance
      return { element, instance }
    }

    it("numbers later hosts around one that moved in from another root", () => {
      const from = hostRoot()
      const to = hostRoot()
      const moving = [from.add(), from.add()][1]!
      from.ids()
      to.add()
      to.ids()

      to.add(from.remove(moving))
      to.add()
      expect(to.ids().slice(0, 2)).toEqual(["x-kernel-1", "x-kernel-2"])
      expect(new Set(to.ids()).size).toBe(3)
    })

    it("numbers the first hosts around one that moved in from another root", () => {
      const from = hostRoot()
      const to = hostRoot()
      const moving = from.add()
      from.ids()

      to.add(from.remove(moving))
      to.add(undefined, 0)
      to.add()
      expect(new Set(to.ids()).size).toBe(3)
    })

    it("leaves the number of an unread host alone when another one brings it along", () => {
      const from = hostRoot()
      const to = hostRoot()
      const moving = [from.add(), from.add()][1]!
      from.ids()
      const first = to.add()
      to.add()
      // This numbers both hosts, but only the first one has its id now.
      expect(hostApi(first.instance)().id).toBe("x-kernel-1")

      to.add(from.remove(moving))
      expect(new Set(to.ids()).size).toBe(3)
    })

    it("respects the id that an unread host got while it was in another root", () => {
      const root = hostRoot()
      const other = hostRoot()
      for (let index = 0; index < 3; index += 1) other.add()
      other.ids()
      const first = root.add()
      const traveler = root.add()
      const unread = root.add()
      expect(hostApi(first.instance)().id).toBe("x-kernel-1")

      other.add(root.remove(traveler))
      other.ids()
      root.add(other.remove(traveler))
      root.remove(unread)
      root.add()
      expect(new Set(root.ids()).size).toBe(3)
    })

    it("sees the id of a host that arrives in the same insertion", () => {
      const from = hostRoot()
      const moving = [from.add(), from.add(), from.add()][2]!
      from.ids()
      const to = hostRoot()
      to.add()
      to.add()
      to.ids()

      to.addTogether(createHost(), from.remove(moving))
      expect(new Set(to.ids()).size).toBe(4)

      // Also when that insertion brings the first hosts of a root.
      const fresh = hostRoot()
      fresh.addTogether(createHost(), from.remove(from.first()))
      expect(new Set(fresh.ids()).size).toBe(2)
    })

    it.each([false, true])(
      "reserves an id attribute for a host that leaves (numbered before: %s)",
      (isNumbered) => {
        const root = hostRoot()
        if (isNumbered) {
          const first = root.add()
          const unread = root.add()
          void hostApi(first.instance)().id
          root.remove(unread)
        }
        const named = root.add(createHost("x-kernel-3"))
        void hostApi(named.instance)().id
        root.remove(named)
        while (root.ids().length < 5) root.add()
        root.add(named)
        expect(new Set(root.ids()).size).toBe(6)
      },
    )

    it("keeps counting next to an id attribute with a huge number", () => {
      const root = hostRoot()
      root.add(createHost(`x-kernel-${Number.MAX_SAFE_INTEGER}`))
      for (let index = 0; index < 3; index += 1) root.add()
      root.ids()
      for (let index = 0; index < 3; index += 1) root.add()
      expect(new Set(root.ids()).size).toBe(7)
    })

    it("does not reuse the id attribute of a host that is away for a moment", () => {
      const root = hostRoot()
      root.add()
      const named = root.add(createHost("x-kernel-3"))
      root.ids()

      root.remove(named)
      root.add()
      root.ids()
      root.add(named)
      expect(new Set(root.ids()).size).toBe(3)
    })
  })

  it("reads the order from a document with a form named like its methods", () => {
    const element = new FakeElement()
    class NamedDocument {
      get [Symbol.toStringTag]() {
        return "HTMLDocument"
      }
      querySelectorAll() {
        return [element]
      }
      getElementById() {
        return null
      }
    }
    const root = Object.assign(new NamedDocument(), {
      querySelectorAll: { localName: "form" },
      getElementById: { localName: "form" },
    })
    element.getRootNode = () => root as unknown as Node
    const instance = createKernel(element as unknown as HTMLElement, { shadow: false })
    connect(instance)
    expect(hostApi(instance)().id).toBe("x-kernel-1")
  })

  it("scans a root once, however many hosts leave and arrive", () => {
    let present: FakeElement[] = []
    let scans = 0
    const root = {
      querySelectorAll: () => {
        scans += 1
        return present
      },
    } as unknown as Node
    const ids = new Set<string>()
    for (let round = 0; round < 3; round += 1) {
      // A list that is cleared and rendered again: 50 new hosts each time.
      present = Array.from({ length: 50 }, () => new FakeElement())
      const kernels = present.map((element) => {
        element.getRootNode = () => root
        return createKernel(element as unknown as HTMLElement, { shadow: false })
      })
      for (const instance of kernels) connect(instance)
      for (const instance of kernels) ids.add(hostApi(instance)().id)
      for (const instance of kernels) disconnect(instance)
    }
    expect(ids.size).toBe(150)
    expect(scans).toBe(1)
  })

  it("keeps a detached host's id reserved for when it reconnects", () => {
    const hosts = Array.from({ length: 2 }, () => new FakeElement())
    let present: FakeElement[] = [hosts[0]!]
    const root = { querySelectorAll: () => present } as unknown as Node
    const [leaving, arriving] = hosts.map((host) =>
      createKernel(host as unknown as HTMLElement, { shadow: false }),
    )
    hosts[0]!.getRootNode = () => root
    connect(leaving!)
    expect(hostApi(leaving!)().id).toBe("x-kernel-1")

    // The first host is detached; another takes its position meanwhile.
    present = [hosts[1]!]
    hosts[0]!.getRootNode = () => hosts[0] as unknown as Node
    disconnect(leaving!)
    hosts[1]!.getRootNode = () => root
    connect(arriving!)
    expect(hostApi(arriving!)().id).not.toBe("x-kernel-1")

    present = [hosts[0]!, hosts[1]!]
    hosts[0]!.getRootNode = () => root
    connect(leaving!)
    expect(hostApi(leaving!)().id).toBe("x-kernel-1")
  })

  it("shares the element's prop and state records with the kernel", () => {
    const props = { label: "a" }
    const state = { count: 1 }
    const instanceKernel = createKernel(
      new FakeElement() as unknown as HTMLElement,
      { shadow: false, defaults: { label: "" } },
      props,
      state,
    )
    expect(instanceKernel.props).toBe(props)
    expect(instanceKernel.cold?.state).toBe(state)
    expect(instanceKernel.cold?.computed).toBeUndefined()
    expect(kernel({ defaults: { label: "x" } }).props).toEqual({ label: "x" })
  })

  it("aborts invocation signals on the next run and on disposal, also after a reconnect", () => {
    const instanceKernel = kernel()
    const target = new EventTarget()
    const signals: AbortSignal[] = []
    const dispose = listen(instanceKernel, target, "change", (_event, signal) => {
      signals.push(signal)
    })

    target.dispatchEvent(new Event("change"))
    target.dispatchEvent(new Event("change"))
    expect(signals.map((signal) => signal.aborted)).toEqual([true, false])

    disconnect(instanceKernel)
    connect(instanceKernel)
    target.dispatchEvent(new Event("change"))
    expect(signals.map((signal) => signal.aborted)).toEqual([true, true, false])
    expect(instanceKernel.cold?.eventAbortControllers?.size).toBe(1)

    dispose()
    expect(signals[2]?.aborted).toBe(true)
    expect(instanceKernel.cold?.eventAbortControllers?.size).toBe(0)
    target.dispatchEvent(new Event("change"))
    expect(signals).toHaveLength(3)
  })

  it("lets update-scope abort listeners observe an aborted host signal on disconnect", async () => {
    const instanceKernel = kernel()
    connect(instanceKernel)
    const host = hostApi(instanceKernel)
    const pending = host().update()
    flushSync(instanceKernel)
    const updateSignal = await pending
    const observed: boolean[] = []
    updateSignal.addEventListener("abort", () => {
      observed.push(host().signal.aborted)
    })

    disconnect(instanceKernel)
    expect(observed).toEqual([true])
    expect(host().signal.aborted).toBe(true)
    connect(instanceKernel)
    expect(host().signal.aborted).toBe(false)
  })

  it("keeps the latest update signal live until the next pass or a disconnect", async () => {
    const instanceKernel = kernel()
    connect(instanceKernel)
    const host = hostApi(instanceKernel)
    const first = host().update()
    const second = host().update()
    flushSync(instanceKernel)
    const [firstSignal, secondSignal] = await Promise.all([first, second])

    expect(firstSignal).toBe(secondSignal)
    expect(firstSignal.aborted).toBe(false)
    disconnect(instanceKernel)
    expect(firstSignal.aborted).toBe(true)
    expect((firstSignal.reason as DOMException).name).toBe("AbortError")
  })

  it("resolves updates and drops tasks queued while a pass disconnects its host", async () => {
    let host!: ReturnType<typeof hostApi>
    const order: string[] = []
    const instanceKernel = kernel({
      update: () => {
        host().queueTask(() => order.push("task"))
        disconnect(instanceKernel)
      },
    })
    host = hostApi(instanceKernel)
    connect(instanceKernel)
    const pending = host().update()
    flushSync(instanceKernel)

    const signal = await pending
    expect(signal.aborted).toBe(true)
    expect(order).toEqual([])
    expect(instanceKernel.cold?.queuedHostTasks).toBeNull()
  })

  it("runs host tasks queued during an update pass in the same pass", () => {
    let host!: ReturnType<typeof hostApi>
    const order: string[] = []
    const instanceKernel = kernel({
      update: () => {
        order.push("update")
        if (order.length === 1) host().queueTask(() => order.push("task"))
      },
    })
    host = hostApi(instanceKernel)
    connect(instanceKernel)

    expect(order).toEqual(["update", "task"])
    expect(instanceKernel.cold?.queuedHostTasks).toBeNull()
  })

  it("runs dependency-gated effects and replaces their cleanup", () => {
    const instanceKernel = kernel()
    connect(instanceKernel)
    const calls: string[] = []

    runEffect(instanceKernel, 0, new Set(["count"]), ["count"], () => {
      calls.push("first")
      return () => calls.push("cleanup-first")
    })
    runEffect(instanceKernel, 0, new Set(["label"]), ["count"], () => {
      calls.push("skipped")
    })
    runEffect(instanceKernel, 0, null, ["count"], () => {
      calls.push("second")
      return () => calls.push("cleanup-second")
    })

    expect(calls).toEqual(["first", "cleanup-first", "second"])
    disconnect(instanceKernel)
    expect(calls).toEqual(["first", "cleanup-first", "second", "cleanup-second"])
  })

  it("isolates a throwing effect from the effects after it", () => {
    const reporter = vi.fn()
    vi.stubGlobal("reportError", reporter)
    try {
      const calls: string[] = []
      let fail = false
      const instanceKernel = kernel({
        effects: (owner, dirty) => {
          runEffect(owner, 0, dirty, ["n"], () => {
            if (fail) throw new Error("boom")
            calls.push("A")
          })
          runEffect(owner, 1, dirty, ["other"], () => {
            calls.push("B")
            return () => calls.push("cleanup B")
          })
        },
      })
      connect(instanceKernel)
      expect(calls).toEqual(["A", "B"])

      fail = true
      markDirty(instanceKernel, "n")
      flushSync(instanceKernel)
      expect(reporter).toHaveBeenCalledOnce()
      // An effect error does not force the next pass into a full update.
      expect(instanceKernel.dirtyMask).toBe(0)

      markDirty(instanceKernel, "other")
      flushSync(instanceKernel)
      expect(calls).toEqual(["A", "B", "cleanup B", "B"])
      expect(reporter).toHaveBeenCalledOnce()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it("stops and reports an effect that keeps writing its own dependency", async () => {
    const reporter = vi.fn()
    vi.stubGlobal("reportError", reporter)
    try {
      let runs = 0
      const instanceKernel = kernel({
        effects: (owner, dirty) => {
          runEffect(owner, 0, dirty, ["n"], () => {
            runs += 1
            // Ends the loop if the limit regresses, so the test fails instead of hanging.
            if (runs > 500) return
            const n = stateAccessor<number>(owner, "n")
            n.set((n() ?? 0) + 1)
          })
        },
      })
      connect(instanceKernel)
      try {
        for (let turn = 0; turn < 200; turn += 1) await Promise.resolve()

        expect(reporter).toHaveBeenCalledOnce()
        expect(String(reporter.mock.calls[0]?.[0])).toMatch(/effect update loop/)
        expect((instanceKernel.flags & KERNEL_FLUSH_SCHEDULED) !== 0).toBe(false)
        const settledRuns = runs
        expect(settledRuns).toBeLessThanOrEqual(102)
        for (let turn = 0; turn < 10; turn += 1) await Promise.resolve()
        expect(runs).toBe(settledRuns)
      } finally {
        // Without the limit the loop would keep spinning past a failed test.
        disconnect(instanceKernel)
      }
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it("lets an effect cascade settle and resets the limit once it does", async () => {
    const reporter = vi.fn()
    vi.stubGlobal("reportError", reporter)
    try {
      let target = 90
      const instanceKernel = kernel({
        effects: (owner, dirty) => {
          runEffect(owner, 0, dirty, ["n"], () => {
            const n = stateAccessor<number>(owner, "n")
            if ((n() ?? 0) < target) n.set((n() ?? 0) + 1)
          })
        },
      })
      connect(instanceKernel)
      for (let turn = 0; turn < 120; turn += 1) await Promise.resolve()
      expect(instanceKernel.cold?.state?.n).toBe(90)

      // A second cascade later gets the full budget again.
      target = 180
      markDirty(instanceKernel, "n")
      flushSync(instanceKernel)
      for (let turn = 0; turn < 120; turn += 1) await Promise.resolve()
      expect(instanceKernel.cold?.state?.n).toBe(180)
      expect(reporter).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it("does not count synchronous prop flushes as an effect loop", async () => {
    const reporter = vi.fn()
    vi.stubGlobal("reportError", reporter)
    try {
      // A one-step effect mirrors a prop into state.
      const instanceKernel = kernel({
        effects: (owner, dirty) => {
          runEffect(owner, 0, dirty, ["count"], () => {
            stateAccessor<unknown>(owner, "seen").set(owner.props.count)
          })
        },
      })
      connect(instanceKernel)
      for (let count = 1; count <= 150; count += 1) {
        instanceKernel.props.count = count
        markDirty(instanceKernel, "count")
        flushSync(instanceKernel)
      }
      await Promise.resolve()
      expect(reporter).not.toHaveBeenCalled()
      expect(instanceKernel.cold?.state?.seen).toBe(150)
      expect((instanceKernel.flags & KERNEL_FLUSH_SCHEDULED) !== 0).toBe(false)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it("does not keep counting turns that a parent's flushSync cancelled", async () => {
    const reporter = vi.fn()
    vi.stubGlobal("reportError", reporter)
    try {
      // A one-step effect: writing `a` writes `b` once.
      const instanceKernel = kernel({
        effects: (owner, dirty) => {
          runEffect(owner, 0, dirty, ["a"], () => {
            stateAccessor<unknown>(owner, "b").set(owner.cold?.state?.a)
          })
        },
      })
      connect(instanceKernel)
      for (let interaction = 1; interaction <= 150; interaction += 1) {
        stateAccessor<number>(instanceKernel, "a").set(interaction)
        // The turn for `a` runs and schedules one for `b`...
        await Promise.resolve()
        // ...which a parent's update pass flushes synchronously first.
        flushSync(instanceKernel)
        for (let turn = 0; turn < 3; turn += 1) await Promise.resolve()
      }
      expect(reporter).not.toHaveBeenCalled()
      expect(instanceKernel.cold?.state?.b).toBe(150)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it("stops an effect loop that goes through a queued host task", async () => {
    const reporter = vi.fn()
    vi.stubGlobal("reportError", reporter)
    try {
      let runs = 0
      const instanceKernel = kernel({
        effects: (owner, dirty) => {
          runEffect(owner, 0, dirty, ["n"], () => {
            runs += 1
            // Ends the loop if the limit regresses, so the test fails instead of hanging.
            if (runs > 500) return
            const n = stateAccessor<number>(owner, "n")
            hostApi(owner)().queueTask(() => n.set((n() ?? 0) + 1))
          })
        },
      })
      connect(instanceKernel)
      try {
        for (let turn = 0; turn < 300; turn += 1) await Promise.resolve()
        expect(reporter).toHaveBeenCalled()
        const settledRuns = runs
        for (let turn = 0; turn < 10; turn += 1) await Promise.resolve()
        expect(runs).toBe(settledRuns)
        expect((instanceKernel.flags & KERNEL_FLUSH_SCHEDULED) !== 0).toBe(false)
      } finally {
        disconnect(instanceKernel)
      }
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it("stops an effect loop that flushes synchronously before writing", async () => {
    const reporter = vi.fn()
    vi.stubGlobal("reportError", reporter)
    try {
      let runs = 0
      const instanceKernel = kernel({
        effects: (owner, dirty) => {
          runEffect(owner, 0, dirty, ["n"], () => {
            runs += 1
            // Ends the loop if the limit regresses, so the test fails instead of hanging.
            if (runs > 500) return
            const n = stateAccessor<number>(owner, "n")
            const value = n() ?? 0
            hostApi(owner)().flushSync()
            n.set(value + 1)
          })
        },
      })
      connect(instanceKernel)
      try {
        for (let turn = 0; turn < 300; turn += 1) await Promise.resolve()
        expect(reporter).toHaveBeenCalled()
        const settledRuns = runs
        for (let turn = 0; turn < 10; turn += 1) await Promise.resolve()
        expect(runs).toBe(settledRuns)
      } finally {
        disconnect(instanceKernel)
      }
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it("stops an effect loop that cancels its own pending turn with flushSync", async () => {
    const reporter = vi.fn()
    vi.stubGlobal("reportError", reporter)
    try {
      let runs = 0
      const instanceKernel = kernel({
        effects: (owner, dirty) => {
          runEffect(owner, 0, dirty, ["n"], () => {
            runs += 1
            // Ends the loop if the limit regresses, so the test fails instead of hanging.
            if (runs > 500) return
            const n = stateAccessor<number>(owner, "n")
            const m = stateAccessor<number>(owner, "m")
            // Another write schedules a turn, which the nested flush cancels.
            m.set((m() ?? 0) + 1)
            hostApi(owner)().flushSync()
            n.set((n() ?? 0) + 1)
          })
        },
      })
      connect(instanceKernel)
      try {
        for (let turn = 0; turn < 400; turn += 1) await Promise.resolve()
        expect(reporter).toHaveBeenCalled()
        const settledRuns = runs
        for (let turn = 0; turn < 10; turn += 1) await Promise.resolve()
        expect(runs).toBe(settledRuns)
      } finally {
        disconnect(instanceKernel)
      }
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it("removes the attribute when an adopted prop reflects an undefined default", () => {
    class LazyElement extends FakeElement {}
    const spec: Parameters<typeof createKernel>[1] = {
      shadow: false,
      defaults: { label: undefined },
      props: {
        label: {
          attribute: "label",
          coerce: (value) => (value == null ? "" : String(value)),
          reflect: true,
        },
      },
    }
    defineProps(LazyElement as unknown as CustomElementConstructor, spec)
    const element = new LazyElement() as unknown as Record<string, unknown> & FakeElement
    element.setAttribute("label", "old")
    Object.defineProperty(element, "label", { value: null, writable: true, configurable: true })
    const instanceKernel = createKernel(element as unknown as HTMLElement, spec)
    ;(element as unknown as { [K]: Kernel })[K] = instanceKernel
    connect(instanceKernel)
    expect(element.hasAttribute("label")).toBe(false)
  })

  it("skips effects after a mid-pass disconnect and cleans up the disconnecting effect", () => {
    const calls: string[] = []
    let remove = false
    const instanceKernel = kernel({
      effects: (owner, dirty) => {
        runEffect(owner, 0, dirty, null, () => {
          calls.push("A")
          if (remove) disconnect(owner)
          return () => calls.push("cleanup A")
        })
        runEffect(owner, 1, dirty, null, () => {
          calls.push("B")
          return () => calls.push("cleanup B")
        })
      },
    })
    connect(instanceKernel)
    expect(calls).toEqual(["A", "B"])

    calls.length = 0
    remove = true
    markAllDirty(instanceKernel)
    flushSync(instanceKernel)
    expect(calls).toEqual(["cleanup A", "A", "cleanup B", "cleanup A"])
    expect(instanceKernel.cold?.effectCleanups?.every((cleanup) => cleanup === undefined)).toBe(
      true,
    )
  })

  it("does not rerun an effect whose previous cleanup disconnected the host", () => {
    const calls: string[] = []
    let remove = false
    const instanceKernel = kernel({
      effects: (owner, dirty) => {
        runEffect(owner, 0, dirty, null, () => {
          calls.push("run")
          return () => {
            calls.push("cleanup")
            if (remove) disconnect(owner)
          }
        })
      },
    })
    connect(instanceKernel)
    remove = true
    markAllDirty(instanceKernel)
    flushSync(instanceKernel)
    expect(calls).toEqual(["run", "cleanup"])
    expect(instanceKernel.cold?.effectCleanups?.[0]).toBeUndefined()
  })

  it("keeps the newer cleanup when an effect reconnects its host", () => {
    const calls: string[] = []
    let runs = 0
    let move = false
    const instanceKernel = kernel({
      effects: (owner, dirty) => {
        runEffect(owner, 0, dirty, null, () => {
          const run = ++runs
          calls.push("run " + run)
          if (move) {
            move = false
            disconnect(owner)
            connect(owner)
          }
          return () => calls.push("cleanup " + run)
        })
      },
    })
    connect(instanceKernel)
    move = true
    markAllDirty(instanceKernel)
    flushSync(instanceKernel)
    disconnect(instanceKernel)
    // Every run is cleaned up exactly once; the stale outer run right away.
    expect(calls).toEqual(["run 1", "cleanup 1", "run 2", "run 3", "cleanup 2", "cleanup 3"])
  })

  it("stops a stale effect pass after an effect reconnects its host", () => {
    const calls: string[] = []
    let move = false
    let pass = 0
    const instanceKernel = kernel({
      effects: (owner, dirty) => {
        const current = ++pass
        runEffect(owner, 0, dirty, null, () => {
          calls.push(`A${current}`)
          if (move) {
            move = false
            disconnect(owner)
            connect(owner)
          }
          // The reconnect's nested run returns no cleanup.
          if (current !== 3) return () => calls.push(`cleanup A${current}`)
        })
        runEffect(owner, 1, dirty, null, () => {
          calls.push(`B${current}`)
          return () => calls.push(`cleanup B${current}`)
        })
      },
    })
    connect(instanceKernel)
    calls.length = 0
    move = true
    markAllDirty(instanceKernel)
    flushSync(instanceKernel)
    // Pass 2 reconnects; pass 3 is the reconnect's. Pass 2 runs nothing after
    // A and releases A's stale cleanup, and pass 3's B cleanup survives.
    expect(calls).toEqual(["cleanup A1", "A2", "cleanup B1", "A3", "B3", "cleanup A2"])
    expect(instanceKernel.cold?.effectCleanups?.[0]).toBeUndefined()

    calls.length = 0
    disconnect(instanceKernel)
    expect(calls).toEqual(["cleanup B3"])
  })

  it("keeps a connection made from a disconnected callback or a cleanup", () => {
    const calls: string[] = []
    let reconnectFrom = ""
    const instanceKernel: Kernel = kernel({
      disconnected: () => {
        if (reconnectFrom !== "callback") return
        reconnectFrom = ""
        connect(instanceKernel)
      },
      effects: (owner, dirty) => {
        runEffect(owner, 0, dirty, null, () => () => {
          calls.push("cleanup A")
          if (reconnectFrom !== "cleanup") return
          reconnectFrom = ""
          connect(owner)
        })
        runEffect(owner, 1, dirty, null, () => {
          calls.push("B")
          return () => calls.push("cleanup B")
        })
      },
    })
    connect(instanceKernel)

    // A reconnect from the callback ends the old connection's signal, skips
    // the rest of the teardown and reruns every effect.
    const signal = hostApi(instanceKernel)().signal
    for (const source of ["callback", "cleanup"]) {
      calls.length = 0
      reconnectFrom = source
      disconnect(instanceKernel)
      if (source === "callback") {
        expect(signal.aborted).toBe(true)
        expect(calls).toEqual(["cleanup A", "cleanup B", "B"])
      }
      expect((instanceKernel.flags & KERNEL_EFFECTS_CONNECTED) !== 0).toBe(true)
      expect(hostApi(instanceKernel)().signal.aborted).toBe(false)
      expect(calls.at(-1)).toBe("B")
      expect(
        instanceKernel.cold?.effectCleanups?.every((cleanup) => typeof cleanup === "function"),
      ).toBe(true)
    }
  })

  it("keeps a connection made from an abort listener during teardown", () => {
    let host!: ReturnType<typeof hostApi>
    let reconnect = false
    const instanceKernel: Kernel = kernel({
      effects: (owner, dirty) => {
        runEffect(owner, 0, dirty, null, () => {
          host().signal.addEventListener("abort", () => {
            if (!reconnect) return
            reconnect = false
            connect(instanceKernel)
          })
        })
      },
    })
    host = hostApi(instanceKernel)
    connect(instanceKernel)
    const pending = host().update()
    reconnect = true
    disconnect(instanceKernel)
    expect((instanceKernel.flags & KERNEL_EFFECTS_CONNECTED) !== 0).toBe(true)
    expect(host().signal.aborted).toBe(false)
    // The reconnect's flush resolved the update; the outer teardown left it alone.
    return expect(pending.then((signal) => signal.aborted)).resolves.toBe(false)
  })

  it("does not start effects when mounting disconnected the host", () => {
    const effect = vi.fn()
    const instanceKernel: Kernel = kernel({
      mount: () => disconnect(instanceKernel),
      effects: (owner, dirty) => runEffect(owner, 0, dirty, null, effect),
    })
    connect(instanceKernel)
    expect(instanceKernel.mounted).toBe(true)
    expect((instanceKernel.flags & KERNEL_EFFECTS_CONNECTED) !== 0).toBe(false)
    expect(effect).not.toHaveBeenCalled()

    connect(instanceKernel)
    expect(effect).toHaveBeenCalledOnce()
  })

  it("does not keep connection-scoped listeners of a host reinserted while disconnecting", () => {
    const target = new EventTarget()
    const handler = vi.fn()
    let reinsert = false
    let host!: ReturnType<typeof hostApi>
    const instanceKernel: Kernel = kernel({
      // A fresh listener per connection, as an authored callback would add.
      connected: () =>
        target.addEventListener("resize", () => handler(), { signal: host().signal }),
      disconnected: () => {
        if (reinsert) connect(instanceKernel)
      },
    })
    host = hostApi(instanceKernel)
    connect(instanceKernel)
    reinsert = true
    disconnect(instanceKernel)
    disconnect(instanceKernel)
    reinsert = false
    target.dispatchEvent(new Event("resize"))
    expect(handler).toHaveBeenCalledOnce()
  })

  it("stays disconnected when an old abort listener removes a host reinserted while disconnecting", () => {
    const target = new EventTarget()
    const handler = vi.fn()
    const effect = vi.fn()
    let reinsert = false
    let remove = false
    let host!: ReturnType<typeof hostApi>
    const instanceKernel: Kernel = kernel({
      connected: () => {
        const signal = host().signal
        target.addEventListener("resize", () => handler(), { signal })
        signal.addEventListener("abort", () => {
          if (!remove) return
          remove = false
          disconnect(instanceKernel)
        })
      },
      disconnected: () => {
        if (!reinsert) return
        reinsert = false
        remove = true
        connect(instanceKernel)
      },
      effects: (owner, dirty) => runEffect(owner, 0, dirty, null, effect),
    })
    host = hostApi(instanceKernel)
    connect(instanceKernel)
    effect.mockClear()

    // onDisconnected reinserts the host; the old signal's listener removes it again.
    reinsert = true
    disconnect(instanceKernel)
    expect((instanceKernel.flags & KERNEL_EFFECTS_CONNECTED) !== 0).toBe(false)
    expect(host().signal.aborted).toBe(true)
    expect(effect).not.toHaveBeenCalled()
    target.dispatchEvent(new Event("resize"))
    expect(handler).not.toHaveBeenCalled()

    connect(instanceKernel)
    target.dispatchEvent(new Event("resize"))
    expect(handler).toHaveBeenCalledOnce()
  })

  it("ends the mount-time signal when a child removes the host and onDisconnected reinserts it", () => {
    const target = new EventTarget()
    const handler = vi.fn()
    let move = true
    let reinsert = false
    let host!: ReturnType<typeof hostApi>
    const instanceKernel: Kernel = kernel({
      mount: () => {
        target.addEventListener("resize", () => handler(), { signal: host().signal })
        if (!move) return
        move = false
        reinsert = true
        disconnect(instanceKernel)
      },
      connected: () =>
        target.addEventListener("resize", () => handler(), { signal: host().signal }),
      disconnected: () => {
        if (!reinsert) return
        reinsert = false
        connect(instanceKernel)
      },
    })
    host = hostApi(instanceKernel)
    const mountSignal = host().signal
    connect(instanceKernel)
    expect(mountSignal.aborted).toBe(true)
    expect((instanceKernel.flags & KERNEL_EFFECTS_CONNECTED) !== 0).toBe(true)
    expect(host().signal.aborted).toBe(false)
    target.dispatchEvent(new Event("resize"))
    expect(handler).toHaveBeenCalledOnce()
  })

  it("mounts once when a child moves the host during its first mount", () => {
    const mount = vi.fn()
    const effect = vi.fn()
    let move = true
    const instanceKernel: Kernel = kernel({
      mount: () => {
        mount()
        if (!move) return
        move = false
        disconnect(instanceKernel)
        connect(instanceKernel)
      },
      effects: (owner, dirty) => runEffect(owner, 0, dirty, null, effect),
    })
    connect(instanceKernel)
    expect(mount).toHaveBeenCalledOnce()
    expect(effect).toHaveBeenCalledOnce()
    expect((instanceKernel.flags & KERNEL_EFFECTS_CONNECTED) !== 0).toBe(true)
    expect(hostApi(instanceKernel)().signal.aborted).toBe(false)
  })

  it("runs effects once when rendering moves the host", () => {
    const effect = vi.fn()
    let move = false
    const instanceKernel: Kernel = kernel({
      update: (owner) => {
        if (!move) return
        move = false
        disconnect(owner)
        connect(owner)
      },
      effects: (owner, dirty) => runEffect(owner, 0, dirty, null, effect),
    })
    connect(instanceKernel)
    effect.mockClear()
    move = true
    markDirty(instanceKernel, "label")
    flushSync(instanceKernel)
    expect(effect).toHaveBeenCalledOnce()
  })

  it("finishes disconnecting when a lifecycle callback or an effect cleanup throws", () => {
    const reporter = vi.fn()
    vi.stubGlobal("reportError", reporter)
    try {
      const calls: string[] = []
      const update = vi.fn()
      let host!: ReturnType<typeof hostApi>
      const instanceKernel = kernel({
        update,
        connected: () => {
          calls.push("connected " + host().signal.aborted)
          throw new Error("connected")
        },
        disconnected: () => {
          throw new Error("disconnected")
        },
        effects: (owner, dirty) => {
          runEffect(owner, 0, dirty, null, () => () => {
            throw new Error("cleanup")
          })
          runEffect(owner, 1, dirty, null, () => () => calls.push("cleanup B"))
        },
      })
      host = hostApi(instanceKernel)

      connect(instanceKernel)
      // A throwing connected callback does not skip the first render.
      expect(update).toHaveBeenCalledOnce()
      const signal = host().signal

      disconnect(instanceKernel)
      expect(signal.aborted).toBe(true)
      expect(calls).toEqual(["connected false", "cleanup B"])
      expect(reporter).toHaveBeenCalledTimes(3)

      connect(instanceKernel)
      expect(calls.at(-1)).toBe("connected false")
      expect(host().signal.aborted).toBe(false)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it("shares attribute and registration guards through the runtime contract", () => {
    const element = new FakeElement()
    setAttr(element as unknown as Element, "data-state", false)
    expect(element.getAttribute("data-state")).toBeNull()
    setAttr(element as unknown as Element, "aria-hidden", false, false)
    expect(element.getAttribute("aria-hidden")).toBe("false")

    const registry = new Map<string, CustomElementConstructor>()
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined)
    vi.stubGlobal("customElements", {
      define: (name: string, constructor: CustomElementConstructor) =>
        registry.set(name, constructor),
      get: (name: string) => registry.get(name),
    })
    class First extends FakeElement {}
    class SamePackage extends FakeElement {}
    class Conflict extends FakeElement {}
    const metadata = { packageName: "@test/kernel", packageVersion: "1.0.0", tagName: "x-kernel" }

    defineComponent("x-kernel", First as unknown as CustomElementConstructor, metadata)
    defineComponent("x-kernel", SamePackage as unknown as CustomElementConstructor, metadata)
    defineComponent("x-kernel", Conflict as unknown as CustomElementConstructor, {
      ...metadata,
      packageVersion: "2.0.0",
    })

    expect(registry.get("x-kernel")).toBe(First)
    expect(warn).toHaveBeenCalledOnce()
    warn.mockRestore()
    vi.unstubAllGlobals()
  })

  it("restores a deep copy of a rich default when a spread key is removed", () => {
    const defaults = {
      filter: { tags: [] as string[], since: new Date(0), seen: new Set<string>() },
      columns: [{ id: "name", visible: true }],
    }
    const make = () => {
      const element = new FakeElement() as FakeElement & Record<string, unknown>
      element.filter = undefined
      element.columns = undefined
      ;(element as unknown as { [K]: unknown })[K] = { spec: { defaults } }
      const cache = {
        names: new Set<string>(),
        listeners: new Map<string, EventListener>(),
        raw: false,
        styles: new Set<string>(),
      }
      applySpreadAttributes(element as unknown as HTMLElement, cache, { filter: {}, columns: [] })
      applySpreadAttributes(element as unknown as HTMLElement, cache, {})
      return element as unknown as typeof defaults
    }
    const first = make()
    const second = make()
    expect(first.filter).toEqual(defaults.filter)
    first.filter.tags.push("x")
    first.filter.seen.add("x")
    first.filter.since.setTime(5)
    first.columns[0]!.visible = false
    expect(second.filter.tags).toEqual([])
    expect(second.filter.seen.size).toBe(0)
    expect(second.filter.since.getTime()).toBe(0)
    expect(second.columns[0]!.visible).toBe(true)
    expect(defaults.filter.tags).toEqual([])
    expect(defaults.columns[0]!.visible).toBe(true)
  })

  it("keeps subclassed defaults as they are when a spread key is removed", () => {
    class Selection extends Set<string> {
      toggle(id: string): void {
        if (!this.delete(id)) this.add(id)
      }
    }
    const selection = new Selection()
    const element = new FakeElement() as FakeElement & Record<string, unknown>
    element.selection = undefined
    ;(element as unknown as { [K]: unknown })[K] = { spec: { defaults: { selection } } }
    const cache = {
      names: new Set<string>(),
      listeners: new Map<string, EventListener>(),
      raw: false,
      styles: new Set<string>(),
    }
    applySpreadAttributes(element as unknown as HTMLElement, cache, { selection: new Selection() })
    applySpreadAttributes(element as unknown as HTMLElement, cache, {})
    expect(element.selection).toBe(selection)
  })
  it("centralizes class, dynamic style, and spread-attribute updates", () => {
    expect(clx("card", ["active", { hidden: false, selected: true }, [0, 2]])).toBe(
      "card active selected 2",
    )

    const element = new FakeStyledElement()
    const styleCache = { styles: new Set<string>(), raw: false }
    applyStyleValue(element as unknown as HTMLElement, styleCache, {
      "--tone": "blue",
      opacity: "0.5",
    })
    expect(element.style.values.get("--tone")).toBe("blue")
    expect((element.style as unknown as { opacity?: string }).opacity).toBe("0.5")

    applyStyleValue(element as unknown as HTMLElement, styleCache, { opacity: "1" })
    expect(element.style.values.has("--tone")).toBe(false)
    expect((element.style as unknown as { opacity?: string }).opacity).toBe("1")

    applyStyleValue(element as unknown as HTMLElement, styleCache, "display: block")
    expect(element.getAttribute("style")).toBe("display: block")
    applyStyleValue(element as unknown as HTMLElement, styleCache, null)
    expect(element.getAttribute("style")).toBeNull()

    const listener = vi.fn()
    const spreadCache = {
      names: new Set<string>(),
      listeners: new Map<string, EventListener>(),
      raw: false,
      styles: new Set<string>(),
    }
    applySpreadAttributes(element as unknown as HTMLElement, spreadCache, {
      "aria-pressed": false,
      className: "selected",
      onKeyDown: listener,
      style: { "--tone": "green" },
    })
    expect(element.getAttribute("aria-pressed")).toBe("false")
    expect(element.getAttribute("class")).toBe("selected")
    element.dispatchEvent(new Event("keydown"))
    expect(listener).toHaveBeenCalledOnce()

    applySpreadAttributes(element as unknown as HTMLElement, spreadCache, { style: "color: green" })
    expect(element.getAttribute("style")).toBe("color: green")

    applySpreadAttributes(element as unknown as HTMLElement, spreadCache, { title: "next" })
    expect(element.getAttribute("aria-pressed")).toBeNull()
    expect(element.getAttribute("class")).toBeNull()
    expect(element.getAttribute("style")).toBeNull()
    element.dispatchEvent(new Event("keydown"))
    expect(listener).toHaveBeenCalledOnce()
  })
  it("writes enumerated attribute keywords for spread booleans", () => {
    const element = new FakeStyledElement()
    const cache = {
      names: new Set<string>(),
      listeners: new Map<string, EventListener>(),
      raw: false,
      styles: new Set<string>(),
    }
    applySpreadAttributes(element as unknown as HTMLElement, cache, {
      spellcheck: false,
      draggable: true,
      contenteditable: false,
      translate: false,
      autocorrect: true,
      hidden: false,
    })
    expect(element.getAttribute("spellcheck")).toBe("false")
    expect(element.getAttribute("draggable")).toBe("true")
    expect(element.getAttribute("contenteditable")).toBe("false")
    expect(element.getAttribute("translate")).toBe("no")
    expect(element.getAttribute("autocorrect")).toBe("on")
    // A boolean attribute still disappears for `false`.
    expect(element.getAttribute("hidden")).toBeNull()

    applySpreadAttributes(element as unknown as HTMLElement, cache, { spellcheck: "true" })
    expect(element.getAttribute("spellcheck")).toBe("true")
    expect(element.getAttribute("translate")).toBeNull()
  })

  it("applies static-key style properties only when their value changes", () => {
    const element = new FakeStyledElement()
    const target = element as unknown as HTMLElement
    const setProperty = vi.spyOn(element.style, "setProperty")
    const removeProperty = vi.spyOn(element.style, "removeProperty")
    const style = element.style as unknown as { opacity?: string }

    // An unset property that stays unset is never touched.
    let tone = setStyleProp(target, "--tone", null, null)
    let opacity = setStyleProp(target, "opacity", false, null)
    expect(tone).toBeNull()
    expect(opacity).toBeNull()
    expect(removeProperty).not.toHaveBeenCalled()
    expect(style.opacity).toBeUndefined()

    tone = setStyleProp(target, "--tone", 3, tone)
    opacity = setStyleProp(target, "opacity", "0.5", opacity)
    expect(tone).toBe("3")
    expect(element.style.values.get("--tone")).toBe("3")
    expect(style.opacity).toBe("0.5")

    // Equal values (after string conversion) skip the DOM write.
    tone = setStyleProp(target, "--tone", "3", tone)
    expect(setProperty).toHaveBeenCalledOnce()

    tone = setStyleProp(target, "--tone", undefined, tone)
    opacity = setStyleProp(target, "opacity", false, opacity)
    expect(tone).toBeNull()
    expect(opacity).toBeNull()
    expect(element.style.values.has("--tone")).toBe(false)
    expect(removeProperty).toHaveBeenCalledOnce()
    expect(style.opacity).toBe("")
  })

  it("normalizes compound DOM events from JSX spreads", () => {
    const compoundEvents: ReadonlyArray<readonly [propName: string, eventName: string]> = [
      ["onMouseDown", "mousedown"],
      ["onMouseEnter", "mouseenter"],
      ["onMouseLeave", "mouseleave"],
      ["onMouseMove", "mousemove"],
      ["onMouseOut", "mouseout"],
      ["onMouseOver", "mouseover"],
      ["onMouseUp", "mouseup"],
      ["onDblClick", "dblclick"],
      ["onAnimationEnd", "animationend"],
      ["onSecurityPolicyViolation", "securitypolicyviolation"],
    ]

    for (const [propName, eventName] of compoundEvents) {
      const element = new FakeStyledElement()
      const listener = vi.fn()
      applySpreadAttributes(
        element as unknown as HTMLElement,
        { listeners: new Map(), names: new Set(), raw: false, styles: new Set() },
        { [propName]: listener },
      )

      element.dispatchEvent(new Event(eventName))
      expect(listener).toHaveBeenCalledOnce()
    }
  })

  it("skips spread keys that would install handlers, parse markup or replace prototypes", () => {
    resetSpreadWarningsForTesting()
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined)
    const element = new FakeFormElement()
    const prototype = Object.getPrototypeOf(element) as object
    const cache = spreadCache()
    const listener = vi.fn()
    const untrusted = JSON.parse(
      `{
        "onclick": "alert(1)",
        "ONMOUSEOVER": "alert(2)",
        "onerror": "alert(3)",
        "innerHTML": "<img src=x onerror=alert(4)>",
        "outerHTML": "<img>",
        "srcdoc": "<script>alert(5)</script>",
        "srcDoc": "<script>alert(6)</script>",
        "__proto__": { "polluted": true },
        "constructor": "x",
        "prototype": "x",
        "title": "kept"
      }`,
    ) as Record<string, unknown>

    applySpreadAttributes(element as unknown as HTMLElement, cache, {
      ...untrusted,
      onClick: listener,
    })

    expect([...element.attributes.keys()]).toEqual(["title"])
    expect(element.innerHTML).toBe("")
    expect(Object.getPrototypeOf(element)).toBe(prototype)
    expect((element as unknown as { polluted?: boolean }).polluted).toBeUndefined()
    expect([...cache.names]).toEqual(["title", "onClick"])
    element.dispatchEvent(new Event("click"))
    expect(listener).toHaveBeenCalledOnce()
    // One warning per kind of key, not per key or per update.
    expect(warn).toHaveBeenCalledTimes(7)
    expect(String(warn.mock.calls[0]?.[0])).toContain('"onclick"')
    applySpreadAttributes(element as unknown as HTMLElement, cache, untrusted)
    expect(warn).toHaveBeenCalledTimes(7)
    expect([...element.attributes.keys()]).toEqual(["title"])
    warn.mockRestore()
  })

  it("removes spread attributes without writing reflected properties back", () => {
    const anchor = new FakeFormElement()
    const cache = spreadCache()
    applySpreadAttributes(anchor as unknown as HTMLElement, cache, {
      title: "Tip",
      href: "/docs",
      id: "link",
    })
    expect(anchor.getAttribute("title")).toBe("Tip")
    expect(anchor.getAttribute("href")).toBe("/docs")
    expect(anchor.getAttribute("id")).toBe("link")

    applySpreadAttributes(anchor as unknown as HTMLElement, cache, {})
    expect(anchor.getAttribute("title")).toBeNull()
    expect(anchor.getAttribute("href")).toBeNull()
    expect(anchor.getAttribute("id")).toBeNull()
    expect(anchor.id).toBe("")

    // A null value removes the attribute instead of leaving an empty one.
    applySpreadAttributes(anchor as unknown as HTMLElement, cache, { title: "Tip" })
    applySpreadAttributes(anchor as unknown as HTMLElement, cache, { title: null })
    expect(anchor.getAttribute("title")).toBeNull()
  })

  it("keeps live form state in sync with spread values and resets it on removal", () => {
    const input = new FakeFormElement()
    const cache = spreadCache()
    applySpreadAttributes(input as unknown as HTMLElement, cache, { value: 42, checked: true })
    expect(input.value).toBe("42")
    expect(input.checked).toBe(true)
    expect(input.getAttribute("value")).toBe("42")

    applySpreadAttributes(input as unknown as HTMLElement, cache, { value: null, checked: false })
    expect(input.value).toBe("")
    expect(input.checked).toBe(false)

    applySpreadAttributes(input as unknown as HTMLElement, cache, { value: "typed", checked: true })
    applySpreadAttributes(input as unknown as HTMLElement, cache, {})
    expect(input.value).toBe("")
    expect(input.checked).toBe(false)
    expect(input.getAttribute("value")).toBeNull()
  })

  it("lets a reflected value fall back to its default when a spread clears it", () => {
    const option = new FakeOptionElement()
    const cache = spreadCache()
    applySpreadAttributes(option as unknown as HTMLElement, cache, { value: "custom" })
    expect(option.value).toBe("custom")

    applySpreadAttributes(option as unknown as HTMLElement, cache, {})
    expect(option.getAttribute("value")).toBeNull()
    expect(option.value).toBe("Label")

    applySpreadAttributes(option as unknown as HTMLElement, cache, { value: "custom" })
    applySpreadAttributes(option as unknown as HTMLElement, cache, { value: null })
    expect(option.getAttribute("value")).toBeNull()
    expect(option.value).toBe("Label")
  })

  it("passes raw values to properties a custom element's own class defines", () => {
    class FakeMultiSelect extends FakeStyledElement {
      override localName = "x-multi"
      #value: unknown = "default"

      get value(): unknown {
        return this.#value
      }

      set value(value: unknown) {
        this.#value = value ?? "default"
      }
    }
    const element = new FakeMultiSelect()
    const cache = spreadCache()
    const selected = ["a", "b"]
    applySpreadAttributes(element as unknown as HTMLElement, cache, { value: selected })
    expect(element.value).toBe(selected)

    applySpreadAttributes(element as unknown as HTMLElement, cache, {})
    expect(element.value).toBe("default")
    expect(element.getAttribute("value")).toBeNull()
  })

  it("assigns known live media and input properties", () => {
    class FakeVideoElement extends FakeStyledElement {
      override localName = "video"
      volume = 1
      srcObject: unknown = null
    }
    const video = new FakeVideoElement()
    const cache = spreadCache()
    const stream = {}
    applySpreadAttributes(video as unknown as HTMLElement, cache, {
      volume: 0.25,
      srcObject: stream,
    })
    expect(video.volume).toBe(0.25)
    expect(video.srcObject).toBe(stream)

    applySpreadAttributes(video as unknown as HTMLElement, cache, {})
    expect(video.volume).toBe(0.25)
    expect(video.srcObject).toBeNull()
  })

  it("does not let a removed valueAsDate clear a value set in the same spread", () => {
    class FakeDateInput extends FakeStyledElement {
      override localName = "input"
      value = ""

      get valueAsDate(): Date | null {
        return this.value ? new Date(this.value) : null
      }

      set valueAsDate(date: Date | null) {
        this.value = date ? date.toISOString().slice(0, 10) : ""
      }
    }
    const input = new FakeDateInput()
    const cache = spreadCache()
    applySpreadAttributes(input as unknown as HTMLElement, cache, {
      valueAsDate: new Date("2025-01-02"),
    })
    expect(input.value).toBe("2025-01-02")

    applySpreadAttributes(input as unknown as HTMLElement, cache, { value: "2026-03-04" })
    expect(input.value).toBe("2026-03-04")

    // The reverse switch: removing `value` must not clear the new date.
    applySpreadAttributes(input as unknown as HTMLElement, cache, {
      valueAsDate: new Date("2027-05-06"),
    })
    expect(input.value).toBe("2027-05-06")
  })

  it("removes stale keys before applying their replacements", () => {
    const element = new FakeStyledElement()
    const cache = spreadCache()
    applySpreadAttributes(element as unknown as HTMLElement, cache, { className: "a" })
    applySpreadAttributes(element as unknown as HTMLElement, cache, { class: "b" })
    expect(element.getAttribute("class")).toBe("b")
  })

  it("keeps custom element methods and treats own fields alike for every value", () => {
    class FakeWidget extends FakeStyledElement {
      override localName = "x-widget"
      renderItem: unknown = null

      value(): string {
        return "method"
      }
    }
    const widget = new FakeWidget()
    const cache = spreadCache()
    const first = () => "first"
    const second = () => "second"

    applySpreadAttributes(widget as unknown as HTMLElement, cache, {
      value: "x",
      renderItem: first,
    })
    expect(widget.value()).toBe("method")
    expect(widget.renderItem).toBe(first)

    applySpreadAttributes(widget as unknown as HTMLElement, cache, { renderItem: second })
    expect(widget.renderItem).toBe(second)
    applySpreadAttributes(widget as unknown as HTMLElement, cache, {})
    expect(widget.renderItem).toBeUndefined()
    expect(widget.value()).toBe("method")
  })

  it("reports errors through both the component event and platform reporter", () => {
    const instanceKernel = kernel()
    const reported = vi.fn()
    const events: unknown[] = []
    vi.stubGlobal("reportError", reported)
    instanceKernel.element.addEventListener("naos-error", (event) => events.push(event))

    reportError(instanceKernel, new Error("broken"))

    expect(events).toHaveLength(1)
    expect(reported).toHaveBeenCalledWith(expect.any(Error))
    vi.unstubAllGlobals()
  })

  it("reconciles records by key and disposes stale rows", () => {
    const children: Node[] = []
    const container = {
      get firstChild() {
        return children[0] ?? null
      },
      insertBefore(node: Node, before: Node | null) {
        const existing = children.indexOf(node)
        if (existing >= 0) children.splice(existing, 1)
        const index = before ? children.indexOf(before) : children.length
        children.splice(index < 0 ? children.length : index, 0, node)
      },
      removeChild(node: Node) {
        children.splice(children.indexOf(node), 1)
      },
    } as unknown as Node
    const nodes = new Map<string, Node>()
    const disposed: string[] = []
    const records = reconcileKeyed(
      container,
      new Map<string, { node: Node; value: string }>(),
      ["a", "b"],
      (value) => value,
      (value) => {
        const node = {} as Node
        nodes.set(value, node)
        return { node, value }
      },
      (record, value) => {
        record.value = value
      },
      (record) => disposed.push(record.value),
    )
    const next = reconcileKeyed(
      container,
      records,
      ["b", "c"],
      (value) => value,
      (value) => ({ node: {} as Node, value }),
      (record, value) => {
        record.value = value
      },
      (record) => disposed.push(record.value),
    )

    expect([...next.keys()]).toEqual(["b", "c"])
    expect(disposed).toEqual(["a"])
    expect(children).toHaveLength(2)
  })

  it("gives duplicate keys records of their own and disposes every record once (#236)", () => {
    const container = new FakeListContainer(false)
    type Row = { node: Node; label: string; id: number }
    const built: Row[] = []
    const disposed: number[] = []
    const update = (records: ReadonlyMap<string, Row>, items: readonly string[]) =>
      reconcileKeyed(
        container as unknown as Node,
        records,
        items,
        (item) => item.slice(0, 1),
        (item) => {
          const node = new FakeListNode(item) as unknown as Node
          const row = { node, label: item, id: built.length }
          built.push(row)
          return row
        },
        (row, item) => {
          row.label = item
        },
        (row) => disposed.push(row.id),
      )
    const rendered = () =>
      container.children.map((node) => built.find((row) => row.node === (node as unknown))!.label)

    let records = update(new Map(), ["a1", "a2", "b1"])
    expect(rendered()).toEqual(["a1", "a2", "b1"])
    expect(built).toHaveLength(3)
    expect(disposed).toEqual([])

    // The first row of a key is kept; the duplicate gets a new record and
    // the previous duplicate is released.
    records = update(records, ["a3", "a4", "b2"])
    expect(rendered()).toEqual(["a3", "a4", "b2"])
    expect([...records.values()].map((row) => row.id)).toEqual([0, 2])
    expect(disposed).toEqual([1])

    records = update(records, [])
    expect(container.children).toEqual([])
    expect(disposed.sort()).toEqual(built.map((row) => row.id))
  })
})

class FakeListNode {
  parent: FakeListContainer | null = null

  constructor(readonly name: string) {}

  get nextSibling(): FakeListNode | null {
    const siblings = this.parent?.children ?? []
    return siblings[siblings.indexOf(this) + 1] ?? null
  }
}

/** A list container that records every DOM operation the reconciler performs. */
class FakeListContainer {
  children: FakeListNode[] = []
  operations: string[] = []
  isConnected = true
  moveBefore?: (node: FakeListNode, reference: FakeListNode | null) => void

  constructor(movable: boolean) {
    if (movable) {
      this.moveBefore = (node, reference) => {
        if (!this.children.includes(node)) throw new Error("moveBefore needs a child")
        this.operations.push(`move ${node.name}`)
        this.place(node, reference)
      }
    }
  }

  get firstChild(): FakeListNode | null {
    return this.children[0] ?? null
  }

  get lastChild(): FakeListNode | null {
    return this.children.at(-1) ?? null
  }

  set textContent(_value: string) {
    this.operations.push("clear")
    this.children = []
  }

  insertBefore(node: FakeListNode, reference: FakeListNode | null): void {
    this.operations.push(`${this.children.includes(node) ? "reinsert" : "insert"} ${node.name}`)
    this.place(node, reference)
  }

  removeChild(node: FakeListNode): void {
    this.operations.push(`remove ${node.name}`)
    this.children.splice(this.children.indexOf(node), 1)
  }

  private place(node: FakeListNode, reference: FakeListNode | null): void {
    const existing = this.children.indexOf(node)
    if (existing >= 0) this.children.splice(existing, 1)
    const index = reference ? this.children.indexOf(reference) : this.children.length
    if (index < 0) throw new Error("reference is not a child")
    this.children.splice(index, 0, node)
    node.parent = this
  }
}

describe("reconcileKeyedNodes", () => {
  function setup(count: number, movable = true) {
    const container = new FakeListContainer(movable)
    const nodes = Array.from({ length: count }, (_, index) => new FakeListNode(`n${index}`))
    container.children = nodes.slice()
    for (const node of nodes) node.parent = container
    return { container, nodes }
  }

  function reconcile(
    container: FakeListContainer,
    next: FakeListNode[],
    previous: FakeListNode[] | undefined,
    retained?: number,
  ): void {
    reconcileKeyedNodes(
      container as unknown as Node,
      next as unknown as Node[],
      previous as unknown as Node[] | undefined,
      retained,
    )
  }

  it("swaps two rows with two moves", () => {
    const { container, nodes } = setup(1000)
    const next = nodes.slice()
    next[1] = nodes[998]!
    next[998] = nodes[1]!

    reconcile(container, next, nodes)

    expect(container.children).toEqual(next)
    expect(container.operations).toEqual(["move n1", "move n998"])
  })

  it("removes one row with one removal and no moves", () => {
    const { container, nodes } = setup(1000)
    const next = nodes.filter((_, index) => index !== 500)

    reconcile(container, next, nodes)

    expect(container.children).toEqual(next)
    expect(container.operations).toEqual(["remove n500"])
  })

  it("appends with one insertion per new row and clears with one container operation", () => {
    const { container, nodes } = setup(0)
    const first = Array.from({ length: 5 }, (_, index) => new FakeListNode(`a${index}`))
    reconcile(container, first, nodes)
    expect(container.operations).toEqual([
      "insert a0",
      "insert a1",
      "insert a2",
      "insert a3",
      "insert a4",
    ])
    container.operations = []

    const more = [...first, new FakeListNode("b0"), new FakeListNode("b1")]
    reconcile(container, more, first)
    expect(container.children).toEqual(more)

    const replacement = [new FakeListNode("c0"), new FakeListNode("c1")]
    reconcile(container, replacement, more, 0)
    expect(container.children).toEqual(replacement)

    reconcile(container, [], replacement)
    expect(container.children).toEqual([])
    expect(container.operations).toEqual([
      "insert b0",
      "insert b1",
      "clear",
      "insert c0",
      "insert c1",
      "clear",
    ])
  })

  it("removes rows one by one when the container holds foreign nodes", () => {
    const { container, nodes } = setup(3)
    const foreign = new FakeListNode("foreign")
    container.children.push(foreign)

    reconcile(container, [], nodes)

    expect(container.children).toEqual([foreign])
    expect(container.operations).toEqual(["remove n0", "remove n1", "remove n2"])
  })

  it("falls back to insertBefore without moveBefore or a connected container", () => {
    const plain = setup(4, false)
    reconcile(plain.container, [plain.nodes[3]!, ...plain.nodes.slice(0, 3)], plain.nodes)
    expect(plain.container.operations).toEqual(["reinsert n3"])

    const detached = setup(4)
    detached.container.isConnected = false
    reconcile(
      detached.container,
      [detached.nodes[3]!, ...detached.nodes.slice(0, 3)],
      detached.nodes,
    )
    expect(detached.container.operations).toEqual(["reinsert n3"])
  })

  it("walks the container when the previous order is unknown", () => {
    const { container, nodes } = setup(3)
    const fresh = new FakeListNode("fresh")

    reconcile(container, [nodes[2]!, fresh], undefined)

    expect(container.children).toEqual([nodes[2], fresh])
  })

  it("matches the next order for random edits and moves only retained rows", () => {
    let seed = 7
    const random = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648
      return seed / 2147483648
    }
    for (let round = 0; round < 300; round += 1) {
      const { container, nodes } = setup(Math.floor(random() * 30), random() < 0.5)
      const next = nodes.filter(() => random() < 0.8)
      for (let index = next.length - 1; index > 0; index -= 1) {
        if (random() < 0.3) {
          const other = Math.floor(random() * (index + 1))
          ;[next[index], next[other]] = [next[other]!, next[index]!]
        }
      }
      const inserted = Math.floor(random() * 4)
      for (let index = 0; index < inserted; index += 1) {
        next.splice(Math.floor(random() * (next.length + 1)), 0, new FakeListNode(`new${index}`))
      }
      const retained = next.filter((node) => nodes.includes(node)).length

      reconcile(container, next, nodes, retained)

      expect(container.children).toEqual(next)
      const moves = container.operations.filter(
        (operation) => operation.startsWith("move") || operation.startsWith("reinsert"),
      )
      expect(moves.length).toBeLessThanOrEqual(retained)
    }
  })

  it("keeps leading and trailing spacers untouched when rows change in between", () => {
    const { container, nodes } = setup(5, true)
    const [leading, , , , trailing] = nodes
    const r3 = new FakeListNode("r3")
    const r4 = new FakeListNode("r4")

    // Disjoint jump: spacers stay, every row inside swaps out.
    const next = [leading!, r3, r4, trailing!]
    reconcile(container, next, nodes, 2)

    expect(container.children).toEqual(next)
    expect(container.operations.some((op) => op.includes(leading!.name))).toBe(false)
    expect(container.operations.some((op) => op.includes(trailing!.name))).toBe(false)
  })
})

describe("markStructuralDirty", () => {
  it("preserves computed caches on structural-only flushes and invalidates them when mixed with markDirty", () => {
    let computeRuns = 0
    const seenDirty: Array<string[] | null> = []
    let readDerived!: () => number

    const element = new FakeElement() as unknown as HTMLElement
    const kernel = createKernel(element, {
      shadow: false,
      hostId: false,
      initState(k) {
        const count = stateAccessor<number>(k, "count")
        k.cold!.state!.count = 1
        readDerived = computedAccessor(k, "derived", () => {
          computeRuns += 1
          return count() * 10
        })
      },
      update(_k, dirty) {
        seenDirty.push(dirty === null ? null : [...dirty])
        readDerived()
      },
    })

    connect(kernel)
    expect(computeRuns).toBe(1)
    expect(seenDirty).toEqual([null])

    // Pure structural invalidation: update runs for #vlist:node0, computed cache stays warm.
    markStructuralDirty(kernel, "#vlist:node0")
    flushSync(kernel)
    expect(computeRuns).toBe(1)
    expect(seenDirty).toEqual([null, ["#vlist:node0"]])

    // Mixed structural + data invalidation in the same turn must invalidate computed.
    markStructuralDirty(kernel, "#vlist:node0")
    kernel.cold!.state!.count = 2
    markDirty(kernel, "count")
    flushSync(kernel)
    expect(computeRuns).toBe(2)
    expect(readDerived()).toBe(20)

    // Reverse order (markDirty first, then markStructuralDirty) must also invalidate computed.
    kernel.cold!.state!.count = 3
    markDirty(kernel, "count")
    markStructuralDirty(kernel, "#vlist:node0")
    flushSync(kernel)
    expect(computeRuns).toBe(3)
    expect(readDerived()).toBe(30)
  })
})

describe("bitmask dirty tracking & overflow (#531)", () => {
  it("tracks SMI bits, overflow sources beyond 31, and per-computed cValid masks", () => {
    const passes: Array<{ mask: number; overflow: string[] | null; cValid: number }> = []
    const element = new FakeElement() as unknown as HTMLElement
    const k = createKernel(element, {
      shadow: false,
      bitmask: true,
      hostId: false,
      update(owner, dirty, overflow) {
        passes.push({
          mask: dirty as unknown as number,
          overflow: overflow ? [...overflow] : null,
          cValid: owner.cValid,
        })
      },
    })

    connect(k)
    expect(passes).toEqual([{ mask: -1, overflow: null, cValid: 0 }])
    expect(k.dirtyMask).toBe(0)
    expect(k.cold).toBeNull()

    // Mark computed slots 0 and 1 valid (cValid = 0b11).
    k.cValid = 0b11
    // Source bit 1 (mask 2) invalidates only computed bit 0 (cMask 1), keeping bit 1 valid!
    markStateDirty(k, 2, 1)
    expect(k.cValid).toBe(0b10)
    expect(k.cold).toBeNull()
    flushSync(k)
    expect(passes.at(-1)).toEqual({ mask: 2, overflow: null, cValid: 0b10 })

    // Overflow source (> 31 sources) falls back to dirtyOverflow without disturbing SMI bits.
    k.cValid = 0b111
    markStateDirty(k, "s31", 0b100)
    expect(k.cValid).toBe(0b011)
    flushSync(k)
    expect(passes.at(-1)).toEqual({ mask: 0, overflow: ["s31"], cValid: 0b011 })
    expect(k.cold?.dirtyOverflow).toBeNull()

    // Structural numeric bit preserves cValid.
    k.cValid = 0b111
    markStructuralDirty(k, 1 << 5)
    expect(k.cValid).toBe(0b111)
    flushSync(k)
    expect(passes.at(-1)).toEqual({ mask: 1 << 5, overflow: null, cValid: 0b111 })
  })
})

describe("reconcileKeyedList & registerKeyedList (#533)", () => {
  type RowItem = { id: string; label: string }
  type RowRec = { key: unknown; node: FakeListNode; value: RowItem; index: number; patched: number }

  function harness(movable = true) {
    const container = new FakeListContainer(movable)
    const disposed: string[] = []
    const warnings: unknown[] = []
    let records: RowRec[] = []

    const create = (item: RowItem, index: number, key: unknown): RowRec => ({
      key,
      node: new FakeListNode(`${item.id}:${item.label}`),
      value: item,
      index,
      patched: 0,
    })
    const patch = (rec: RowRec, item: RowItem, index: number) => {
      rec.value = item
      rec.index = index
      rec.patched += 1
    }
    const dispose = (rec: RowRec) => {
      disposed.push(String(rec.key))
    }
    const run = (items: RowItem[]) => {
      container.operations.length = 0
      records = reconcileKeyedList(
        container as unknown as Node,
        records as unknown as Array<{ key: unknown; node: Node }>,
        items,
        (item) => item.id,
        create as unknown as (
          item: RowItem,
          index: number,
          key: unknown,
        ) => { key: unknown; node: Node },
        patch as unknown as (
          record: { key: unknown; node: Node },
          item: RowItem,
          index: number,
        ) => void,
        dispose as unknown as (record: { key: unknown; node: Node }) => void,
        (key) => warnings.push(key),
      ) as unknown as RowRec[]
      return records
    }
    return { container, disposed, warnings, run, getRecords: () => records }
  }

  it("handles append, prepend, push/pop/shift/unshift, swap, remove, middle LIS reorder, and full replacement", () => {
    const h = harness(true)
    const a: RowItem = { id: "a", label: "A" }
    const b: RowItem = { id: "b", label: "B" }
    const c: RowItem = { id: "c", label: "C" }
    const d: RowItem = { id: "d", label: "D" }
    const e: RowItem = { id: "e", label: "E" }

    // Initial mount.
    h.run([b, c])
    expect(h.container.children.map((n) => n.name)).toEqual(["b:B", "c:C"])

    // Append (push).
    h.run([b, c, d])
    expect(h.container.children.map((n) => n.name)).toEqual(["b:B", "c:C", "d:D"])
    expect(h.container.operations).toEqual(["insert d:D"])

    // Prepend (unshift).
    h.run([a, b, c, d])
    expect(h.container.children.map((n) => n.name)).toEqual(["a:A", "b:B", "c:C", "d:D"])
    expect(h.container.operations).toEqual(["insert a:A"])

    // Two-ended swap (move a <-> d).
    h.run([d, b, c, a])
    expect(h.container.children.map((n) => n.name)).toEqual(["d:D", "b:B", "c:C", "a:A"])
    expect(h.container.operations.filter((op) => op.startsWith("move")).length).toBeLessThanOrEqual(
      2,
    )

    // Pop & shift.
    h.run([b, c])
    expect(h.container.children.map((n) => n.name)).toEqual(["b:B", "c:C"])
    expect(h.disposed).toEqual(["d", "a"])

    // Middle reorder with LIS: [a, b, c, d, e] -> [a, d, b, c, e] moves only d!
    h.run([a, b, c, d, e])
    h.run([a, d, b, c, e])
    expect(h.container.children.map((n) => n.name)).toEqual(["a:A", "d:D", "b:B", "c:C", "e:E"])
    expect(h.container.operations).toEqual(["move d:D"])

    // In-place row mutation with same object reference MUST still call patch!
    const prevPatched = h.getRecords()[0]!.patched
    a.label = "A-mutated"
    h.run([a, d, b, c, e])
    expect(h.getRecords()[0]!.patched).toBe(prevPatched + 1)
    expect(h.getRecords()[0]!.value.label).toBe("A-mutated")

    // Disjoint full replacement clears via textContent = "" fast path.
    const x: RowItem = { id: "x", label: "X" }
    const y: RowItem = { id: "y", label: "Y" }
    h.run([x, y])
    expect(h.container.children.map((n) => n.name)).toEqual(["x:X", "y:Y"])
    expect(h.container.operations[0]).toBe("clear")
  })

  it("warns on duplicate keys, keeps the first retained row, and disposes duplicates cleanly", () => {
    const h = harness(true)
    h.run([
      { id: "k", label: "1" },
      { id: "k", label: "2" },
      { id: "m", label: "3" },
    ])
    expect(h.warnings).toEqual(["k"])
    expect(h.container.children.map((n) => n.name)).toEqual(["k:1", "k:2", "m:3"])
    const firstNode = h.container.children[0]

    h.run([
      { id: "k", label: "1b" },
      { id: "m", label: "3b" },
    ])
    expect(h.container.children[0]).toBe(firstNode)
    expect(h.getRecords().map((r) => `${r.value.id}:${r.value.label}`)).toEqual(["k:1b", "m:3b"])
    expect(h.disposed).toEqual(["k"])
  })

  it("matches expected order across 200 randomized mutations", () => {
    let seed = 42
    const nextRand = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648
      return seed / 2147483648
    }
    for (let round = 0; round < 200; round += 1) {
      const h = harness(nextRand() < 0.5)
      let idCounter = 0
      const makeItems = (n: number) =>
        Array.from({ length: n }, () => {
          const id = `k${idCounter++}`
          return { id, label: id }
        })
      let items = makeItems(Math.floor(nextRand() * 20))
      h.run(items)
      expect(h.container.children.map((n) => n.name)).toEqual(
        items.map((i) => `${i.id}:${i.label}`),
      )

      for (let step = 0; step < 3; step += 1) {
        const next = items.filter(() => nextRand() < 0.75)
        for (let i = next.length - 1; i > 0; i -= 1) {
          if (nextRand() < 0.35) {
            const j = Math.floor(nextRand() * (i + 1))
            ;[next[i], next[j]] = [next[j]!, next[i]!]
          }
        }
        const add = Math.floor(nextRand() * 4)
        for (let i = 0; i < add; i += 1) {
          const item = makeItems(1)[0]!
          next.splice(Math.floor(nextRand() * (next.length + 1)), 0, item)
        }
        h.run(next)
        expect(h.container.children.map((n) => n.name)).toEqual(
          next.map((i) => `${i.id}:${i.label}`),
        )
        items = next
      }
    }
  })

  it("registerKeyedList dispatches only matching rows with zero per-row closures", () => {
    const element = new FakeElement() as unknown as HTMLElement
    const k = createKernel(element, { shadow: false, bitmask: true, hostId: false })
    const rows = [
      { key: "a", group: "g1" },
      { key: "b", group: "g1" },
      { key: "c", group: "g2" },
    ]
    const selectedRuns: string[] = []
    const groupRuns: string[] = []
    let active = true

    registerKeyedList(
      k,
      "sel",
      () => rows,
      (r) => selectedRuns.push(r.key as string),
    )
    registerKeyedList(
      k,
      "grp",
      () => rows,
      (r) => groupRuns.push(r.key as string),
      (r) => (r as { group: string }).group,
      () => active,
    )

    connect(k)
    expect(k.cold?.keyedBindings).toBeUndefined()
    expect(k.cold?.keyedLists?.size).toBe(2)

    // Changing sel from "a" -> "c" patches ONLY "a" and "c" (skips "b").
    markStateKeyedDirty(k, 1, 0, ["sel"], "a", "c")
    flushSync(k)
    expect(selectedRuns).toEqual(["a", "c"])

    // Changing grp from "g1" -> "g2" patches all rows in g1 and g2.
    markStateKeyedDirty(k, 2, 0, ["grp"], "g1", "g2")
    flushSync(k)
    expect(groupRuns).toEqual(["a", "b", "c"])

    // When active() returns false, list callback is skipped.
    groupRuns.length = 0
    active = false
    markStateKeyedDirty(k, 2, 0, ["grp"], "g2", "g1")
    flushSync(k)
    expect(groupRuns).toEqual([])
  })
})

describe("reconcileKeyedListPooled & clearKeyedPool (#227)", () => {
  type RowItem = { id: string; label: string }
  type RowRec = {
    key: unknown
    node: FakeListNode
    value: RowItem
    index: number
    patched: number
    restored: number
  }

  function pooledHarness(limit: number, movable = true, warnDuplicates = true) {
    const container = new FakeListContainer(movable)
    const pool = new Map<unknown, RowRec>()
    const created: string[] = []
    const parked: string[] = []
    const disposed: string[] = []
    const warnings: unknown[] = []
    let records: RowRec[] = []
    let onParkHook: ((rec: RowRec) => void) | undefined

    const create = (item: RowItem, index: number, key: unknown): RowRec => {
      created.push(String(key))
      return {
        key,
        node: new FakeListNode(`${item.id}:${item.label}`),
        value: item,
        index,
        patched: 0,
        restored: 0,
      }
    }
    const patch = (rec: RowRec, item: RowItem, index: number) => {
      rec.value = item
      rec.index = index
      rec.patched += 1
    }
    const restore = (rec: RowRec, item: RowItem, index: number) => {
      rec.value = item
      rec.index = index
      rec.restored += 1
    }
    const dispose = (rec: RowRec) => {
      disposed.push(String(rec.key))
    }
    const onPark = (rec: RowRec) => {
      parked.push(String(rec.key))
      onParkHook?.(rec)
    }

    const run = (items: RowItem[]) => {
      container.operations.length = 0
      records = reconcileKeyedListPooled(
        container as unknown as Node,
        records as unknown as Array<{ key: unknown; node: Node }>,
        items,
        (item) => item.id,
        create as unknown as (
          item: RowItem,
          index: number,
          key: unknown,
        ) => { key: unknown; node: Node },
        patch as unknown as (
          record: { key: unknown; node: Node },
          item: RowItem,
          index: number,
        ) => void,
        pool as unknown as Map<unknown, { key: unknown; node: Node }>,
        limit,
        restore as unknown as (
          record: { key: unknown; node: Node },
          item: RowItem,
          index: number,
        ) => void,
        dispose as unknown as (record: { key: unknown; node: Node }) => void,
        onPark as unknown as (record: { key: unknown; node: Node }) => void,
        warnDuplicates ? (key) => warnings.push(key) : undefined,
      ) as unknown as RowRec[]
      return records
    }

    const clear = (customDispose?: (rec: RowRec) => void) => {
      clearKeyedPool(
        pool as unknown as Map<unknown, { key: unknown; node: Node }>,
        (customDispose ?? dispose) as unknown as (record: { key: unknown; node: Node }) => void,
      )
    }

    return {
      container,
      pool,
      created,
      parked,
      disposed,
      warnings,
      run,
      clear,
      setOnParkHook: (fn?: (rec: RowRec) => void) => {
        onParkHook = fn
      },
      getRecords: () => records,
    }
  }

  it("reuses exact DOM nodes across filter cycles and runs restore on re-entry", () => {
    const h = pooledHarness(10)
    const a = { id: "a", label: "A" }
    const b = { id: "b", label: "B" }
    const c = { id: "c", label: "C" }

    h.run([a, b, c])
    const nodeB = h.container.children[1]
    expect(h.created).toEqual(["a", "b", "c"])

    // Filter out `b`: parks without disposing.
    h.run([a, c])
    expect(h.container.children.map((n) => n.name)).toEqual(["a:A", "c:C"])
    expect(h.parked).toEqual(["b"])
    expect(h.disposed).toEqual([])
    expect(h.pool.size).toBe(1)

    // Filter back in with updated label: reuses `nodeB` and calls `restore`, not `create`.
    const b2 = { id: "b", label: "B-updated" }
    h.run([a, b2, c])
    expect(h.created).toEqual(["a", "b", "c"])
    expect(h.container.children[1]).toBe(nodeB)
    expect(h.getRecords()[1]!.value).toBe(b2)
    expect(h.getRecords()[1]!.index).toBe(1)
    expect(h.getRecords()[1]!.restored).toBe(1)
    expect(h.pool.size).toBe(0)
  })

  it("evicts oldest entries when over cap and reuses entering rows before evicting at cap", () => {
    const h = pooledHarness(2)
    const a = { id: "a", label: "A" }
    const b = { id: "b", label: "B" }
    const c = { id: "c", label: "C" }
    const d = { id: "d", label: "D" }

    h.run([a, b, c, d])
    const [nodeA, nodeB, nodeC, nodeD] = h.container.children
    h.created.length = 0

    // Show only [a, b]: parks c and d (pool at cap = 2).
    h.run([a, b])
    expect([...h.pool.keys()]).toEqual(["c", "d"])
    expect(h.disposed).toEqual([])

    // Swap directly to [c, d]: MUST reuse c and d before trimming [a, b] -> zero evictions!
    h.run([c, d])
    expect(h.created).toEqual([])
    expect(h.disposed).toEqual([])
    expect(h.container.children).toEqual([nodeC, nodeD])
    expect([...h.pool.keys()]).toEqual(["a", "b"])

    // Full clear parks c and d on top of [a, b] -> evicts oldest (a, b) and retains (c, d).
    h.run([])
    expect(h.container.children).toEqual([])
    expect(h.disposed).toEqual(["a", "b"])
    expect([...h.pool.keys()]).toEqual(["c", "d"])

    // Re-entering a, c: `c` reuses `nodeC`, `a` was evicted so it creates a new node.
    h.run([a, c])
    expect(h.created).toEqual(["a"])
    expect(h.container.children[0]).not.toBe(nodeA)
    expect(h.container.children[1]).toBe(nodeC)
    expect(nodeB).toBeDefined()
    expect(nodeD).toBeDefined()

    // Clearing the pool on disconnect disposes remaining pooled rows (`d`).
    h.clear()
    expect(h.disposed).toEqual(["a", "b", "d"])
    expect(h.pool.size).toBe(0)
  })

  it("does not park duplicate-key rows into the pool", () => {
    const h = pooledHarness(5)
    h.run([
      { id: "k", label: "1" },
      { id: "k", label: "2" },
    ])
    const firstNode = h.container.children[0]
    expect(h.warnings).toEqual(["k"])

    // Clearing parks the primary `k` and disposes the duplicate immediately.
    h.run([])
    expect(h.disposed).toEqual(["k"])
    expect(h.pool.size).toBe(1)
    expect(h.pool.get("k")!.node).toBe(firstNode)

    // Re-entering duplicate `k` reuses the pooled primary for one row and creates a fresh duplicate.
    h.created.length = 0
    h.run([
      { id: "k", label: "1b" },
      { id: "k", label: "2b" },
    ])
    expect(h.container.children[0]).toBe(firstNode)
    expect(h.created).toEqual(["k"])
    expect(h.pool.size).toBe(0)
  })

  it("clears the pool before disposing so re-entrant restores cannot reclaim a partially disposed row", () => {
    const h = pooledHarness(5)
    h.run([{ id: "a", label: "A" }])
    const originalNode = h.container.children[0]
    h.run([])
    expect(h.pool.size).toBe(1)

    let reenteredNode: FakeListNode | undefined
    h.clear((rec) => {
      // Pool must already be empty while dispose runs.
      expect(h.pool.size).toBe(0)
      h.run([{ id: "a", label: "A-reconnected" }])
      reenteredNode = h.container.children[0]
      h.disposed.push(String(rec.key))
    })

    expect(h.disposed).toEqual(["a"])
    expect(reenteredNode).toBeDefined()
    expect(reenteredNode).not.toBe(originalNode)
  })

  it("never parks rows when disconnected or when onPark disconnects the container", () => {
    // (a) onPark disconnects the container synchronously during park.
    const h1 = pooledHarness(5)
    h1.run([
      { id: "a", label: "A" },
      { id: "b", label: "B" },
    ])
    h1.setOnParkHook((rec) => {
      if (rec.key === "b") {
        h1.container.isConnected = false
        h1.clear()
      }
    })
    h1.run([])
    expect(h1.pool.size).toBe(0)
    expect(h1.disposed).toEqual(["a", "b"])

    // (b) Updating rows while already disconnected disposes instead of pooling.
    const h2 = pooledHarness(5)
    h2.run([{ id: "a", label: "A" }])
    h2.container.isConnected = false
    h2.run([])
    expect(h2.pool.size).toBe(0)
    expect(h2.disposed).toEqual(["a"])
  })

  it("restores the first occurrence for duplicate keys in production mode and reverse-order middle slices", () => {
    // Production mode (`warnDuplicate` omitted): [k, k] -> [] -> [k] must restore the first node.
    const prod = pooledHarness(5, true, false)
    prod.run([
      { id: "k", label: "first" },
      { id: "k", label: "second" },
    ])
    const firstNode = prod.container.children[0]
    prod.run([])
    expect(prod.pool.size).toBe(1)
    expect(prod.pool.get("k")!.node).toBe(firstNode)
    prod.run([{ id: "k", label: "restored" }])
    expect(prod.container.children[0]).toBe(firstNode)

    // Reverse-order middle slice: previous = [a], pool = { k: originalK }, next = [k1, a, k2].
    for (const warn of [true, false]) {
      const h = pooledHarness(5, true, warn)
      h.run([
        { id: "a", label: "A" },
        { id: "k", label: "K0" },
      ])
      const originalK = h.container.children[1]
      h.run([{ id: "a", label: "A" }])
      expect(h.pool.get("k")!.node).toBe(originalK)

      h.run([
        { id: "k", label: "K1" },
        { id: "a", label: "A" },
        { id: "k", label: "K2" },
      ])
      expect(h.container.children[0]).toBe(originalK)
      expect(h.container.children[2]).not.toBe(originalK)
      expect(h.getRecords()[0]!.key).toBe("k")
      expect(h.getRecords()[0]!.value.label).toBe("K1")
      expect((h.getRecords()[2] as { dup?: boolean }).dup).toBe(true)
    }
  })

  it("listenPooled aborts in-flight signals on park, suppresses parked events, and preserves once semantics", () => {
    const element = new FakeElement() as unknown as HTMLElement
    const k = createKernel(element, { shadow: false })
    connect(k)

    const target = new EventTarget()
    const record: { key: string; node: Node; parked?: boolean } = {
      key: "a",
      node: target as unknown as Node,
    }
    const signals: AbortSignal[] = []
    const hits: string[] = []
    const cleanupSignal = listenPooled(k, target, "focus", record, (_event, signal) => {
      signals.push(signal)
      hits.push("sig")
    })
    const onceHits: string[] = []
    const cleanupOnce = listenPooled(
      k,
      target,
      "custom",
      record,
      () => {
        onceHits.push("once")
      },
      { once: true },
    )

    // Active dispatch runs handler and issues live signal.
    target.dispatchEvent(new Event("focus"))
    expect(hits).toEqual(["sig"])
    expect(signals).toHaveLength(1)
    expect(signals[0]!.aborted).toBe(false)

    // Parking aborts in-flight signal immediately and suppresses subsequent events without burning `once`.
    record.parked = true
    cleanupSignal(true)
    expect(signals[0]!.aborted).toBe(true)
    target.dispatchEvent(new Event("focus"))
    target.dispatchEvent(new Event("custom"))
    expect(hits).toEqual(["sig"])
    expect(onceHits).toEqual([])

    // Restoring re-enables dispatch and preserves `once` for the first active run only.
    record.parked = false
    target.dispatchEvent(new Event("focus"))
    target.dispatchEvent(new Event("custom"))
    target.dispatchEvent(new Event("custom"))
    expect(hits).toEqual(["sig", "sig"])
    expect(signals[1]!.aborted).toBe(false)
    expect(onceHits).toEqual(["once"])

    // Full dispose aborts active signal and permanently removes listener.
    cleanupSignal()
    cleanupOnce()
    expect(signals[1]!.aborted).toBe(true)
    target.dispatchEvent(new Event("focus"))
    expect(hits).toEqual(["sig", "sig"])
  })

  it("listenPooled handles re-entrant parking in abortCurrent() and nested dispatch without orphaned controllers", () => {
    const element = new FakeElement() as unknown as HTMLElement
    const k = createKernel(element, { shadow: false })
    connect(k)

    // (a) Abort listener synchronously parks the row during re-invocation.
    const targetA = new EventTarget()
    const recordA: { key: string; node: Node; parked?: boolean } = {
      key: "a",
      node: targetA as unknown as Node,
    }
    let hitsA = 0
    const signalsA: AbortSignal[] = []
    let cleanupA: ((park?: boolean) => void) | undefined
    cleanupA = listenPooled(k, targetA, "focus", recordA, (_event, signal) => {
      hitsA += 1
      signalsA.push(signal)
      signal.addEventListener("abort", () => {
        recordA.parked = true
        cleanupA!(true)
      })
    })

    targetA.dispatchEvent(new Event("focus"))
    expect(hitsA).toBe(1)
    expect(signalsA[0]!.aborted).toBe(false)

    // Re-invoking aborts sig0 -> abort listener parks row -> handler MUST NOT run again.
    targetA.dispatchEvent(new Event("focus"))
    expect(hitsA).toBe(1)
    expect(signalsA).toHaveLength(1)
    expect(signalsA[0]!.aborted).toBe(true)
    expect(k.cold?.eventAbortControllers?.size ?? 0).toBe(0)
    cleanupA()

    // (b) Nested dispatch that parks the row leaves zero orphaned controllers.
    const targetB = new EventTarget()
    const recordB: { key: string; node: Node; parked?: boolean } = {
      key: "b",
      node: targetB as unknown as Node,
    }
    const signalsB: AbortSignal[] = []
    let depth = 0
    let cleanupB: ((park?: boolean) => void) | undefined
    cleanupB = listenPooled(k, targetB, "focus", recordB, (_event, signal) => {
      signalsB.push(signal)
      depth += 1
      if (depth === 1) {
        targetB.dispatchEvent(new Event("focus"))
      } else {
        recordB.parked = true
        cleanupB!(true)
      }
    })

    targetB.dispatchEvent(new Event("focus"))
    expect(signalsB).toHaveLength(2)
    expect(signalsB[0]!.aborted).toBe(true)
    expect(signalsB[1]!.aborted).toBe(true)
    expect(k.cold?.eventAbortControllers?.size ?? 0).toBe(0)
    cleanupB()

    // (c) Recursive synchronous redispatch inside every abort callback terminates cleanly
    // without runaway recursion or leaked controllers.
    const targetC = new EventTarget()
    const recordC: { key: string; node: Node; parked?: boolean } = {
      key: "c",
      node: targetC as unknown as Node,
    }
    const signalsC: AbortSignal[] = []
    let abortRedispatches = 0
    const cleanupC = listenPooled(k, targetC, "focus", recordC, (_event, signal) => {
      signalsC.push(signal)
      signal.addEventListener("abort", () => {
        abortRedispatches += 1
        if (abortRedispatches < 100) {
          targetC.dispatchEvent(new Event("focus"))
        }
      })
    })

    targetC.dispatchEvent(new Event("focus"))
    targetC.dispatchEvent(new Event("focus"))
    expect(signalsC).toHaveLength(2)
    expect(abortRedispatches).toBe(1)
    expect(signalsC[0]!.aborted).toBe(true)
    expect(signalsC[1]!.aborted).toBe(false)
    expect(k.cold?.eventAbortControllers?.size).toBe(1)

    recordC.parked = true
    cleanupC(true)
    expect(signalsC).toHaveLength(2)
    expect(abortRedispatches).toBe(2)
    expect(signalsC.every((s) => s.aborted)).toBe(true)
    expect(k.cold?.eventAbortControllers?.size ?? 0).toBe(0)
    cleanupC()
  })

  it("listenPooled keeps async { once: true } invocation signals alive across await until park or dispose", async () => {
    const element = new FakeElement() as unknown as HTMLElement
    const k = createKernel(element, { shadow: false })
    connect(k)

    const target = new EventTarget()
    const record: { key: string; node: Node; parked?: boolean } = {
      key: "once-async",
      node: target as unknown as Node,
    }
    let observedBeforeAwait: boolean | undefined
    let observedAfterAwait: boolean | undefined
    let capturedSignal: AbortSignal | undefined
    let runs = 0

    const cleanup = listenPooled(
      k,
      target,
      "focus",
      record,
      async (_event, signal) => {
        runs += 1
        capturedSignal = signal
        observedBeforeAwait = signal.aborted
        await Promise.resolve()
        observedAfterAwait = signal.aborted
      },
      { once: true },
    )

    target.dispatchEvent(new Event("focus"))
    // Second dispatch must be ignored since `{ once: true }` already fired.
    target.dispatchEvent(new Event("focus"))
    await Promise.resolve()
    expect(runs).toBe(1)
    expect(observedBeforeAwait).toBe(false)
    expect(observedAfterAwait).toBe(false)
    expect(capturedSignal!.aborted).toBe(false)

    // Parking must still abort the in-flight `{ once: true }` signal.
    record.parked = true
    cleanup(true)
    expect(capturedSignal!.aborted).toBe(true)
    expect(k.cold?.eventAbortControllers?.size ?? 0).toBe(0)
    cleanup()
  })

  it("handles synchronous disconnect+reconnect inside onPark without removeChild errors or stale pooling", () => {
    const h = pooledHarness(5)
    const a = { id: "a", label: "A" }
    const b = { id: "b", label: "B" }
    h.run([a, b])
    const nodeB = h.container.children[1]

    h.setOnParkHook((rec) => {
      if (rec.key === "a") {
        // Simulate synchronous disconnect -> clearKeyedPool -> reconnect -> re-render `[b]`.
        h.container.isConnected = false
        h.clear()
        h.container.isConnected = true
        h.run([b])
      }
    })

    h.run([b])
    expect(h.container.children).toEqual([nodeB])
    expect(h.pool.size).toBe(0)
    expect(h.disposed).toEqual(["a"])
  })

  it("marks all departing rows parked before invoking any onPark callback", () => {
    const h = pooledHarness(5)
    const a = { id: "a", label: "A" }
    const b = { id: "b", label: "B" }
    h.run([a, b])
    const recB = h.getRecords()[1]! as { parked?: boolean }

    let bParkedDuringAPark: boolean | undefined
    h.setOnParkHook((rec) => {
      if (rec.key === "a") {
        bParkedDuringAPark = recB.parked
      }
    })

    h.run([])
    expect(bParkedDuringAPark).toBe(true)
  })

  it("keeps primary ownership on the first duplicate key across suffix-eligible transitions", () => {
    for (const warn of [true, false]) {
      const h = pooledHarness(5, true, warn)
      h.run([
        { id: "a", label: "A" },
        { id: "k", label: "K0" },
      ])
      const originalK = h.container.children[1]

      // `[a, k] -> [x, k, k]`: suffix MUST NOT claim `originalK` for index 2.
      h.run([
        { id: "x", label: "X" },
        { id: "k", label: "K1" },
        { id: "k", label: "K2" },
      ])
      expect(h.container.children[1]).toBe(originalK)
      expect(h.container.children[2]).not.toBe(originalK)
      expect((h.getRecords()[1] as { dup?: boolean }).dup).toBeFalsy()
      expect((h.getRecords()[2] as { dup?: boolean }).dup).toBe(true)

      // `-> [] -> [k]` restores the exact original primary node.
      h.run([])
      expect(h.pool.get("k")!.node).toBe(originalK)
      h.run([{ id: "k", label: "K3" }])
      expect(h.container.children[0]).toBe(originalK)
    }
  })
})

describe("keyed list index (#579)", () => {
  type Row = { key: unknown; id: unknown }

  function keyedList(rows: () => Iterable<Row>, custom = false) {
    const k = createKernel(new FakeElement() as unknown as HTMLElement, {
      shadow: false,
      bitmask: true,
    })
    const updated: Row[] = []
    let reads = 0
    registerKeyedList<Row>(
      k,
      "sel",
      rows,
      (row) => updated.push(row),
      (row) => {
        reads += 1
        return custom ? row.id : row.key
      },
    )
    connect(k)
    return {
      select(previous: unknown, next: unknown) {
        reads = 0
        updated.length = 0
        markStateKeyedDirty(k, 1, 0, ["sel"], previous, next)
        flushSync(k)
        return { reads, updated: updated.slice() }
      },
    }
  }
  const makeRows = (count: number): Row[] =>
    Array.from({ length: count }, (_, index) => ({ key: index, id: `id-${index}` }))

  it("reads no row keys once a large list is indexed", () => {
    const rows = makeRows(5000)
    const list = keyedList(() => rows)
    // The first change scans; the second one on the same rows builds the index.
    expect(list.select(0, 1).updated).toEqual([rows[0], rows[1]])
    expect(list.select(1, 2)).toEqual({ reads: 5000, updated: [rows[1], rows[2]] })

    for (let index = 2; index < 50; index += 1) {
      expect(list.select(index, index + 1)).toEqual({
        reads: 0,
        updated: [rows[index], rows[index + 1]],
      })
    }
    expect(list.select(50, 50).updated).toEqual([rows[50]])
    expect(list.select("missing", undefined)).toEqual({ reads: 0, updated: [] })
  })

  it("follows a reconciled array with changed, removed and added keys", () => {
    let rows = makeRows(100)
    const list = keyedList(() => rows)
    list.select(0, 1)
    list.select(1, 2)
    expect(list.select(2, 3).reads).toBe(0)

    // Row 3 unmounts, row 4 takes the key 500, a new row takes over key 2.
    const removed = rows[3]
    rows = rows.filter((row) => row !== removed && row.key !== 2)
    rows[2]!.key = 500
    rows.push({ key: 2, id: "new" })
    for (let round = 0; round < 3; round += 1) {
      expect(list.select(3, 500).updated).toEqual([rows[2]])
      expect(list.select(2, 4).updated).toEqual([rows.at(-1)])
    }
  })

  it("updates every row of a duplicate or custom key", () => {
    const rows = makeRows(100)
    rows[7]!.key = 5
    rows[9]!.key = 5
    rows[11]!.key = Number.NaN
    const list = keyedList(() => rows)
    for (let round = 0; round < 3; round += 1) {
      expect(list.select(5, Number.NaN).updated).toEqual([rows[5], rows[7], rows[9], rows[11]])
    }
    const custom = keyedList(() => rows, true)
    for (let round = 0; round < 3; round += 1) {
      expect(custom.select("id-1", "id-2").updated).toEqual([rows[1], rows[2]])
    }
  })

  it("scans rows that are patched in place, like those of <Index>", () => {
    // Index rows have no `key` and stay in one array while their item changes.
    const rows = makeRows(100).map(({ id }) => ({ id })) as Row[]
    const list = keyedList(() => rows, true)
    for (let round = 0; round < 3; round += 1) list.select("id-1", "id-2")
    rows[1]!.id = "moved"
    expect(list.select("id-1", "moved").updated).toEqual([rows[1]])
  })

  it("scans the iterator of a virtual list", () => {
    const rows = new Map(makeRows(100).map((row) => [row.key, row]))
    const list = keyedList(() => rows.values())
    for (let round = 0; round < 3; round += 1) {
      expect(list.select(1, 2).updated).toEqual([rows.get(1), rows.get(2)])
    }
  })
})

describe("effect loop limit per kernel (#579)", () => {
  /** Kernels whose flush runs `next`, which may schedule other kernels. */
  function linked(count: number, next: (index: number, all: Kernel[]) => void) {
    const flushes = Array.from({ length: count }, () => 0)
    const all: Kernel[] = []
    for (let index = 0; index < count; index += 1) {
      all.push(
        createKernel(new FakeElement() as unknown as HTMLElement, {
          shadow: false,
          bitmask: true,
          update: () => {
            flushes[index]! += 1
            next(index, all)
          },
        }),
      )
    }
    return { all, flushes }
  }

  async function settle(turns: number) {
    for (let turn = 0; turn < turns; turn += 1) await Promise.resolve()
  }

  let reporter: ReturnType<typeof vi.fn<(error: unknown) => void>>
  beforeEach(() => {
    reporter = vi.fn<(error: unknown) => void>()
    vi.stubGlobal("reportError", reporter)
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it("finishes a chain through 120 distinct kernels", async () => {
    let started = false
    const { all, flushes } = linked(120, (index, kernels) => {
      if (started && index + 1 < kernels.length) markStateDirty(kernels[index + 1]!, 1)
    })
    for (const k of all) connect(k)
    flushes.fill(0)
    started = true

    markStateDirty(all[0]!, 1)
    await settle(200)

    expect(flushes).toEqual(all.map(() => 1))
    expect(reporter).not.toHaveBeenCalled()
  })

  it("stops and reports a cycle once while unrelated kernels go on", async () => {
    let started = false
    const { all, flushes } = linked(123, (index, kernels) => {
      if (!started) return
      // Kernels 0 to 2 are a cycle, the others a finite chain.
      if (index < 3) markStateDirty(kernels[(index + 1) % 3]!, 1)
      else if (index + 1 < kernels.length) markStateDirty(kernels[index + 1]!, 1)
    })
    for (const k of all) connect(k)
    flushes.fill(0)
    started = true

    markStateDirty(all[0]!, 1)
    markStateDirty(all[3]!, 1)
    await settle(600)

    expect(flushes.slice(3)).toEqual(all.slice(3).map(() => 1))
    expect(reporter).toHaveBeenCalledOnce()
    expect(String(reporter.mock.calls[0]![0])).toMatch(/effect update loop/)
    const stopped = flushes.slice(0, 3)
    expect(Math.max(...stopped)).toBeLessThanOrEqual(102)
    await settle(20)
    expect(flushes.slice(0, 3)).toEqual(stopped)

    // The skipped kernel kept its dirty source and gets a full budget again.
    started = false
    const pending = all.slice(0, 3).filter((k) => k.dirtyMask !== 0)
    expect(pending).toHaveLength(1)
    markStateDirty(pending[0]!, 2)
    await settle(5)
    expect(pending[0]!.dirtyMask).toBe(0)
  })
})

describe("depth-ordered global scheduler (#534)", () => {
  it("schedules only one microtask when many siblings become dirty in the same turn", async () => {
    const queueSpy = vi.spyOn(globalThis, "queueMicrotask")
    try {
      const flushes: number[] = []
      const siblings = Array.from({ length: 25 }, (_, i) => {
        const k = createKernel(new FakeElement() as unknown as HTMLElement, {
          shadow: false,
          bitmask: true,
          update: () => flushes.push(i),
        })
        connect(k)
        return k
      })
      flushes.length = 0
      queueSpy.mockClear()

      for (const sibling of siblings) markStateDirty(sibling, 1)

      expect(queueSpy).toHaveBeenCalledOnce()
      expect(flushes).toEqual([])

      await Promise.resolve()
      expect(flushes).toHaveLength(25)
    } finally {
      queueSpy.mockRestore()
    }
  })

  it("flushes parent before child once when both are dirtied in the same turn (child first)", async () => {
    const parentEl = new FakeElement() as FakeElement & {
      parentNode: Node | null
      [K]?: Kernel
    }
    const childEl = new FakeElement() as FakeElement & {
      parentNode: Node | null
      [K]?: Kernel
    }
    parentEl.parentNode = null
    childEl.parentNode = parentEl as unknown as Node

    const order: string[] = []
    let parentVal = "v1"
    let childVal = "c1"
    const childSpec = {
      shadow: false,
      bitmask: true,
      defaults: { label: "" },
      props: {
        label: {
          attribute: "label",
          bit: 1,
          coerce: (v: unknown) => String(v ?? ""),
          reflect: true,
        },
      },
      attrs: {
        label: { prop: "label", bit: 1, parse: (v: string | null) => v ?? "" },
      },
      update: (k: Kernel) => order.push(`child:${String(k.props.label)}:${childVal}`),
    }

    const parentKernel = createKernel(parentEl as unknown as HTMLElement, {
      shadow: false,
      bitmask: true,
      update: () => {
        order.push(`parent:${parentVal}`)
        setChildAttr(childEl as unknown as Element, "label", parentVal)
      },
    })
    parentEl[K] = parentKernel

    const childKernel = createKernel(childEl as unknown as HTMLElement, childSpec)
    childEl[K] = childKernel

    connect(parentKernel)
    connect(childKernel)
    expect(parentKernel.depth).toBe(0)
    expect(childKernel.depth).toBe(1)
    order.length = 0

    // Dirty child FIRST, then parent in the same turn.
    childVal = "c2"
    markStateDirty(childKernel, 2)
    parentVal = "v2"
    markStateDirty(parentKernel, 1)

    await Promise.resolve()

    // Parent flushed first, passed final prop "v2", and child flushed ONCE.
    expect(order).toEqual(["parent:v2", "child:v2:c2"])
  })

  it("refreshes depth on connectedMove and reconnect", async () => {
    const rootEl = new FakeElement() as FakeElement & { parentNode: Node | null; [K]?: Kernel }
    const midEl = new FakeElement() as FakeElement & { parentNode: Node | null; [K]?: Kernel }
    const leafEl = new FakeElement() as FakeElement & { parentNode: Node | null; [K]?: Kernel }
    rootEl.parentNode = null
    midEl.parentNode = rootEl as unknown as Node
    leafEl.parentNode = null

    const order: string[] = []
    const rootK = createKernel(rootEl as unknown as HTMLElement, {
      shadow: false,
      bitmask: true,
      update: () => order.push("root"),
    })
    const midK = createKernel(midEl as unknown as HTMLElement, {
      shadow: false,
      bitmask: true,
      update: () => order.push("mid"),
    })
    const leafK = createKernel(leafEl as unknown as HTMLElement, {
      shadow: false,
      bitmask: true,
      update: () => order.push("leaf"),
    })
    rootEl[K] = rootK
    midEl[K] = midK
    leafEl[K] = leafK

    connect(rootK)
    connect(midK)
    connect(leafK)
    expect(rootK.depth).toBe(0)
    expect(midK.depth).toBe(1)
    expect(leafK.depth).toBe(0)

    // Schedule leaf while at depth 0, then move it under mid via connectedMove.
    order.length = 0
    markStateDirty(leafK, 1)
    leafEl.parentNode = midEl as unknown as Node
    connectedMove(leafK)
    expect(leafK.depth).toBe(2)

    markStateDirty(midK, 1)
    markStateDirty(rootK, 1)

    await Promise.resolve()
    expect(order).toEqual(["root", "mid", "leaf"])

    // Disconnect and reconnect leaf back at root level.
    disconnect(leafK)
    leafEl.parentNode = null
    connect(leafK)
    expect(leafK.depth).toBe(0)
  })

  it("finds the parent component above a form that hides its parent", () => {
    // A form returns its field named "parentNode" before the inherited getter.
    const parents = new WeakMap<object, unknown>()
    class FakeForm {
      get [Symbol.toStringTag]() {
        return "HTMLFormElement"
      }
      get parentNode() {
        return parents.get(this)
      }
    }
    const outer = new FakeElement() as FakeElement & { parentNode: unknown; [K]?: Kernel }
    const inner = new FakeElement() as FakeElement & { parentNode: unknown; [K]?: Kernel }
    const form = new FakeForm()
    outer.parentNode = null
    inner.parentNode = form
    parents.set(form, outer)
    Object.defineProperty(form, "parentNode", {
      get: () => {
        throw new Error("read a form field")
      },
    })
    for (const element of [outer, inner]) {
      element[K] = createKernel(element as unknown as HTMLElement, { shadow: false })
      connect(element[K])
    }
    expect(inner[K]!.depth).toBe(1)
  })

  it("keeps external imperative prop setters synchronous outside a parent update pass", () => {
    class SyncHost extends FakeElement {}
    const spec = {
      shadow: false,
      bitmask: true,
      defaults: { count: 0 },
      props: {
        count: {
          attribute: "count",
          bit: 1,
          coerce: (v: unknown) => Number(v),
          reflect: true,
        },
      },
      attrs: {
        count: { prop: "count", bit: 1, parse: (v: string | null) => Number(v ?? 0) },
      },
    }
    defineProps(SyncHost as unknown as CustomElementConstructor, spec)
    const el = new SyncHost() as SyncHost & { count: number; [K]?: Kernel }
    const seen: number[] = []
    const k = createKernel(el as unknown as HTMLElement, {
      ...spec,
      update: (owner) => seen.push(Number(owner.props.count)),
    })
    el[K] = k
    connect(k)
    seen.length = 0

    el.count = 42
    // Updated synchronously before any microtask.
    expect(seen).toEqual([42])
    expect(el.getAttribute("count")).toBe("42")
  })
})

describe("monomorphic Kernel, lazy KernelCold, and cached sheets (#535)", () => {
  it("keeps a fixed monomorphic shape and cold === null for simple leaf components", () => {
    const el = new FakeElement() as unknown as HTMLElement
    const k = createKernel(el, {
      shadow: false,
      bitmask: true,
      hostId: false,
      update: () => undefined,
    })

    expect(k).toBeInstanceOf(Kernel)
    const initialKeys = Object.keys(k)
    expect(initialKeys).toEqual([
      "element",
      "spec",
      "root",
      "flags",
      "dirtyMask",
      "connection",
      "depth",
      "props",
      "cValid",
      "cold",
    ])
    expect(k.cold).toBeNull()

    connect(k)
    expect(k.cold).toBeNull()
    expect(Object.keys(k)).toEqual(initialKeys)

    markStateDirty(k, 1)
    flushSync(k)
    expect(k.cold).toBeNull()
    expect(Object.keys(k)).toEqual(initialKeys)

    disconnect(k)
    expect(k.cold).toBeNull()
    expect(Object.keys(k)).toEqual(initialKeys)

    // Cold bag allocates only when a cold feature is used.
    void lifecycleSignal(k)
    expect(k.cold).toBeInstanceOf(KernelCold)
    expect(Object.keys(k)).toEqual(initialKeys)
  })

  it("caches the 1-element stylesheet array in lazySheet() across mounts", () => {
    class FakeSheet {
      css = ""
      replaceSync(text: string) {
        this.css = text
      }
    }
    class FakeShadowRoot {
      adoptedStyleSheets: unknown[] = []
      querySelectorAll() {
        return []
      }
    }
    vi.stubGlobal("CSSStyleSheet", FakeSheet)
    vi.stubGlobal("ShadowRoot", FakeShadowRoot)
    try {
      const getSheets = lazySheet([":host { display: block; }"])
      const first = getSheets()
      const second = getSheets()
      expect(Array.isArray(first)).toBe(true)
      expect(first).toHaveLength(1)
      expect(second).toBe(first)

      const makeHost = () => {
        const root = new FakeShadowRoot()
        const host = new FakeElement()
        host.attachShadow = () => {
          host.shadowRoot = root as unknown as ShadowRoot
          return root as unknown as ShadowRoot
        }
        const k = createKernel(host as unknown as HTMLElement, {
          shadow: true,
          styles: getSheets,
        })
        connect(k)
        return root
      }

      const rootA = makeHost()
      const rootB = makeHost()
      expect(rootA.adoptedStyleSheets).toBe(first)
      expect(rootB.adoptedStyleSheets).toBe(first)
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
