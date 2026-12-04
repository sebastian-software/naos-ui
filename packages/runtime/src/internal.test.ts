import { beforeEach, describe, expect, it, vi } from "vitest"

import {
  K,
  type Kernel,
  applySpreadAttributes,
  applyStyleValue,
  attrChanged,
  clx,
  computedAccessor,
  connect,
  createKernel,
  createRowRef,
  defineComponent,
  defineProps,
  disconnect,
  findHydrationMarker,
  flushSync,
  hostApi,
  lifecycleSignal,
  listen,
  markAllDirty,
  prepareShadow,
  registerFormEnhancement,
  registerKeyedBinding,
  reconcileKeyed,
  reportError,
  resetRegistrationWarningForTesting,
  resolveTemplateHoles,
  runEffect,
  setAttr,
  setStyleProp,
  shouldUpdate,
  stateAccessor,
  unregisterKeyedBindings,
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

    attrChanged(instanceKernel, "count", "4", "6")
    expect(instanceKernel.props.count).toBe(6)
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
    lifecycleSignal(instanceKernel).addEventListener("abort", () => {
      element.setAttribute("data-effect", "aborted")
    })
    ;(instanceKernel.effectCleanups ??= []).push(() => element.removeAttribute("data-effect"))

    disconnect(instanceKernel)

    expect(element.getAttribute("data-effect")).toBeNull()
    expect(instanceKernel.effectCleanups).toEqual([undefined])
  })

  it("cancels a queued flush when disconnecting", async () => {
    const update = vi.fn()
    const instanceKernel = kernel({ update })
    instanceKernel.mounted = true
    instanceKernel.state.count = 0

    stateAccessor<number>(instanceKernel, "count").set(1)
    expect(instanceKernel.flushScheduled).toBe(true)

    disconnect(instanceKernel)
    await Promise.resolve()

    expect(instanceKernel.flushScheduled).toBe(false)
    expect(update).not.toHaveBeenCalled()
  })

  it("batches state updates and invalidates computed values", () => {
    const updates: Array<ReadonlySet<string> | null> = []
    const instanceKernel = kernel({
      update: (_kernel, dirty) => updates.push(dirty),
    })
    instanceKernel.mounted = true
    const count = stateAccessor<number>(instanceKernel, "count")
    const doubled = computedAccessor(instanceKernel, "doubled", () => count() * 2)

    instanceKernel.state.count = 1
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
    instanceKernel.mounted = true
    instanceKernel.needsFullUpdate = false
    instanceKernel.state.selected = "a"
    const updates: string[] = []
    const recordA = {}
    const recordB = {}
    registerKeyedBinding(instanceKernel, "isSelected", "a", recordA, "selected", () => {
      updates.push("a")
    })
    registerKeyedBinding(instanceKernel, "isSelected", "b", recordB, "selected", () => {
      updates.push("b")
    })

    stateAccessor<string>(instanceKernel, "selected").set("b")
    flushSync(instanceKernel)

    expect(updates).toEqual(["a", "b"])
    unregisterKeyedBindings(instanceKernel, recordA)
    unregisterKeyedBindings(instanceKernel, recordB)
    expect(instanceKernel.keyedBindings).toHaveLength(0)
  })

  it("keeps host update scopes, queued tasks, and failures kernel-owned", async () => {
    const instanceKernel = kernel()
    instanceKernel.mounted = true
    const reporter = vi.fn()
    vi.stubGlobal("reportError", reporter)
    const api = hostApi(instanceKernel)()
    const update = api.update()
    const task = vi.fn(() => {
      throw new Error("queued failure")
    })
    api.queueTask(task)

    flushSync(instanceKernel)

    await expect(update).resolves.toBe(instanceKernel.updateAbort?.signal)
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
    expect(instanceKernel.eventAbortControllers).toBeNull()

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
    expect(instanceKernel.eventAbortControllers?.size).toBe(1)
    target.dispatchEvent(new Event("change"))
    expect(instanceKernel.eventAbortControllers?.size).toBe(1)
    disconnect(instanceKernel)

    expect(signals.map((signal) => signal.aborted)).toEqual([true, true])
    const reason: unknown = signals[1]?.reason
    expect(reason).toBeInstanceOf(DOMException)
    expect((reason as DOMException).name).toBe("AbortError")
    expect(instanceKernel.eventAbortControllers).toBeNull()
  })

  it("creates lifecycle and update controllers only when a signal is requested", async () => {
    const update = vi.fn()
    const instanceKernel = kernel({ update })
    expect(instanceKernel.lifecycleAbort).toBeNull()
    expect(instanceKernel.updateAbort).toBeNull()

    connect(instanceKernel)
    flushSync(instanceKernel)
    disconnect(instanceKernel)
    expect(update).toHaveBeenCalledTimes(2)
    expect(instanceKernel.lifecycleAbort).toBeNull()
    expect(instanceKernel.updateAbort).toBeNull()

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
    expect(instanceKernel.updateAbort).toBeNull()

    disconnect(instanceKernel)
    expect(firstSignal.aborted).toBe(true)
    expect((firstSignal.reason as DOMException).name).toBe("AbortError")
    const nextSignal = api().signal
    expect(nextSignal).not.toBe(firstSignal)
    expect(nextSignal.aborted).toBe(false)
  })

  it("resolves pending host updates with an aborted signal on disconnect", async () => {
    const instanceKernel = kernel()
    connect(instanceKernel)
    const pending = hostApi(instanceKernel)().update()
    disconnect(instanceKernel)

    const signal = await pending
    expect(signal.aborted).toBe(true)
    expect(instanceKernel.pendingUpdateResolvers).toBeNull()
    expect(instanceKernel.updateAbort).toBeNull()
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
    expect(hostApi(instanceKernel)().signal.aborted).toBe(false)
  })

  it("derives the host id on first connection unless the compiler proved it unread", () => {
    const withId = kernel()
    connect(withId)
    expect(withId.hostId).toBe("x-kernel-1")
    expect(hostApi(withId)().id).toBe("x-kernel-1")

    const element = new FakeElement()
    element.getRootNode = () => {
      throw new Error("the root-local order must not be read")
    }
    const withoutId = createKernel(element as unknown as HTMLElement, {
      shadow: false,
      hostId: false,
    })
    connect(withoutId)
    expect(withoutId.hostId).toBe("")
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
    expect(instanceKernel.state).toBe(state)
    expect(instanceKernel.computed).toBeNull()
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
    expect(instanceKernel.eventAbortControllers?.size).toBe(1)

    dispose()
    expect(signals[2]?.aborted).toBe(true)
    expect(instanceKernel.eventAbortControllers?.size).toBe(0)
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
    expect(instanceKernel.queuedHostTasks).toBeNull()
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
    expect(instanceKernel.queuedHostTasks).toBeNull()
  })

  it("runs dependency-gated effects and replaces their cleanup", () => {
    const instanceKernel = kernel()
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
})
