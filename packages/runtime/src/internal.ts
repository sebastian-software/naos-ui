import { createNaosEvent, scheduleNaosUpdate } from "./runtime.js"

export { createTemplate } from "./template.js"

/**
 * Private-to-the-runtime instance slot used by compiler-generated element
 * shells. The symbol is exported so independently compiled packages can share
 * the same kernel without exposing fields on the Custom Element instance.
 */
export const K = Symbol("naos.kernel")

/** Hydration markers inside a native template live in its inert content fragment. */
export function findHydrationMarker(root: ParentNode, selector: string): Element | null {
  const match = root.querySelector(selector)
  if (match) return match
  for (const template of root.querySelectorAll("template")) {
    if (!template.content) continue
    const nested = findHydrationMarker(template.content, selector)
    if (nested) return nested
  }
  return null
}

export type DirtySources = ReadonlySet<string> | null
export type Cleanup = (() => void) | void
export type KernelNode = Element | Text

export type PropSpec = {
  attribute?: string
  source?: string
  coerce(value: unknown): unknown
  parse?(value: string | null): unknown
  reflect?: boolean
}

export type ComponentMetadata = {
  packageName: string
  packageVersion: string | null
  tagName: string
}

export type LazyStyleSheet = () => CSSStyleSheet
export type ClassValue =
  | string
  | number
  | null
  | undefined
  | boolean
  | readonly ClassValue[]
  | Readonly<Record<string, unknown>>

type StyleTarget = HTMLElement | SVGElement
type StylePropertiesCache = { styles: Set<string> }

/** Tracks the style representation last applied to one generated DOM node. */
export type StyleCache = StylePropertiesCache & { raw: boolean }

/** Tracks dynamic JSX spread values last applied to one generated DOM node. */
export type SpreadAttributeCache = StylePropertiesCache & {
  names: Set<string>
  listeners: Map<string, EventListener>
  raw: boolean
}

/**
 * Resolves compiler-owned paths in a cloned template fragment.
 *
 * Text holes are represented by inert comments in the static HTML because an
 * empty text node cannot be serialized into `template.innerHTML`. The helper
 * resolves every path before replacing those comments, keeping later sibling
 * paths stable while the fragment is still detached.
 */
export function resolveTemplateHoles(
  fragment: DocumentFragment,
  paths: readonly (readonly number[])[],
  textHoleIndexes: readonly number[],
): Array<Element | Text> {
  const holes = paths.map((path) => {
    let node: Node = fragment
    for (const index of path) {
      const child = node.childNodes[index]
      if (!child) {
        throw new Error(`Naos template hole is missing at child path ${path.join(".")}.`)
      }
      node = child
    }
    return node
  })

  for (const index of textHoleIndexes) {
    const placeholder = holes[index]
    if (!(placeholder instanceof Comment)) {
      throw new Error(`Naos template text hole ${index} is not a comment placeholder.`)
    }
    const text = document.createTextNode("")
    placeholder.replaceWith(text)
    holes[index] = text
  }

  return holes.map((hole, index) => {
    if (hole instanceof Element || hole instanceof Text) {
      return hole
    }
    throw new Error(`Naos template hole ${index} is not an Element or Text node.`)
  })
}

export type KernelSpec = {
  /** A Custom Element can opt into light DOM without changing kernel APIs. */
  shadow?: boolean
  /** Whether the compiler found a declarative shadow root before construction. */
  usesDeclarativeRoot?: boolean
  defaults?: Record<string, unknown>
  props?: Record<string, PropSpec>
  attrs?: Record<string, { prop: string; parse(value: string | null): unknown }>
  /** Maps a state source to the keyed selectors that depend on it. */
  keyedSelectors?: Record<string, readonly string[]>
  styles?: LazyStyleSheet
  initState?(kernel: Kernel): void
  mount?(kernel: Kernel): void
  hydrate?(kernel: Kernel): void
  initFormActions?(kernel: Kernel): void
  update?(kernel: Kernel, dirty: DirtySources): void
  effects?(kernel: Kernel, dirty: DirtySources): void
  syncFormValue?(kernel: Kernel, dirty: DirtySources): void
  connected?(kernel: Kernel): void
  disconnected?(kernel: Kernel): void
}

export type Kernel = {
  element: HTMLElement
  spec: KernelSpec
  root: HTMLElement | ShadowRoot
  usesDeclarativeRoot: boolean
  domPrepared?: boolean
  mounted: boolean
  dirty: Set<string>
  needsFullUpdate: boolean
  flushScheduled: boolean
  props: Record<string, unknown>
  state: Record<string, unknown>
  /** Component-owned nodes and caches, keyed by compiler-stable field names. */
  nodes: Record<string, unknown>
  refs: Record<string, Element | null>
  computed: Map<string, unknown>
  hostId: string
  lifecycleAbort: AbortController
  updateAbort: AbortController
  pendingUpdateResolvers: Array<(signal: AbortSignal) => void>
  queuedHostTasks: Array<() => void>
  eventAbortControllers: Set<AbortController>
  effectsConnected: boolean
  effectCleanups: Cleanup[]
  formEnhancements?: Array<() => () => void>
  stylesAdopted: boolean
  /** Runtime-owned keyed row bindings, indexed by selector/key tokens. */
  keyedBindings: KeyedRegistry
  internals?: ElementInternals
}

type KernelElement = HTMLElement & { [K]?: Kernel }
type StateAccessor<Value> = (() => Value) & {
  set(value: Value): void
  update(updater: (value: Value) => Value): void
}

const metadataKey = Symbol.for("naos.component.metadata")
const keyedBindingsKey = Symbol("naos.keyed.bindings")

type KeyedRecord = {
  [keyedBindingsKey]?: Map<string, string>
}

type KeyedRegistry = Map<string, Map<object, Map<string, () => void>>>

let registrationWarningEmitted = false

/** Creates the complete per-instance state record. */
export function createKernel(element: HTMLElement, spec: KernelSpec): Kernel {
  const existingRoot = element.shadowRoot
  const usesShadowRoot = spec.shadow ?? true
  const root = usesShadowRoot ? (existingRoot ?? element.attachShadow({ mode: "open" })) : element

  return {
    element,
    spec,
    root,
    usesDeclarativeRoot: spec.usesDeclarativeRoot ?? Boolean(existingRoot),
    mounted: false,
    dirty: new Set(),
    needsFullUpdate: true,
    flushScheduled: false,
    props: { ...spec.defaults },
    state: {},
    nodes: {},
    refs: {},
    computed: new Map(),
    hostId: "",
    lifecycleAbort: new AbortController(),
    updateAbort: new AbortController(),
    pendingUpdateResolvers: [],
    queuedHostTasks: [],
    eventAbortControllers: new Set(),
    effectsConnected: false,
    effectCleanups: [],
    stylesAdopted: false,
    keyedBindings: new Map(),
  }
}

/** Defines compiler-described props without adding a base-class API surface. */
export function defineProps(
  elementConstructor: CustomElementConstructor,
  spec: Pick<KernelSpec, "props">,
): void {
  for (const [name, definition] of Object.entries(spec.props ?? {})) {
    Object.defineProperty(elementConstructor.prototype, name, {
      configurable: true,
      get(this: KernelElement) {
        return requiredKernel(this).props[name]
      },
      set(this: KernelElement, value: unknown) {
        setProp(requiredKernel(this), definition.source ?? name, definition, value)
      },
    })
  }
}

/** Applies a public prop write, reflects it where applicable, then flushes. */
export function setProp(kernel: Kernel, name: string, definition: PropSpec, value: unknown): void {
  const nextValue = definition.coerce(value)
  kernel.props[name] = nextValue
  markDirty(kernel, name)

  if (definition.reflect && definition.attribute) {
    reflectProp(kernel.element, definition.attribute, nextValue)
  }

  flushSync(kernel)
}

/** Handles an observed-attribute change using the compiler-emitted table. */
export function attrChanged(
  kernel: Kernel,
  name: string,
  oldValue: string | null,
  newValue: string | null,
): void {
  if (oldValue === newValue) return

  const definition = kernel.spec.attrs?.[name]
  if (!definition) return

  kernel.props[definition.prop] = definition.parse(newValue)
  markDirty(kernel, definition.prop)
  flushSync(kernel)
}

/** Materializes the compiled DOM once, without starting connection effects or form callbacks. */
function prepareDom(kernel: Kernel): void {
  if (kernel.domPrepared) return
  if (!kernel.stylesAdopted) {
    adoptStyles(kernel)
    kernel.stylesAdopted = true
  }
  kernel.spec.initState?.(kernel)
  if (kernel.usesDeclarativeRoot) {
    kernel.spec.hydrate?.(kernel)
  } else {
    kernel.spec.mount?.(kernel)
  }
  // Hydration can remount before returning. Initialize against the final nodes.
  kernel.spec.initFormActions?.(kernel)
  kernel.domPrepared = true
}

/** Lets a custom element subclass wire its compiled shadow controls during construction. */
export function prepareShadow(element: HTMLElement): ShadowRoot {
  const kernel = requiredKernel(element)
  if (!(kernel.root instanceof ShadowRoot)) throw new Error("Expected a compiled shadow component.")
  prepareDom(kernel)
  return kernel.root
}

/** Runs the generated mount/hydration callbacks and the first render. */
export function connect(kernel: Kernel): void {
  if (!kernel.mounted) {
    ensureHostId(kernel)
    prepareDom(kernel)
    kernel.mounted = true
  } else {
    markAllDirty(kernel)
  }

  kernel.effectsConnected = true
  const signal = kernel.lifecycleAbort.signal
  for (const enhance of kernel.formEnhancements ?? []) {
    if (signal.aborted) break
    const cleanup = enhance()
    if (signal.aborted) cleanup()
    else signal.addEventListener("abort", cleanup, { once: true })
  }
  kernel.spec.connected?.(kernel)
  flushSync(kernel)
}

/** Records an enhancement after the generated DOM has mounted or hydrated. */
export function registerFormEnhancement(kernel: Kernel, enhance: () => () => void): void {
  const enhancements = (kernel.formEnhancements ??= [])
  enhancements.push(enhance)
}

/** Releases lifecycle-scoped work while preserving DOM for a later reconnect. */
export function disconnect(kernel: Kernel): void {
  kernel.effectsConnected = false
  kernel.flushScheduled = false
  kernel.spec.disconnected?.(kernel)
  abortEventHandlers(kernel)
  kernel.lifecycleAbort.abort()
  abortHostUpdateScope(kernel)
  cleanupEffects(kernel)
  kernel.lifecycleAbort = new AbortController()
}

/** Marks a compiler source as dirty and invalidates computed values. */
export function markDirty(kernel: Kernel, source: string): void {
  kernel.dirty.add(source)
  kernel.computed.clear()
}

/** Forces the next update pass to visit every generated binding. */
export function markAllDirty(kernel: Kernel): void {
  kernel.needsFullUpdate = true
  kernel.dirty.clear()
  kernel.computed.clear()
}

/** Schedules a coalesced microtask flush. */
export function scheduleFlush(kernel: Kernel): void {
  if (kernel.flushScheduled) return

  kernel.flushScheduled = true
  scheduleNaosUpdate(() => {
    if (!kernel.flushScheduled) return
    kernel.flushScheduled = false
    flush(kernel)
  })
}

/** Flushes pending work synchronously, cancelling a scheduled turn if present. */
export function flushSync(kernel: Kernel): void {
  kernel.flushScheduled = false
  flush(kernel)
}

/** Executes the generated update pipeline within one host-update scope. */
export function flush(kernel: Kernel): void {
  if (!kernel.mounted) return

  let flushError: unknown
  let didFail = false
  beginHostUpdateScope(kernel)

  try {
    const dirty = consumeDirtySources(kernel)
    kernel.computed.clear()
    kernel.spec.update?.(kernel, dirty)
    runKeyedBindings(kernel, dirty)
    kernel.spec.syncFormValue?.(kernel, dirty)
    if (kernel.effectsConnected) {
      kernel.spec.effects?.(kernel, dirty)
    }
  } catch (error) {
    flushError = error
    didFail = true
    markAllDirty(kernel)
  } finally {
    finishHostUpdateScope(kernel)
  }

  if (didFail) reportError(kernel, flushError)
}

/** Returns true when a generated guarded binding needs to run. */
export function shouldUpdate(dependencies: readonly string[] | null, dirty: DirtySources): boolean {
  if (dirty === null || dependencies === null) return true
  return dependencies.some((source) => dirty.has(source))
}

/** Returns a state accessor used by compiled `state()` bindings. */
export function stateAccessor<Value>(kernel: Kernel, name: string): StateAccessor<Value> {
  const read = (() => kernel.state[name] as Value) as StateAccessor<Value>

  read.set = (value) => {
    if (Object.is(kernel.state[name], value)) return
    const previousValue = kernel.state[name]
    kernel.state[name] = value
    markDirty(kernel, name)
    markKeyedSelectorsDirty(kernel, name, previousValue, value)
    scheduleFlush(kernel)
  }
  read.update = (updater) => {
    read.set(updater(read()))
  }

  return read
}

/** Returns a cached compiler-generated `computed()` accessor. */
export function computedAccessor<Value>(
  kernel: Kernel,
  name: string,
  compute: () => Value,
): () => Value {
  return () => {
    if (!kernel.computed.has(name)) {
      kernel.computed.set(name, compute())
    }
    return kernel.computed.get(name) as Value
  }
}

/** Creates a compiler-declared Custom Event emitter. */
export function emitter<Detail>(kernel: Kernel, name: string): { emit(detail: Detail): void } {
  return {
    emit(detail) {
      kernel.element.dispatchEvent(createNaosEvent(name, detail))
    },
  }
}

/** Returns the runtime-owned portion of the generated `host()` API. */
export function hostApi(kernel: Kernel): () => {
  id: string
  element: HTMLElement
  root: HTMLElement | ShadowRoot
  props: Record<string, unknown>
  signal: AbortSignal
  update(): Promise<AbortSignal>
  queueTask(task: () => void): void
  flushSync(): void
} {
  return () => ({
    id: kernel.hostId,
    element: kernel.element,
    root: kernel.root,
    props: kernel.props,
    signal: kernel.lifecycleAbort.signal,
    update: () =>
      new Promise((resolve) => {
        kernel.pendingUpdateResolvers.push(resolve)
        markAllDirty(kernel)
        scheduleFlush(kernel)
      }),
    queueTask: (task) => {
      kernel.queuedHostTasks.push(task)
      scheduleFlush(kernel)
    },
    flushSync: () => flushSync(kernel),
  })
}

/** Installs a component listener with an abort signal scoped to its latest run. */
export function listen(
  kernel: Kernel,
  node: EventTarget,
  type: string,
  handler: (event: Event, signal: AbortSignal) => void,
  options?: AddEventListenerOptions | boolean,
): () => void {
  let controller: AbortController | undefined
  const listener = (event: Event) => {
    controller?.abort()
    const nextController = new AbortController()
    controller = nextController
    kernel.eventAbortControllers.add(nextController)
    const signal = nextController.signal
    signal.addEventListener("abort", () => kernel.eventAbortControllers.delete(nextController), {
      once: true,
    })
    handler(event, signal)
  }
  node.addEventListener(type, listener, options)

  return () => {
    controller?.abort()
    node.removeEventListener(
      type,
      listener,
      typeof options === "boolean" ? options : options?.capture,
    )
  }
}

/** Runs one generated effect with cleanup and dependency gating. */
export function runEffect(
  kernel: Kernel,
  index: number,
  dirty: DirtySources,
  dependencies: readonly string[] | null,
  body: () => Cleanup,
): void {
  if (!shouldUpdate(dependencies, dirty)) return
  cleanupEffect(kernel, index)
  const cleanup = body()
  if (typeof cleanup === "function") {
    kernel.effectCleanups[index] = cleanup
  }
}

/** Writes or removes one native attribute using JSX's nullish/falsy semantics. */
export function setAttr(element: Element, name: string, value: unknown, removeFalse = true): void {
  if (value == null || (removeFalse && value === false)) {
    element.removeAttribute(name)
    return
  }
  element.setAttribute(name, String(value))
}

/** Joins JSX class values while preserving the authoring `clx()` semantics. */
export function clx(...inputs: ClassValue[]): string {
  const classes: string[] = []
  for (const input of inputs) {
    if (!input) continue
    if (typeof input === "string" || typeof input === "number") {
      classes.push(String(input))
      continue
    }
    if (Array.isArray(input)) {
      const nested = clx(...input)
      if (nested) classes.push(nested)
      continue
    }
    if (typeof input === "object") {
      for (const [name, active] of Object.entries(input)) {
        if (active) classes.push(name)
      }
    }
  }
  return classes.join(" ")
}

/** Applies a dynamic JSX `style={...}` value and preserves per-property cleanup. */
export function applyStyleValue(target: StyleTarget, cache: StyleCache, value: unknown): void {
  if (value !== null && typeof value === "object") {
    if (cache.raw) {
      target.removeAttribute("style")
      cache.raw = false
    }
    applySpreadStyles(target, cache, value)
    return
  }

  cache.styles.clear()
  if (value == null || value === false) {
    target.removeAttribute("style")
    cache.raw = false
    return
  }
  target.setAttribute("style", String(value))
  cache.raw = true
}

/** Applies a dynamic JSX spread and removes values that disappeared since its last update. */
export function applySpreadAttributes(
  target: StyleTarget,
  cache: SpreadAttributeCache,
  values: unknown,
): void {
  const next = values ?? {}
  const seen = new Set<string>()
  for (const [name, value] of Object.entries(next)) {
    seen.add(name)
    applySpreadValue(target, cache, name, value)
  }
  for (const name of Array.from(cache.names)) {
    if (!seen.has(name)) removeSpreadValue(target, cache, name)
  }
  cache.names = seen
}

function applySpreadValue(
  target: StyleTarget,
  cache: SpreadAttributeCache,
  name: string,
  value: unknown,
): void {
  const eventName = eventNameFromSpreadKey(name)
  if (eventName) {
    const previous = cache.listeners.get(name)
    if (previous) target.removeEventListener(eventName, previous)
    if (typeof value === "function") {
      const listener = value as EventListener
      target.addEventListener(eventName, listener)
      cache.listeners.set(name, listener)
    } else {
      cache.listeners.delete(name)
    }
    return
  }

  if (name === "style") {
    applyStyleValue(target, cache, value)
    return
  }

  const attributeName = attributeNameFromSpreadKey(name)
  if (value == null || (value === false && !attributeName.startsWith("aria-"))) {
    target.removeAttribute(attributeName)
  } else {
    const attributeValue = attributeName.startsWith("aria-")
      ? String(value)
      : value === true
        ? ""
        : String(value)
    target.setAttribute(attributeName, attributeValue)
  }
  if (name in target && !attributeName.startsWith("aria-") && !attributeName.startsWith("data-")) {
    try {
      ;(target as unknown as Record<string, unknown>)[name] = value == null ? "" : value
    } catch {}
  }
}

function removeSpreadValue(target: StyleTarget, cache: SpreadAttributeCache, name: string): void {
  const eventName = eventNameFromSpreadKey(name)
  if (eventName) {
    const previous = cache.listeners.get(name)
    if (previous) target.removeEventListener(eventName, previous)
    cache.listeners.delete(name)
    return
  }

  if (name === "style") {
    applyStyleValue(target, cache, null)
    return
  }

  const attributeName = attributeNameFromSpreadKey(name)
  target.removeAttribute(attributeName)
  if (name in target && !attributeName.startsWith("aria-") && !attributeName.startsWith("data-")) {
    try {
      ;(target as unknown as Record<string, unknown>)[name] = false
    } catch {}
  }
}

function applySpreadStyles(target: StyleTarget, cache: StylePropertiesCache, styles: object): void {
  const seen = new Set<string>()
  for (const [property, value] of Object.entries(styles)) {
    if (value == null || value === false) continue
    seen.add(property)
    setStyleProperty(target, property, String(value))
  }
  for (const property of Array.from(cache.styles)) {
    if (!seen.has(property)) setStyleProperty(target, property, null)
  }
  cache.styles = seen
}

function setStyleProperty(target: StyleTarget, property: string, value: string | null): void {
  if (property.startsWith("--")) {
    if (value == null) target.style.removeProperty(property)
    else target.style.setProperty(property, value)
    return
  }
  ;(target.style as unknown as Record<string, string>)[property] = value ?? ""
}

function attributeNameFromSpreadKey(name: string): string {
  if (name === "className") return "class"
  if (name === "htmlFor") return "for"
  return name
}

// Keep in sync with the compiler's `is_compound_dom_event()` mapping. Only
// known DOM events lose hyphens; custom event names preserve their boundaries.
const compoundDomEvents = new Set([
  "animation-cancel",
  "animation-end",
  "animation-iteration",
  "animation-start",
  "aux-click",
  "before-input",
  "before-match",
  "before-toggle",
  "can-play",
  "can-play-through",
  "composition-end",
  "composition-start",
  "composition-update",
  "context-lost",
  "context-menu",
  "context-restored",
  "cue-change",
  "dbl-click",
  "drag-end",
  "drag-enter",
  "drag-exit",
  "drag-leave",
  "drag-over",
  "drag-start",
  "duration-change",
  "focus-in",
  "focus-out",
  "form-data",
  "fullscreen-change",
  "fullscreen-error",
  "got-pointer-capture",
  "key-down",
  "key-press",
  "key-up",
  "loaded-data",
  "loaded-metadata",
  "load-start",
  "lost-pointer-capture",
  "mouse-down",
  "mouse-enter",
  "mouse-leave",
  "mouse-move",
  "mouse-out",
  "mouse-over",
  "mouse-up",
  "pointer-cancel",
  "pointer-down",
  "pointer-enter",
  "pointer-leave",
  "pointer-move",
  "pointer-out",
  "pointer-over",
  "pointer-raw-update",
  "pointer-up",
  "rate-change",
  "scroll-end",
  "security-policy-violation",
  "selection-change",
  "select-start",
  "slot-change",
  "time-update",
  "touch-cancel",
  "touch-end",
  "touch-move",
  "touch-start",
  "transition-cancel",
  "transition-end",
  "transition-run",
  "transition-start",
  "volume-change",
  "webkit-animation-end",
  "webkit-animation-iteration",
  "webkit-animation-start",
  "webkit-transition-end",
])

function eventNameFromSpreadKey(name: string): string | null {
  if (!/^on[A-Z]/.test(name)) return null
  const eventName = name
    .slice(2)
    .replace(/([A-Z])/g, "-$1")
    .replace(/^-/, "")
    .toLowerCase()
  return compoundDomEvents.has(eventName) ? eventName.replaceAll("-", "") : eventName
}

/** Caches one constructable sheet per generated module. */
export function lazySheet(sources: readonly string[]): LazyStyleSheet {
  let sheet: CSSStyleSheet | undefined
  return () => {
    if (!sheet) {
      sheet = new CSSStyleSheet()
      sheet.replaceSync(sources.join("\n"))
    }
    return sheet
  }
}

/** Attach a keyed node after reconciliation and release its binding on replacement, removal or disconnect. */
export function createRowRef<T extends Element>(kernel: Kernel, node: T) {
  type Callback = (node: T) => Cleanup
  type Binding = { callback: Callback; signal: AbortSignal; cleanup?: Cleanup }
  let active: Binding | undefined

  function release(): void {
    const binding = active
    if (!binding) return
    active = undefined
    binding.signal.removeEventListener("abort", release)
    if (typeof binding.cleanup === "function") binding.cleanup()
  }

  return (callback?: Callback | null): void => {
    if (!callback || !kernel.effectsConnected) {
      release()
      return
    }
    if (active?.callback === callback) return
    release()
    // A previous cleanup can disconnect the host or install another binding.
    if (active || !kernel.effectsConnected) return
    const binding: Binding = { callback, signal: kernel.lifecycleAbort.signal }
    active = binding
    binding.signal.addEventListener("abort", release, { once: true })
    try {
      const cleanup = callback(node)
      if (active === binding) binding.cleanup = cleanup
      else if (typeof cleanup === "function") cleanup()
    } catch (error) {
      if (active === binding) release()
      throw error
    }
  }
}

/** Reorders keyed DOM nodes in the compiler-provided order. */
export function reconcileKeyed(container: Node, nodes: readonly Node[]): void
/** Reconciles keyed records; record construction and patching remain generated. */
export function reconcileKeyed<Item, Key, Record extends { node: Node }>(
  container: Node,
  records: ReadonlyMap<Key, Record>,
  items: readonly Item[],
  keyOf: (item: Item, index: number) => Key,
  build: (item: Item, index: number) => Record,
  patch: (record: Record, item: Item, index: number) => void,
  dispose?: (record: Record) => void,
): Map<Key, Record>
export function reconcileKeyed<Item, Key, Record extends { node: Node }>(
  container: Node,
  recordsOrNodes: ReadonlyMap<Key, Record> | readonly Node[],
  items?: readonly Item[],
  keyOf?: (item: Item, index: number) => Key,
  build?: (item: Item, index: number) => Record,
  patch?: (record: Record, item: Item, index: number) => void,
  dispose?: (record: Record) => void,
): Map<Key, Record> | void {
  if (Array.isArray(recordsOrNodes)) {
    reconcileKeyedNodesByCursor(container, recordsOrNodes)
    return
  }

  const records = recordsOrNodes as ReadonlyMap<Key, Record>
  const nextRecords = new Map<Key, Record>()
  const nodes: Node[] = []

  for (let index = 0; index < items!.length; index += 1) {
    const item = items![index]!
    const key = keyOf!(item, index)
    const record = records.get(key) ?? build!(item, index)
    patch!(record, item, index)
    nextRecords.set(key, record)
    nodes.push(record.node)
  }

  reconcileKeyedNodesByCursor(container, nodes)

  if (dispose) {
    for (const [key, record] of records) {
      if (!nextRecords.has(key)) dispose(record)
    }
  }
  return nextRecords
}

let sharedInertDocument: Document | undefined

/**
 * Returns a document without a browsing context for building list row
 * prototypes. Custom elements created in it are not upgraded, so a prototype
 * never runs component code; `document.importNode()` of a prototype creates
 * and upgrades the real row.
 */
export function inertDocument(): Document {
  return (sharedInertDocument ??= document.implementation.createHTMLDocument(""))
}

type MoveParent = Node & { moveBefore?: (node: Node, child: Node | null) => void }

/**
 * Moves the container's keyed nodes from `previous` to `next` order with the
 * fewest DOM operations, without reading the DOM.
 *
 * The container must hold exactly the `previous` nodes, in that order, and
 * every node may appear at most once in each list. Without `previous` the
 * container's children are walked instead. `retained` is the number of `next`
 * nodes that are also in `previous`; zero lets a full replacement clear the
 * container in one step. Nodes that stay connected move with `moveBefore()`
 * where the platform supports it, so state such as focus survives a reorder.
 */
export function reconcileKeyedNodes(
  container: Node,
  next: readonly Node[],
  previous?: readonly Node[],
  retained = -1,
): void {
  if (!previous) {
    reconcileKeyedNodesByCursor(container, next)
    return
  }
  const previousLength = previous.length
  const nextLength = next.length
  if (previousLength === 0) {
    if (nextLength !== 0) insertNodes(container, next, 0, nextLength - 1, null)
    return
  }
  if (nextLength === 0 || retained === 0) {
    removeAllNodes(container, previous)
    if (nextLength !== 0) insertNodes(container, next, 0, nextLength - 1, null)
    return
  }

  const parent = container as MoveParent
  const movable = typeof parent.moveBefore === "function" && container.isConnected
  let previousStart = 0
  let previousEnd = previousLength - 1
  let nextStart = 0
  let nextEnd = nextLength - 1
  for (;;) {
    while (
      previousStart <= previousEnd &&
      nextStart <= nextEnd &&
      previous[previousStart] === next[nextStart]
    ) {
      previousStart += 1
      nextStart += 1
    }
    while (
      previousStart <= previousEnd &&
      nextStart <= nextEnd &&
      previous[previousEnd] === next[nextEnd]
    ) {
      previousEnd -= 1
      nextEnd -= 1
    }
    if (previousStart > previousEnd || nextStart > nextEnd) break
    // Two ends that traded places (a swap) need one move each, no lookup.
    if (previous[previousStart] === next[nextEnd]) {
      moveNode(parent, movable, previous[previousStart]!, nodeAt(next, nextEnd + 1))
      previousStart += 1
      nextEnd -= 1
      continue
    }
    if (previous[previousEnd] === next[nextStart]) {
      moveNode(parent, movable, previous[previousEnd]!, previous[previousStart]!)
      previousEnd -= 1
      nextStart += 1
      continue
    }
    break
  }

  if (previousStart > previousEnd) {
    if (nextStart <= nextEnd) {
      insertNodes(container, next, nextStart, nextEnd, nodeAt(next, nextEnd + 1))
    }
    return
  }
  if (nextStart > nextEnd) {
    for (let index = previousStart; index <= previousEnd; index += 1) {
      container.removeChild(previous[index]!)
    }
    return
  }
  reconcileMiddle(parent, movable, previous, previousStart, previousEnd, next, nextStart, nextEnd)
}

/** General case: remove dropped nodes, keep a longest increasing run in place, move the rest. */
function reconcileMiddle(
  container: MoveParent,
  movable: boolean,
  previous: readonly Node[],
  previousStart: number,
  previousEnd: number,
  next: readonly Node[],
  nextStart: number,
  nextEnd: number,
): void {
  const count = nextEnd - nextStart + 1
  const positions = new Map<Node, number>()
  for (let index = nextStart; index <= nextEnd; index += 1) {
    positions.set(next[index]!, index - nextStart)
  }
  const sources = new Int32Array(count).fill(-1)
  let moved = false
  let lastPosition = -1
  for (let index = previousStart; index <= previousEnd; index += 1) {
    const node = previous[index]!
    const position = positions.get(node)
    if (position === undefined) {
      container.removeChild(node)
      continue
    }
    sources[position] = index
    if (position < lastPosition) moved = true
    else lastPosition = position
  }

  const keep = new Uint8Array(count)
  if (moved) {
    markLongestIncreasingRun(sources, keep)
  } else {
    for (let index = 0; index < count; index += 1) {
      if (sources[index]! >= 0) keep[index] = 1
    }
  }

  let reference = nodeAt(next, nextEnd + 1)
  for (let index = count - 1; index >= 0; index -= 1) {
    const node = next[nextStart + index]!
    if (sources[index] === -1) container.insertBefore(node, reference)
    else if (keep[index] === 0) moveNode(container, movable, node, reference)
    reference = node
  }
}

/** Marks one longest strictly increasing subsequence of the retained source indexes. */
function markLongestIncreasingRun(sources: Int32Array, keep: Uint8Array): void {
  const count = sources.length
  const tails = new Int32Array(count)
  const links = new Int32Array(count)
  let length = 0
  for (let index = 0; index < count; index += 1) {
    const value = sources[index]!
    if (value < 0) continue
    let low = 0
    let high = length
    while (low < high) {
      const middle = (low + high) >> 1
      if (sources[tails[middle]!]! < value) low = middle + 1
      else high = middle
    }
    links[index] = low > 0 ? tails[low - 1]! : -1
    tails[low] = index
    if (low === length) length += 1
  }
  for (let index = length > 0 ? tails[length - 1]! : -1; index >= 0; index = links[index]!) {
    keep[index] = 1
  }
}

function nodeAt(nodes: readonly Node[], index: number): Node | null {
  return index < nodes.length ? nodes[index]! : null
}

function moveNode(
  container: MoveParent,
  movable: boolean,
  node: Node,
  reference: Node | null,
): void {
  if (movable) {
    try {
      container.moveBefore!(node, reference)
      return
    } catch {
      // A node in another root, or a platform restriction: fall back to a plain insert.
    }
  }
  container.insertBefore(node, reference)
}

function insertNodes(
  container: Node,
  nodes: readonly Node[],
  start: number,
  end: number,
  reference: Node | null,
): void {
  // One insertion per node, like before: a connecting child component sees
  // the rows before it, not the whole batch.
  for (let index = start; index <= end; index += 1) {
    container.insertBefore(nodes[index]!, reference)
  }
}

function removeAllNodes(container: Node, nodes: readonly Node[]): void {
  // The container is owned by the list; one clear is cheaper than a removal per node.
  if (container.firstChild === nodes[0] && container.lastChild === nodes[nodes.length - 1]) {
    container.textContent = ""
    return
  }
  for (const node of nodes) container.removeChild(node)
}

function reconcileKeyedNodesByCursor(container: Node, nodes: readonly Node[]): void {
  let cursor = container.firstChild
  for (const node of nodes) {
    if (cursor === node) {
      cursor = cursor.nextSibling
    } else {
      container.insertBefore(node, cursor)
    }
  }
  while (cursor) {
    const next = cursor.nextSibling
    container.removeChild(cursor)
    cursor = next
  }
}

/** Registers an individual keyed-selector binding for a generated list row. */
export function registerKeyedBinding(
  kernel: Kernel,
  selector: string,
  key: unknown,
  record: object & KeyedRecord,
  bindingName: string,
  update: () => void,
): void {
  const token = keyedSelectorToken(selector, key)
  const bindingsByName = (record[keyedBindingsKey] ??= new Map())
  const previousToken = bindingsByName.get(bindingName)
  if (previousToken && previousToken !== token) {
    unregisterKeyedBindingToken(kernel, previousToken, record, bindingName)
  }

  const registry = keyedRegistry(kernel)
  let records = registry.get(token)
  if (!records) {
    records = new Map()
    registry.set(token, records)
  }
  let bindings = records.get(record)
  if (!bindings) {
    bindings = new Map()
    records.set(record, bindings)
  }
  bindings.set(bindingName, update)
  bindingsByName.set(bindingName, token)
}

/** Removes all keyed-selector registrations owned by a list row record. */
export function unregisterKeyedBindings(kernel: Kernel, record: object & KeyedRecord): void {
  const bindingsByName = record[keyedBindingsKey]
  if (!bindingsByName) return
  for (const [bindingName, token] of bindingsByName) {
    unregisterKeyedBindingToken(kernel, token, record, bindingName)
  }
  bindingsByName.clear()
}

/** Registers a Custom Element with Naos's package/version conflict guard. */
export function defineComponent(
  tagName: string,
  elementConstructor: CustomElementConstructor,
  metadata: ComponentMetadata,
): void {
  Object.defineProperty(elementConstructor, metadataKey, {
    configurable: true,
    value: Object.freeze(metadata),
  })

  const registry = globalThis.customElements
  if (!registry) return

  const registered = registry.get(tagName)
  if (!registered) {
    registry.define(tagName, elementConstructor)
    return
  }
  if (registered === elementConstructor) return

  const registeredMetadata = (
    registered as typeof registered & {
      [metadataKey]?: ComponentMetadata
    }
  )[metadataKey]
  if (
    registeredMetadata?.packageName === metadata.packageName &&
    registeredMetadata?.packageVersion === metadata.packageVersion
  ) {
    return
  }
  if (registrationWarningEmitted) return

  registrationWarningEmitted = true
  const registeredOwner =
    registeredMetadata?.packageName && registeredMetadata.packageVersion
      ? `${registeredMetadata.packageName}@${registeredMetadata.packageVersion}`
      : "unknown"
  const attemptedOwner = metadata.packageVersion
    ? `${metadata.packageName}@${metadata.packageVersion}`
    : `${metadata.packageName}@unknown`
  console.warn(
    `naos-ui: <${metadata.tagName}> is already registered by ${registeredOwner} (attempted: ${attemptedOwner}). Running two versions of the same package on one page is not supported; the first registration wins.`,
  )
}

/** Resets module-scoped duplicate-registration warning state for isolated tests. */
export function resetRegistrationWarningForTesting(): void {
  registrationWarningEmitted = false
}

function requiredKernel(element: KernelElement): Kernel {
  const kernel = element[K]
  if (!kernel) {
    throw new Error("Naos property accessed before its kernel was created.")
  }
  return kernel
}

function reflectProp(element: HTMLElement, name: string, value: unknown): void {
  if (typeof value === "boolean") {
    if (value) element.setAttribute(name, "")
    else element.removeAttribute(name)
    return
  }
  const next = String(value)
  if (element.getAttribute(name) !== next) element.setAttribute(name, next)
}

function adoptStyles(kernel: Kernel): void {
  const styles = kernel.spec.styles
  if (!styles) return
  const sheet = styles()
  if (kernel.root instanceof ShadowRoot) {
    kernel.root.adoptedStyleSheets = [sheet]
    return
  }

  const root = kernel.element.getRootNode()
  if ("adoptedStyleSheets" in root) {
    const styleRoot = root as Document | ShadowRoot
    if (!styleRoot.adoptedStyleSheets.includes(sheet)) {
      // A light-DOM sheet belongs to the document/shadow root, not one element;
      // retain it so reconnecting or unmounting one instance cannot affect peers.
      styleRoot.adoptedStyleSheets = [...styleRoot.adoptedStyleSheets, sheet]
    }
  }
}

function consumeDirtySources(kernel: Kernel): DirtySources {
  if (kernel.needsFullUpdate) {
    kernel.needsFullUpdate = false
    kernel.dirty.clear()
    return null
  }
  const dirty = kernel.dirty
  kernel.dirty = new Set()
  return dirty
}

function beginHostUpdateScope(kernel: Kernel): void {
  kernel.updateAbort.abort()
  kernel.updateAbort = new AbortController()
}

function finishHostUpdateScope(kernel: Kernel): void {
  const signal = kernel.updateAbort.signal
  const resolvers = kernel.pendingUpdateResolvers
  kernel.pendingUpdateResolvers = []
  for (const resolve of resolvers) resolve(signal)

  const tasks = kernel.queuedHostTasks
  kernel.queuedHostTasks = []
  for (const task of tasks) {
    try {
      task()
    } catch (error) {
      reportError(kernel, error)
    }
  }
}

function abortHostUpdateScope(kernel: Kernel): void {
  kernel.updateAbort.abort()
  const signal = kernel.updateAbort.signal
  const resolvers = kernel.pendingUpdateResolvers
  kernel.pendingUpdateResolvers = []
  for (const resolve of resolvers) resolve(signal)
  kernel.queuedHostTasks = []
  kernel.updateAbort = new AbortController()
}

function abortEventHandlers(kernel: Kernel): void {
  for (const controller of Array.from(kernel.eventAbortControllers)) controller.abort()
  kernel.eventAbortControllers.clear()
}

function cleanupEffects(kernel: Kernel): void {
  for (let index = 0; index < kernel.effectCleanups.length; index += 1) {
    cleanupEffect(kernel, index)
  }
}

function cleanupEffect(kernel: Kernel, index: number): void {
  const cleanup = kernel.effectCleanups[index]
  if (typeof cleanup === "function") cleanup()
  kernel.effectCleanups[index] = undefined
}

export function reportError(kernel: Kernel, error: unknown): void {
  kernel.element.dispatchEvent(createNaosEvent("naos-error", { error }))
  const reporter = globalThis.reportError
  if (typeof reporter === "function") {
    reporter.call(globalThis, error)
    return
  }
  setTimeout(() => {
    throw error
  }, 0)
}

export function ensureHostId(kernel: Kernel): void {
  if (kernel.hostId) return
  if (kernel.element.id) {
    kernel.hostId = kernel.element.id
    return
  }
  const root = kernel.element.getRootNode()
  const siblings =
    typeof (root as ParentNode).querySelectorAll === "function"
      ? Array.from((root as ParentNode).querySelectorAll(kernel.element.localName))
      : []
  const index = siblings.indexOf(kernel.element)
  kernel.hostId = `${kernel.element.localName}-${index < 0 ? 1 : index + 1}`
}

function markKeyedSelectorsDirty(
  kernel: Kernel,
  source: string,
  previousValue: unknown,
  nextValue: unknown,
): void {
  if (Object.is(previousValue, nextValue)) return
  const selectors = kernel.spec.keyedSelectors?.[source]
  if (!selectors || kernel.keyedBindings.size === 0) return
  for (const selector of selectors) {
    kernel.dirty.add(keyedSelectorToken(selector, previousValue))
    kernel.dirty.add(keyedSelectorToken(selector, nextValue))
  }
}

function keyedSelectorToken(selector: string, key: unknown): string {
  const type = key === null ? "null" : typeof key
  return `@naos-ui:keyed:${selector}:${type}:${String(key)}`
}

function keyedRegistry(kernel: Kernel): KeyedRegistry {
  return kernel.keyedBindings
}

function unregisterKeyedBindingToken(
  kernel: Kernel,
  token: string,
  record: object,
  bindingName: string,
): void {
  const records = keyedRegistry(kernel).get(token)
  if (!records) return
  const bindings = records.get(record)
  if (!bindings) return
  bindings.delete(bindingName)
  if (bindings.size === 0) records.delete(record)
  if (records.size === 0) keyedRegistry(kernel).delete(token)
}

function runKeyedBindings(kernel: Kernel, dirty: DirtySources): void {
  if (dirty === null) return
  const registry = keyedRegistry(kernel)
  for (const source of dirty) {
    const records = registry.get(source)
    if (!records) continue
    for (const bindings of Array.from(records.values())) {
      for (const update of Array.from(bindings.values())) update()
    }
  }
}
