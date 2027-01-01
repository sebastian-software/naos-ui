import { createNaosEvent, type EventInitOptions, scheduleNaosUpdate } from "./runtime.js"

export { createTemplate } from "./template.js"

/**
 * Private-to-the-runtime instance slot used by compiler-generated element
 * shells. The symbol is exported so independently compiled packages can share
 * the same kernel without exposing fields on the Custom Element instance.
 */
export const K = Symbol("naos.kernel")

/**
 * Hydration markers inside a native template live in its inert content fragment.
 * Output of earlier compilers looks up each marker with this; current output
 * resolves them all at once with {@link hydrationNodes}.
 */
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

/**
 * Marker nodes of one prerendered component by marker name, resolved in one
 * pass. Node (`nodeN...`) and text (`textN`) names never overlap.
 */
export type HydrationMarkers = Map<string, Node> & {
  /** The component's shadow root, or its host in light DOM, for mismatch errors. */
  root?: ParentNode
}

/**
 * Collects every `data-naos-node` element and `<!--naos:textN-->` comment
 * marker below `root` with one `TreeWalker` pass per scope. The first marker
 * in document order wins, and markers in a native template's inert content
 * come after the tree that holds the template, depth first, as with
 * {@link findHydrationMarker}.
 */
export function hydrationMarkers(root: ParentNode): HydrationMarkers {
  const markers: HydrationMarkers = new Map()
  markers.root = root
  eachMarker(root, (name, node) => {
    if (!markers.has(name)) markers.set(name, node)
  })
  return markers
}

/**
 * Whether `node` looks up a property name among its named elements first, as
 * forms and documents do. That costs time per field of a form, and a field
 * named "style" hides `form.style`. A symbol skips that lookup.
 */
function hasNamedElements(node: object): boolean {
  const tag = (node as { [Symbol.toStringTag]?: string })[Symbol.toStringTag]
  return tag === "HTMLFormElement" || tag === "HTMLDocument"
}

/** `node[name]`, but never an element of that name in a form or document. */
function member<Target extends object, Name extends keyof Target>(
  node: Target,
  name: Name,
): Target[Name] {
  return hasNamedElements(node)
    ? (Reflect.get(Object.getPrototypeOf(node) as object, name, node) as Target[Name])
    : node[name]
}

/** `member(node, "parentNode")` with a direct read for the frequent case. */
function parentOf(node: Node): Node | null {
  return hasNamedElements(node) ? member(node, "parentNode") : node.parentNode
}

/** Visits the marked nodes in the order that {@link hydrationMarkers} describes. */
function eachMarker(root: ParentNode, visit: (name: string, node: Node) => void): void {
  const scopes: Node[] = [root]
  for (let scope; (scope = scopes.pop());) {
    const templates: ParentNode[] = []
    // 129 = NodeFilter.SHOW_ELEMENT (1) | NodeFilter.SHOW_COMMENT (128).
    const walker = document.createTreeWalker(scope, 129)
    for (let node; (node = walker.nextNode());) {
      let name: string | null = null
      // 8 is Node.COMMENT_NODE. Not compared with 1: a field named "nodeType"
      // replaces the 1 of its form, but nothing can replace the 8.
      if (node.nodeType === 8) {
        const data = (node as Comment).data
        if (data.startsWith("naos:")) name = data.slice(5)
      } else {
        name = (node as Element).getAttribute("data-naos-node")
        // Only an HTML <template> holds inert content; `<meta content>` or a
        // component's `content` prop must not be walked.
        if ((node as Element).localName === "template") {
          const content = (node as HTMLTemplateElement).content
          if (content) templates.push(content)
        }
      }
      if (name !== null) visit(name, node)
    }
    // Popped first to last: each template's content, then its own templates.
    scopes.push(...templates.reverse())
  }
}

function hydrationMismatch(owner: { root?: ParentNode }, reason: string): Error {
  // A light-DOM root is the host element itself; a shadow root has no
  // localName. Reading localName first keeps a `host` prop out of the way.
  const root = owner.root as (ParentNode & { host?: Element; localName?: string }) | undefined
  return new Error(
    `Naos hydration mismatch for <${root?.localName ?? root?.host?.localName}>: ${reason}.`,
  )
}

/** The prerendered element carrying `data-naos-node="<marker>"`. */
export function hydrationElement(markers: HydrationMarkers, marker: string): Element {
  return markedElement(markers, marker, markers.get(marker))
}

function markedElement(
  owner: { root?: ParentNode },
  marker: string,
  element: Node | undefined,
): Element {
  if (!element || element.nodeType === 8) {
    throw hydrationMismatch(owner, `missing [data-naos-node="${marker}"]`)
  }
  return element as Element
}

/**
 * The text node bounded by `<!--naos:<marker>-->...<!--/-->`. Both comment
 * markers are removed after adoption so the hydrated tree matches a client
 * mount structurally; an empty range gets a new empty text node.
 */
export function hydrationText(markers: HydrationMarkers, marker: string): Text {
  return markedText(markers, marker, markers.get(marker))
}

function markedText(owner: { root?: ParentNode }, marker: string, start: Node | undefined): Text {
  if (!start || start.nodeType !== 8) {
    throw hydrationMismatch(owner, `missing <!--naos:${marker}-->`)
  }
  let node = start.nextSibling
  // 3 is Node.TEXT_NODE, 8 is Node.COMMENT_NODE.
  const hasText = node?.nodeType === 3
  const end = hasText ? node!.nextSibling : node
  if (end?.nodeType !== 8 || (end as Comment).data !== "/") {
    throw hydrationMismatch(owner, `expected text for <!--naos:${marker}-->`)
  }
  if (!hasText) (start as ChildNode).after((node = document.createTextNode("")))
  ;(start as ChildNode).remove()
  ;(end as ChildNode).remove()
  return node as Text
}

/**
 * The single text child of a text-only element (`<textarea>`, `<style>`, ...).
 * An empty parent gets a new empty text node.
 */
export function hydrationChildText(markers: { root?: ParentNode }, parent: Element): Text {
  let node = parent.firstChild
  if (!node) parent.append((node = document.createTextNode("")))
  // 3 is Node.TEXT_NODE.
  if (node.nodeType !== 3 || node.nextSibling) {
    throw hydrationMismatch(markers, `expected one text child in <${parent.localName}>`)
  }
  return node as Text
}

/** The markers behind each `names` list, since every instance passes the same one. */
const markerIndexes = /* @__PURE__ */ new Map<string, Map<string, number>>()

/**
 * Resolves the nodes of a prerendered component in one pass. `names` lists
 * them separated by spaces: `3` is the element marked `node3`, `text2` the text
 * of that marker, and `>0` the only text child of the first element in the
 * list. They resolve in that order, since adopting a text removes its marker
 * comments, which a mismatch in an earlier one has to see. A list with `>`
 * needs {@link hydrationChildText}, which other components can then omit.
 */
export function hydrationNodes(
  root: ParentNode,
  names: string,
  childText?: typeof hydrationChildText,
): KernelNode[] {
  let indexes = markerIndexes.get(names)
  if (!indexes) {
    indexes = new Map(
      names.split(" ").map((name, index) => [/^\d/.test(name) ? `node${name}` : name, index]),
    )
    markerIndexes.set(names, indexes)
  }
  const nodes: Node[] = []
  eachMarker(root, (name, node) => {
    const index = indexes.get(name)
    if (index !== undefined) nodes[index] ??= node
  })
  const owner = { root }
  indexes.forEach((index, name) => {
    nodes[index] =
      name[0] === ">"
        ? childText!(owner, nodes[+name.slice(1)] as Element)
        : (name[0] === "t" ? markedText : markedElement)(owner, name, nodes[index])
  })
  return nodes as KernelNode[]
}

export type DirtySources = ReadonlySet<string> | null
export type Cleanup = (() => void) | void
export type KernelNode = Element | Text

export type PropSpec = {
  attribute?: string
  source?: string
  /** Compile-time SMI bit (`1 << index`) for sources 0..30. */
  bit?: number
  /** Compile-time bitmask of `computed()` slots invalidated by this prop. */
  cMask?: number
  coerce(value: unknown): unknown
  parse?(value: string | null): unknown
  reflect?: boolean
}

export type ComponentMetadata = {
  packageName: string
  packageVersion: string | null
  tagName: string
}

export type LazyStyleSheet = () => CSSStyleSheet[]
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
      const child = member(node, "childNodes")[index]
      if (!child) {
        throw new Error(`Naos template hole is missing at child path ${path.join(".")}.`)
      }
      node = child
    }
    return node
  })

  for (const index of textHoleIndexes) {
    const placeholder = holes[index]
    if (placeholder instanceof Text) continue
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

type AttrSpec = {
  prop: string
  bit?: number
  cMask?: number
  parse(value: string | null): unknown
}

/**
 * What the runtime needs from a component. It calls every callback with the
 * element as `this`. Output of earlier compilers finds it on the kernel.
 */
export type KernelSpec = {
  /** A Custom Element can opt into light DOM without changing kernel APIs. */
  shadow?: boolean
  /** Whether the compiler found a declarative shadow root before construction. */
  usesDeclarativeRoot?: boolean
  /**
   * `false` when the compiler proved that the component cannot read `host().id`.
   * The id is derived lazily on its first read, so this is only a hint that
   * older compiler output still emits.
   */
  hostId?: boolean
  defaults?: Record<string, unknown>
  props?: Record<string, PropSpec>
  attrs?: Record<string, AttrSpec>
  /** Maps a state source to the keyed selectors that depend on it. */
  keyedSelectors?: Record<string, readonly string[]>
  /**
   * Whether a hydration mismatch rebuilds the DOM with `mount()` instead of
   * throwing. Output of earlier compilers does this in its own `hydrate()`.
   */
  remount?: boolean
  /** True when generated callbacks accept `(kernel, dirtyMask, dirtyOverflow)`. */
  bitmask?: boolean
  styles?: LazyStyleSheet
  delegatesFocus?: boolean
  initState?(kernel: Kernel): void
  mount?(kernel: Kernel): void
  /** Finds the prerendered nodes. Absent when the component needs none of them. */
  hydrate?(kernel: Kernel): void
  /** Applies refs and adds listeners once the nodes are mounted or hydrated. */
  wire?(kernel: Kernel): void
  initFormActions?(kernel: Kernel): void
  update?(kernel: Kernel, dirty: DirtySources, overflow?: DirtySources): void
  effects?(kernel: Kernel, dirty: DirtySources, overflow?: DirtySources): void
  syncFormValue?(kernel: Kernel, dirty: DirtySources, overflow?: DirtySources): void
  connected?(kernel: Kernel): void
  disconnected?(kernel: Kernel): void
  // The remaining callbacks belong to `formControl()`. Those that return a
  // function hand out the authored callback for one call.
  formValue?(internals: ElementInternals, dirty: DirtySources, overflow?: DirtySources): void
  formDisabled?(disabled: boolean): void
  validate?(internals: ElementInternals): unknown
  afterValidate?(internals: ElementInternals): unknown
  reset?(): () => unknown
  restore?(): (state: unknown, mode: unknown) => unknown
  /** Set by {@link defineFormModel}. */
  adoptFormValue?(element: HTMLElement): void
}

const F_MOUNTED = 1
const F_STRUCTURAL_ONLY = 2
const F_NON_STRUCTURAL = 4
const F_FLUSH_SCHEDULED = 8
const F_PROP_FLUSH_QUEUED = 16
const F_EFFECTS_CONNECTED = 32
const F_STYLES_ADOPTED = 64
const F_DECLARATIVE_ROOT = 128
const F_DOM_PREPARING = 256
const F_DOM_PREPARED = 512
const F_IN_QUEUE = 1024
/** A new branch is being built, or new branches are being inserted: no update can run. */
const F_BRANCHES_LOCKED = 2048
/**
 * An update has built branches. Until it has inserted them and updated what
 * that changed, updates in between only write their bindings.
 */
const F_BRANCH_PASS = 4096
/** Something asked for an update while none could run. */
const F_FLUSH_MISSED = 8192

/** Bit flags packed into `Kernel.flags` (single 32-bit SMI). */
export const KERNEL_MOUNTED = F_MOUNTED
export const KERNEL_STRUCTURAL_ONLY = F_STRUCTURAL_ONLY
export const KERNEL_NON_STRUCTURAL = F_NON_STRUCTURAL
export const KERNEL_FLUSH_SCHEDULED = F_FLUSH_SCHEDULED
export const KERNEL_PROP_FLUSH_QUEUED = F_PROP_FLUSH_QUEUED
export const KERNEL_EFFECTS_CONNECTED = F_EFFECTS_CONNECTED
export const KERNEL_STYLES_ADOPTED = F_STYLES_ADOPTED
export const KERNEL_DECLARATIVE_ROOT = F_DECLARATIVE_ROOT
export const KERNEL_DOM_PREPARING = F_DOM_PREPARING
export const KERNEL_DOM_PREPARED = F_DOM_PREPARED
export const KERNEL_IN_QUEUE = F_IN_QUEUE

/**
 * Cold/rare per-instance kernel state, lazily allocated on first use so simple
 * leaf components keep `kernel.cold === null` and avoid allocating bags of
 * empty lifecycle/keyed/overflow slots (#535).
 */
export class KernelCold {
  /** Overflow dirty sources when a component has > 31 sources or uses string sources. */
  declare dirtyOverflow?: Set<string> | null
  /** Legacy runtime-managed state record for `stateAccessor()`. */
  declare state?: Record<string, unknown>
  /** Computed-value cache for overflow or runtime `computedAccessor()` reads. */
  declare computed?: Map<string, unknown>
  declare hostId?: string
  /** Created on the first `host().signal` (or other lifecycle-signal) request. */
  declare lifecycleAbort?: AbortController | null
  /** Created only when a `host().update()` promise needs an update-scoped signal. */
  declare updateAbort?: AbortController | null
  declare pendingUpdateResolvers?: Array<(signal: AbortSignal) => void> | null
  declare queuedHostTasks?: Array<() => void> | null
  /** Controllers of listener invocations whose handler takes the invocation signal. */
  declare eventAbortControllers?: Set<AbortController> | null
  /** The `connection` of the effect pass that is running. */
  declare effectPass?: number
  declare effectCleanups?: Cleanup[]
  declare formEnhancements?: Array<() => () => void>
  /** Reflected props adopted from pre-upgrade writes, reflected after `onConnected()`. */
  declare adoptedReflections?: string[] | null
  /** Props a parent changed that the next flush also writes to their live accessor. */
  declare liveWrites?: Map<string, unknown> | null
  /** Runtime-owned keyed row bindings, indexed by selector and key (lazy). */
  declare keyedBindings?: KeyedRegistry
  /** List-level keyed-selector registrations, indexed by selector (lazy). */
  declare keyedLists?: KeyedListRegistry
  /** Flusher callback installed on first keyed registration (tree-shakeable). */
  declare runKeyed?: (kernel: Kernel) => void
  /** Selector/key pairs whose row bindings run in the next flush. */
  declare keyedPending?: unknown[] | null
}

/** Mirrors `FormControlHandle` of `@naos-ui/core`. */
type FormHandle = {
  isValueDirty?(): boolean
  readonly internals: ElementInternals
  sync(): void
  readonly formAssociated: true
}

/**
 * Monomorphic hot kernel record (#535). Every hot field is initialized
 * unconditionally in the constructor in one fixed shape so V8 keeps a single
 * hidden class across connect, flush, and disconnect.
 */
export class Kernel {
  declare element: HTMLElement
  declare spec: KernelSpec
  declare root: HTMLElement | ShadowRoot
  declare flags: number
  /** Compile-time SMI dirty bitmask (`-1` = full update, `0` = clean). */
  declare dirtyMask: number
  /**
   * Counts connects and disconnects, so an effect pass or a teardown can tell
   * that user code moved the host while it ran.
   */
  declare connection: number
  /** Cached composed-tree depth (`0` for roots, `parent.depth + 1` for children). */
  declare depth: number
  declare props: Record<string, unknown>
  /** Valid bitmask for compiled per-computed memoization slots `0..30`. */
  declare cValid: number
  declare cold: KernelCold | null

  constructor(
    element: HTMLElement,
    spec: KernelSpec,
    root: HTMLElement | ShadowRoot,
    flags: number,
    props: Record<string, unknown>,
  ) {
    this.element = element
    this.spec = spec
    this.root = root
    this.flags = flags
    this.dirtyMask = -1
    this.connection = 0
    this.depth = 0
    this.props = props
    this.cValid = 0
    this.cold = null
  }

  get mounted(): boolean {
    return (this.flags & F_MOUNTED) !== 0
  }
}

function ensureCold(kernel: Kernel): KernelCold {
  return (kernel.cold ??= new KernelCold())
}

type KernelElement = HTMLElement & { [K]?: Kernel }
/**
 * What a form control keeps besides its kernel. It exists first: a subclass can
 * read the native members while the kernel attaches the shadow root.
 */
type FormState = {
  /** Unset only while `attachInternals()` runs, which a subclass can override. */
  internals: ElementInternals
  readonly spec: KernelSpec
  /** Created on first use. */
  handle: FormHandle | undefined
  /** The message of `setCustomValidity()`. */
  error: string
  /** The assigned value of a form model; `undefined` follows the attribute. */
  value: string | boolean | undefined
}

type FormElement = HTMLElement & {
  [K]: Kernel
  [F]: FormState
  readonly [formKey]: FormHandle | undefined
}
type StateAccessor<Value> = (() => Value) & {
  set(value: Value): void
  update(updater: (value: Value) => Value): void
}

const metadataKey = /* @__PURE__ */ Symbol.for("naos.component.metadata")
/** `formControlKey` of `@naos-ui/core`. */
const formKey: unique symbol = /* @__PURE__ */ Symbol.for("naos.formControl")
const F: unique symbol = /* @__PURE__ */ Symbol("naos.form")
type KeyedUpdate = () => void

/** Keyed-selector row bindings by selector name, then by key. */
type KeyedRegistry = Map<string, Map<unknown, KeyedUpdate | KeyedUpdate[]>>

/** One list-level keyed-selector registration shared across all rows of a list. */
export type KeyedListBinding<Rec = unknown> = {
  rows(): Iterable<Rec>
  update(record: Rec): void
  keyOf?: (record: Rec) => unknown
  active?: () => boolean
  /** Rows by key, per rendered row array; `null` marks an array seen once. */
  index?: WeakMap<object, Map<unknown, unknown> | null>
}

type KeyedListRegistry = Map<string, KeyedListBinding[]>

const emptyDirtySet: ReadonlySet<string> = new Set()

let registrationWarningEmitted = false

/**
 * Depth counter for compiler-owned post-upgrade DOM mounts (`mount()` and
 * keyed list inserts). While positive, newly connected Naos elements were just
 * created post-upgrade and cannot hold pre-upgrade own data properties.
 */
let postUpgradeMountDepth = 0

/**
 * Depth-ordered global microtask scheduler (#534). Installed lazily by
 * `scheduleFlush()` so components without async state updates tree-shake the
 * microtask queue completely.
 */
const flushQueue: Array<Kernel[] | undefined> = []
let flushQueueScheduled = false
let flushQueueCurrentDepth = -1
let flushQueueMaxDepth = -1
let flushQueuePendingNext = false
/**
 * Flushes per kernel over consecutive turns that each left another one queued,
 * or `null` between such runs. It finds the kernel an endless effect loop goes
 * through, while a long chain through distinct kernels may finish (#579).
 */
let flushCounts: Map<Kernel, number> | null = null
let enqueueScheduled: ((kernel: Kernel) => void) | undefined
let abortLifecycleHook: ((cold: KernelCold) => void) | undefined
let abortEventsHook: ((cold: KernelCold) => void) | undefined
let connectFormHook: ((kernel: Kernel, enhancements: Array<() => () => void>) => void) | undefined
let beginUpdateHook: ((cold: KernelCold) => void) | undefined
let finishUpdateHook: ((kernel: Kernel, cold: KernelCold) => void) | undefined
let abortUpdateHook: ((cold: KernelCold) => void) | undefined
// Only components with props, and parents that write them, need these.
let adoptPropsHook: ((kernel: Kernel) => void) | undefined
let attrChangedHook: typeof attrChanged | undefined
let reflectAdoptedHook: ((kernel: Kernel, cold: KernelCold) => void) | undefined
let attrRemovalsHook: ((kernel: Kernel) => void) | undefined
let liveWritesHook: ((kernel: Kernel, cold: KernelCold) => void) | undefined
let flushChildrenHook: ((start: number) => void) | undefined
let branchesHook:
  | {
      readonly finish: typeof finishBranches
      readonly record: typeof recordPass
      readonly settle: typeof settleBranches
    }
  | undefined
let cleanupEffectsHook: ((kernel: Kernel, cold: KernelCold, connection: number) => void) | undefined

/**
 * Synchronous child prop batching for `flushSync()` passes (outside
 * `drainFlushQueue()`, or when a child's depth is not deeper than its parent).
 * `batchingChild` names the child a generated `setChildAttr`/`setChildProp` is
 * writing right now, so external imperative writes keep flushing synchronously.
 */
let updatePassDepth = 0
let batchingChild: Kernel | null = null
const syncChildFlushes: Kernel[] = []
/** What an update remembers from the first new branch it builds until all are in place. */
type BranchPass = {
  /** The new branches that aren't in the document yet. */
  readonly branches: Array<readonly [container: Element, content: DocumentFragment]>
  /** The connection the first branch was built in. */
  readonly connection: number
  /** The sources of all update passes so far. */
  mask: number
  overflow: Set<string> | null
}
const branchPasses = new WeakMap<Kernel, BranchPass>()
/** The element whose `setProp()` is reflecting its own attribute right now. */
let reflectingElement: Element | null = null

/**
 * Creates the per-instance state record and stores it on the element.
 *
 * `spec` is usually one static object per generated class. Generated
 * constructors pass their own prop record so the kernel does not allocate a
 * copy that would be replaced immediately; `usesDeclarativeRoot` overrides the
 * spec for constructors that attach their own shadow root. Cold state is
 * created on first use.
 */
export function createKernel(
  element: HTMLElement,
  spec: KernelSpec,
  props?: Record<string, unknown>,
  state?: Record<string, unknown>,
  usesDeclarativeRoot?: boolean,
): Kernel {
  const existingRoot = element.shadowRoot
  const usesShadowRoot = spec.shadow ?? true
  const root = usesShadowRoot
    ? (existingRoot ??
      // Omitted unless set, so a subclass can add its own default.
      element.attachShadow({ mode: "open", ...(spec.delegatesFocus && { delegatesFocus: true }) }))
    : element
  const declarative = usesDeclarativeRoot ?? spec.usesDeclarativeRoot ?? Boolean(existingRoot)

  const kernel = new Kernel(
    element,
    spec,
    root,
    declarative ? F_DECLARATIVE_ROOT : 0,
    props ?? { ...spec.defaults },
  )
  ;(element as KernelElement)[K] = kernel
  if (state !== undefined) ensureCold(kernel).state = state
  attrRemovalsHook?.(kernel)
  return kernel
}

/**
 * The class a generated element extends. Without a DOM the module still loads,
 * so the check runs per class and not once for the runtime.
 */
export function elementBase(): typeof HTMLElement {
  return globalThis.HTMLElement ?? class {}
}

/**
 * Attributes a generated parent removed from a child before it upgraded.
 * Removing an absent attribute leaves no trace for the upgrade to see, so the
 * new kernel applies them itself (#287).
 */
const pendingAttrRemovals = new WeakMap<Element, Set<string>>()

function applyPendingAttrRemovals(kernel: Kernel): void {
  const names = pendingAttrRemovals.get(kernel.element)
  if (!names) return
  pendingAttrRemovals.delete(kernel.element)
  for (const name of names) {
    const definition = kernel.spec.attrs?.[name]
    // An attribute set since then wins, through its upgrade reaction.
    if (!definition || kernel.element.getAttribute(name) !== null) continue
    kernel.props[definition.prop] = definition.parse(null)
  }
}

let sharedAbortReason: unknown
/** Stands in for `host().signal` of a host that disconnected before requesting one. */
let abortedLifecycle: AbortController | undefined

/**
 * One `AbortError` reason for every kernel-owned abort. `abort()` without a
 * reason builds a fresh `DOMException` with a captured stack, which costs more
 * than the rest of an update; the shared reason keeps `signal.reason` an
 * `AbortError` (what `fetch()` and other consumers check) at a fraction of that.
 */
function abortReason(): unknown {
  if (sharedAbortReason === undefined) {
    sharedAbortReason =
      typeof DOMException === "function"
        ? new DOMException("signal is aborted without reason", "AbortError")
        : Object.assign(new Error("signal is aborted without reason"), { name: "AbortError" })
  }
  return sharedAbortReason
}

function abortLifecycle(cold: KernelCold): void {
  cold.lifecycleAbort?.abort(abortReason())
}

/**
 * Returns the signal aborted on the next disconnect, creating it on first
 * request. While the host is disconnected it returns an aborted signal.
 */
export function lifecycleSignal(kernel: Kernel): AbortSignal {
  abortLifecycleHook = abortLifecycle
  const cold = ensureCold(kernel)
  return (cold.lifecycleAbort ??=
    kernel.connection > 0 && kernel.connection % 2 === 0
      ? ((abortedLifecycle ??= new AbortController()).abort(abortReason()), abortedLifecycle)
      : new AbortController()).signal
}

/**
 * Installs the custom element reactions that only call into the kernel. With
 * `moved`, a `moveBefore()` calls it instead of a disconnect/connect pair.
 */
export function setupLifecycle(
  elementConstructor: CustomElementConstructor,
  moved?: typeof connectedMove,
): void {
  defineMethod(elementConstructor, "connectedCallback", function (this: KernelElement) {
    connect(this[K]!)
  })
  defineMethod(elementConstructor, "disconnectedCallback", function (this: KernelElement) {
    disconnect(this[K]!)
  })
  if (moved) {
    defineMethod(elementConstructor, "connectedMoveCallback", function (this: KernelElement) {
      moved(this[K]!)
    })
  }
}

/** Adds a method the way a class body would: writable, but not enumerable. */
function defineMethod<This, Values extends unknown[]>(
  elementConstructor: CustomElementConstructor,
  name: string,
  value: (this: This, ...values: Values) => unknown,
): void {
  Object.defineProperty(elementConstructor.prototype, name, {
    configurable: true,
    value,
    writable: true,
  })
}

/** What {@link propsSpec} cannot derive from a prop's name, kind and default. */
export type PropDetails = {
  /** The public name of a renamed prop. */
  name?: string
  attribute?: string
  reflect?: boolean
  cMask?: number
}

/**
 * How props of one kind read a property value and, unless the prop is
 * property-only, an attribute value. Both restore `fallback()`, the declared
 * default, where they find nothing usable.
 */
export type PropKind = (
  fallback: () => unknown,
) => [coerce: PropSpec["coerce"], parse?: NonNullable<PropSpec["parse"]>]

export const stringProp: PropKind = (fallback) => [
  (value) => (value == null ? "" : String(value)),
  (value) => value ?? fallback(),
]

/** Presence means true, but `"false"` turns a boolean prop off (#287). */
export const booleanProp: PropKind = () => [Boolean, (value) => value !== null && value !== "false"]

export const numberProp: PropKind = (fallback) => {
  const read = (value: unknown) => (Number.isFinite(Number(value)) ? Number(value) : fallback())
  // `Number(null)` and `Number("")` are 0, so both restore the default.
  return [read, (value) => (value?.trim() ? read(value) : fallback())]
}

/** Any value, uncoerced; without `parse` the prop observes no attribute. */
export const richProp: PropKind = () => [(value) => value]

/**
 * Completes a component spec with its prop and attribute tables. `kinds` has
 * one entry per entry of `spec.defaults`, in the same order.
 */
export function propsSpec(
  spec: KernelSpec,
  kinds: readonly PropKind[],
  details: Record<string, PropDetails> = {},
): KernelSpec {
  const props: NonNullable<KernelSpec["props"]> = (spec.props = {})
  const attrs: NonNullable<KernelSpec["attrs"]> = (spec.attrs = {})
  Object.keys(spec.defaults!).forEach((source, index) => {
    const [coerce, parse] = kinds[index]!(() => spec.defaults![source])
    const definition = {
      attribute: source.replace(/[A-Z]/g, "-$&").toLowerCase(),
      // Sources past the 31 SMI bits are marked dirty by name.
      bit: index < 31 ? 1 << index : 0,
      // Without a mask, a change would invalidate every computed value.
      cMask: 0,
      coerce,
      parse: parse!,
      prop: source,
      source,
      ...details[source],
    }
    props[definition.name ?? source] = definition
    if (parse) attrs[definition.attribute] = definition
  })
  return spec
}

/**
 * Installs the public prop accessors on a component class, and the attribute
 * observation unless the class brings its own.
 */
export function defineProps(
  elementConstructor: CustomElementConstructor,
  spec: Pick<KernelSpec, "props" | "attrs">,
): void {
  adoptPropsHook = adoptUpgradeProps
  attrChangedHook = attrChanged
  if (!(elementConstructor as { observedAttributes?: readonly string[] }).observedAttributes) {
    // A new array per read, since a subclass may change the one it gets.
    Object.defineProperty(elementConstructor, "observedAttributes", {
      configurable: true,
      get: () => Object.keys(spec.attrs ?? {}),
    })
  }
  if (!("attributeChangedCallback" in elementConstructor.prototype)) {
    defineMethod(
      elementConstructor,
      "attributeChangedCallback",
      function (this: KernelElement, name: string, previous: string | null, next: string | null) {
        attrChanged(this[K]!, name, previous, next)
      },
    )
  }
  for (const [name, definition] of Object.entries(spec.props ?? {})) {
    Object.defineProperty(elementConstructor.prototype, name, {
      configurable: true,
      get(this: KernelElement) {
        return requiredKernel(this).props[definition.source ?? name]
      },
      set(this: KernelElement, value: unknown) {
        setProp(requiredKernel(this), definition.source ?? name, definition, value)
      },
    })
  }
}

/** The dirty mask that marks every source, as generated bitmask callbacks read it. */
const ALL_DIRTY = -1 as unknown as DirtySources

/** `spec.syncFormValue`: writes the submission value where it changed, then validates. */
function syncForm(
  this: FormElement,
  _kernel: Kernel | undefined,
  dirty: DirtySources,
  overflow?: DirtySources,
): void {
  const form = this[F]
  form.spec.formValue!.call(this, form.internals, dirty, overflow)
  validateForm(this, form)
}

function validateForm(element: FormElement, form: FormState): void {
  const { internals, spec } = form
  const anchor = spec.validate?.call(element, internals) as HTMLElement | undefined
  // The validator may have changed the message.
  const { error } = form
  if (error) {
    internals.setValidity({ customError: true }, error, anchor?.nodeType === 1 ? anchor : undefined)
  }
  spec.afterValidate?.call(element, internals)
}

function flushAll(kernel: Kernel): void {
  markAllDirty(kernel)
  flushSync(kernel)
}

function resetForm(this: FormElement): void {
  const kernel = this[K]
  const { reset, initState } = kernel.spec
  if (reset) reset.call(this)()
  else run(kernel, initState)
  flushAll(kernel)
}

/**
 * Makes a component class form-associated and adds the native members that all
 * `formControl()` elements have in common. `formValue()` and the callbacks
 * after it in the spec hold what differs. Returns the spec.
 */
export function defineForm(
  elementConstructor: CustomElementConstructor,
  spec: KernelSpec,
): KernelSpec {
  spec.syncFormValue = syncForm
  ;(elementConstructor as { formAssociated?: boolean }).formAssociated = true
  for (const name of ["form", "labels", "validity", "validationMessage", "willValidate"] as const) {
    Object.defineProperty(elementConstructor.prototype, name, {
      configurable: true,
      get(this: FormElement) {
        return this[F].internals[name]
      },
    })
  }
  Object.defineProperty(elementConstructor.prototype, formKey, {
    configurable: true,
    get(this: FormElement) {
      return formHandle(this)
    },
    // Replaces it for outside readers; the component keeps its own.
    set(this: FormElement, value: unknown) {
      Object.defineProperty(this, formKey, { configurable: true, value, writable: true })
    },
  })
  for (const name of ["checkValidity", "reportValidity"] as const) {
    defineMethod(elementConstructor, name, function (this: FormElement) {
      return this[F].internals[name]()
    })
  }
  defineMethod(
    elementConstructor,
    "setCustomValidity",
    function (this: FormElement, message: unknown) {
      const form = this[F]
      const next = String(message)
      if (!next && form.error) form.internals.setValidity({})
      form.error = next
      validateForm(this, form)
    },
  )
  defineMethod(elementConstructor, "formResetCallback", resetForm)
  const { restore } = spec
  if (restore) {
    defineMethod(
      elementConstructor,
      "formStateRestoreCallback",
      function (this: FormElement, state: unknown, mode: unknown) {
        restore.call(this)(state, mode)
        flushAll(this[K])
      },
    )
  }
  defineMethod(
    elementConstructor,
    "formDisabledCallback",
    function (this: FormElement, disabled: boolean) {
      const { formDisabled } = this[K].spec
      if (formDisabled) {
        formDisabled.call(this, disabled)
        markAllDirty(this[K])
      }
      flushSync(this[K])
    },
  )
  return spec
}

/** {@link createKernel} for a class prepared by {@link defineForm}. */
export function createFormKernel(
  element: HTMLElement,
  spec: KernelSpec,
  props?: Record<string, unknown>,
): Kernel {
  const form = ((element as FormElement)[F] = {
    error: "",
    handle: undefined,
    spec,
    value: undefined,
  } as unknown as FormState)
  // After the state, so that an overridden `attachInternals()` can read the value.
  form.internals = element.attachInternals()
  // Whatever was assigned until now gives way to the component's handle.
  delete (element as { [formKey]?: unknown })[formKey]
  spec.adoptFormValue?.(element)
  return createKernel(element, spec, props)
}

/** The property pair of a form value, whose attribute holds the default. */
export type FormModel = {
  live: string
  initial: string
  coerce(value: unknown): string | boolean
  read(element: HTMLElement): string | boolean
  write(element: HTMLElement, value: unknown): void
}

export const valueModel: FormModel = {
  live: "value",
  initial: "defaultValue",
  coerce: (value) => String(value ?? ""),
  read: (element) => element.getAttribute("value") ?? "",
  write: (element, value) => element.setAttribute("value", String(value)),
}

export const checkedModel: FormModel = {
  live: "checked",
  initial: "defaultChecked",
  coerce: Boolean,
  read: (element) => element.hasAttribute("checked"),
  write: (element, value) => element.toggleAttribute("checked", Boolean(value)),
}

/**
 * {@link defineForm} for a component whose form value is a public property. An
 * assigned value wins over the attribute until the form resets.
 */
export function defineFormModel(
  elementConstructor: CustomElementConstructor,
  spec: KernelSpec,
  { live, initial, coerce, read, write }: FormModel,
): KernelSpec {
  const syncModel = (kernel: Kernel | undefined) => {
    // A write from inside the constructor; the first connect syncs it.
    if (!kernel) return
    markAllDirty(kernel)
    // A parent's `value` write batches like a prop write (#238).
    if (kernel.mounted) flushPropChange(kernel)
    else syncForm.call(kernel.element as FormElement, kernel, ALL_DIRTY)
  }
  // Takes over what was written before the upgrade.
  spec.adoptFormValue = (element) => {
    const own = element as unknown as Record<string, unknown>
    const form = (element as FormElement)[F]
    for (const name of [initial, live]) {
      if (!Object.hasOwn(own, name)) continue
      const value = own[name]
      delete own[name]
      if (name === live) form.value = coerce(value)
      else write(element, value)
    }
  }
  defineForm(elementConstructor, spec)
  Object.defineProperties(elementConstructor.prototype, {
    [initial]: {
      configurable: true,
      get(this: FormElement) {
        return read(this)
      },
      set(this: FormElement, value: unknown) {
        write(this, value)
      },
    },
    [live]: {
      configurable: true,
      get(this: FormElement) {
        return this[F].value ?? (this as unknown as Record<string, unknown>)[initial]
      },
      set(this: FormElement, value: unknown) {
        const form = this[F]
        const next = coerce(value)
        if (next === form.value) return
        form.value = next
        syncModel(this[K])
      },
    },
  })
  Object.defineProperty(elementConstructor, "observedAttributes", {
    configurable: true,
    get: () => [...Object.keys(spec.attrs ?? {}), live],
  })
  defineMethod(
    elementConstructor,
    "attributeChangedCallback",
    function (this: FormElement, name: string, previous: string | null, next: string | null) {
      const kernel = this[K]
      if (name !== live) {
        attrChangedHook?.(kernel, name, previous, next)
      } else if (previous !== next && this[F].value === undefined) syncModel(kernel)
    },
  )
  defineMethod(elementConstructor, "formResetCallback", function (this: FormElement) {
    this[F].value = undefined
    resetForm.call(this)
    // The accessors work before the first connect, and so does a reset.
    if (!this[K].mounted) syncForm.call(this, undefined, ALL_DIRTY)
  })
  return spec
}

/**
 * What `formControl()` returns inside the component. It does not read the public
 * `formKey` member, which a subclass can redefine. `undefined` until the element
 * has its internals.
 */
export function formHandle(element: HTMLElement): FormHandle | undefined {
  const form = (element as FormElement)[F]
  if (!form.internals) return
  return (form.handle ??= {
    formAssociated: true,
    internals: form.internals,
    // Only a form model tells assigned values from the attribute.
    ...(form.spec.adoptFormValue && { isValueDirty: () => form.value !== undefined }),
    sync: () => syncForm.call(element as FormElement, undefined, ALL_DIRTY),
  })
}

/**
 * Whether a prop is a primitive (attribute-observing) prop rather than a rich
 * property-only prop. Reflected props and props with an entry in `spec.attrs`
 * are primitive: `null`/`undefined` restores their declared default and equal
 * writes (`Object.is`) skip flushing.
 */
function isPrimitiveProp(kernel: Kernel, definition: PropSpec): boolean {
  return Boolean(
    definition.reflect ||
    (definition.attribute !== undefined && kernel.spec.attrs?.[definition.attribute] !== undefined),
  )
}

/**
 * Applies a public prop write, reflects it where opted in, then flushes.
 * Writing the current value (`Object.is`) of a primitive prop does not flush
 * (though an opted-in reflected prop still syncs its attribute). Rich props
 * flush on every write, so assigning a mutated object or array again still
 * updates the element.
 *
 * Writing `null` or `undefined` to a primitive prop restores its declared
 * default (and removes its attribute when reflected), like a prop left out of
 * the markup and like a removed attribute (#345).
 */
export function setProp(kernel: Kernel, name: string, definition: PropSpec, value: unknown): void {
  const primitive = isPrimitiveProp(kernel, definition)
  const nextValue =
    value == null && primitive ? kernel.spec.defaults?.[name] : definition.coerce(value)
  const changed = !primitive || !Object.is(kernel.props[name], nextValue)
  if (changed) {
    kernel.props[name] = nextValue
    markDirty(kernel, definition.bit || name, definition.cMask)
  }

  if (definition.reflect && definition.attribute) {
    reflectQuietly(kernel, definition.attribute, value == null ? null : nextValue)
  }

  if (changed) flushPropChange(kernel)
}

/**
 * Reflects a prop. The attribute carries the value just applied; its observed
 * callback would only re-parse it and flush a second time. An attribute that
 * already matches is not written.
 */
function reflectQuietly(kernel: Kernel, attribute: string, value: unknown): void {
  const previous = reflectingElement
  reflectingElement = kernel.element
  try {
    reflectProp(kernel.element, attribute, value)
  } finally {
    reflectingElement = previous
  }
}

/**
 * Adopts props assigned before the element upgraded. Such a write is an own
 * data property that shadows the prototype accessor. It runs on the first
 * connect, after the upgrade's attribute reactions, so the later property
 * write wins, and before the component state is initialized from the props.
 */
function adoptUpgradeProps(kernel: Kernel): void {
  const props = kernel.spec.props!
  const element = kernel.element as unknown as Record<string, unknown>
  for (const name in props) {
    if (!Object.hasOwn(element, name)) continue
    // Only a plain write is adopted, not an accessor a subclass installed.
    const descriptor = Object.getOwnPropertyDescriptor(element, name)
    if (!descriptor || !("value" in descriptor) || !descriptor.configurable) continue
    const definition = props[name]!
    const value = descriptor.value
    delete element[name]
    const source = definition.source ?? name
    // `null` and `undefined` restore the default, like `setProp()`. When
    // reflected, the attribute then reflects the default after `onConnected()`.
    const primitive = isPrimitiveProp(kernel, definition)
    kernel.props[source] =
      value == null && primitive ? kernel.spec.defaults?.[source] : definition.coerce(value)
    if (definition.reflect && definition.attribute) {
      reflectAdoptedHook = reflectAdoptedProps
      ;(ensureCold(kernel).adoptedReflections ??= []).push(name)
    }
  }
}

/**
 * On a class prototype, the names of the props whose generated accessor a
 * component replaced with one for its live state, such as a select's current
 * `value`. `installLiveProperty()` in the primitives fills it.
 */
const LIVE = /* @__PURE__ */ Symbol.for("naos.live")

function hasLiveAccessor(element: Element, name: string): boolean {
  const prototype = Object.getPrototypeOf(element) as { [LIVE]?: Set<string> }
  // A subclass has its own accessors, so the names of its base don't count.
  return Object.hasOwn(prototype, LIVE) && prototype[LIVE]!.has(name)
}

/**
 * Whether a parent's write of a prop must also go through the property: the
 * component installed an accessor for live state that the prop only
 * initializes, on the instance or, shared by all of them, on the class
 * prototype (#575). Before the first connect a shared one has no live state
 * for this element yet.
 */
function hasLiveProperty(kernel: Kernel, name: string): boolean {
  return Object.hasOwn(kernel.element, name)
    ? !("value" in Object.getOwnPropertyDescriptor(kernel.element, name)!)
    : (kernel.flags & F_MOUNTED) !== 0 && hasLiveAccessor(kernel.element, name)
}

/**
 * Applies a parent's prop changes to the component's live state, the way a
 * script write to the property does. It runs after the child's flush: by then
 * the parent has written its other props (such as `modal` or `disabled`) and
 * the child has rendered them, whatever their order in the markup.
 */
function applyLiveWrites(kernel: Kernel, cold: KernelCold): void {
  const writes = cold.liveWrites!
  cold.liveWrites = null
  for (const [name, value] of writes) {
    runCallback(kernel, () => {
      ;(kernel.element as unknown as Record<string, unknown>)[name] = value
    })
  }
}

/**
 * Reflects adopted props after the `onConnected()` callbacks. A component
 * that installed its own instance property for a prop there owns it, such as
 * a checkbox whose `checked` property is live state while its attribute stays
 * the reset default; its attribute is left alone.
 */
function reflectAdoptedProps(kernel: Kernel, cold: KernelCold): void {
  const names = cold.adoptedReflections!
  cold.adoptedReflections = null
  for (const name of names) {
    if (Object.hasOwn(kernel.element, name) || hasLiveAccessor(kernel.element, name)) continue
    const definition = kernel.spec.props![name]!
    reflectQuietly(kernel, definition.attribute!, kernel.props[definition.source ?? name])
  }
}

/** Handles an observed-attribute change using the compiler-emitted table. */
export function attrChanged(
  kernel: Kernel,
  name: string,
  _oldValue: string | null,
  newValue: string | null,
): void {
  // A reaction queued before the attribute changed again is stale, such as the
  // upgrade's initial one after an adopted pre-upgrade prop reflected. A write
  // that repeats the attribute's value still counts: the prop may have changed
  // since without reflecting (#575). `applyAttr()` skips an unchanged prop.
  if (kernel.element === reflectingElement || newValue !== kernel.element.getAttribute(name)) {
    return
  }

  applyAttr(kernel, name, newValue)
}

/** Forgets a pending adopted value that an attribute or parent write replaced. */
function dropAdoptedReflection(kernel: Kernel, attribute: string): void {
  const cold = kernel.cold
  if (cold?.adoptedReflections) {
    cold.adoptedReflections = cold.adoptedReflections.filter(
      (prop) => kernel.spec.props![prop]!.attribute !== attribute,
    )
  }
}

/**
 * Writes the prop behind an observed attribute from its attribute value. With
 * `restore` it writes a copy of the prop's declared default instead; the caller
 * passes {@link freshDefault}, so that components without child props omit it.
 */
function applyAttr(
  kernel: Kernel,
  name: string,
  value: string | null,
  restore?: typeof freshDefault,
): void {
  const definition = kernel.spec.attrs?.[name]
  if (!definition) return

  dropAdoptedReflection(kernel, name)
  const nextValue = restore
    ? restore(kernel.spec.defaults?.[definition.prop])
    : definition.parse(value)
  if (Object.is(kernel.props[definition.prop], nextValue)) return
  kernel.props[definition.prop] = nextValue
  markDirty(kernel, definition.bit || definition.prop, definition.cMask)
  flushPropChange(kernel)
}

/**
 * Flushes after a prop change. A change written by a generated parent's update
 * pass is queued instead: during a depth-ordered microtask drain it joins the
 * child's deeper bucket and flushes once with final props; during a synchronous
 * `flushSync()` pass it batches until the parent's pass ends. External
 * imperative prop setters always flush synchronously (#534). Form-model
 * setters call it too, so a parent's `value` write batches like a prop (#238).
 */
export function flushPropChange(kernel: Kernel): void {
  if (kernel !== batchingChild) {
    flushSync(kernel)
    return
  }
  // An unmounted child renders everything on its first connect.
  if (!(kernel.flags & F_MOUNTED)) return
  if (flushQueueCurrentDepth >= 0 && kernel.depth > flushQueueCurrentDepth) {
    if (!(kernel.flags & F_FLUSH_SCHEDULED)) {
      kernel.flags |= F_FLUSH_SCHEDULED
      enqueueScheduled!(kernel)
    }
    return
  }
  if (kernel.flags & F_PROP_FLUSH_QUEUED) return
  kernel.flags |= F_PROP_FLUSH_QUEUED
  flushChildrenHook = flushSyncChildren
  syncChildFlushes.push(kernel)
}

/**
 * Writes a dynamic attribute of a compiler-known child component with
 * `setAttr()` semantics. An upgraded Naos child does not flush for an unchanged
 * value, though a reflected prop's attribute is still brought in step;
 * inside an update pass the child flushes once after the pass instead of once
 * per written attribute. Other elements get a plain attribute write.
 *
 * A removed attribute writes a Naos child's prop directly, since removing an
 * attribute the child never had fires no reaction (#287). `false` sets what
 * the absent attribute parses to, so it turns off a boolean prop that defaults
 * to `true`. `null` and `undefined` restore the declared default, like leaving
 * the attribute out of the markup and like a JS default parameter.
 *
 * A rich prop the Naos child declares (`prop`, the authored name, defaults to
 * `name`) has no observed attribute, so it is assigned as a property and
 * flushes on every write (#230). Before the upgrade an array, object or
 * function waits as an own property that the first connect adopts. Returns
 * `true` when the value went to the property, so a following
 * `setChildProp()` of the same name is skipped.
 *
 * A prop that only initializes live state, such as an overlay's `open`, also
 * reaches the live accessor of a mounted child when its value changed. An
 * unchanged value is not written again, so a parent that updates or reconnects
 * for another reason does not undo what the user did since.
 */
export function setChildAttr(
  element: Element,
  name: string,
  value: unknown,
  removeFalse = true,
  prop = name,
): true | undefined {
  const kernel = (element as KernelElement)[K]
  if (kernel !== undefined && holdsValue(kernel, name, value, prop)) return
  const spec = kernel?.spec
  const previous = batchingChild
  if (kernel !== undefined && updatePassDepth > 0) batchingChild = kernel
  try {
    if (kernel !== undefined) {
      const props = spec?.props
      const attrEntry = spec?.attrs?.[name]
      const propDef = props
        ? Object.hasOwn(props, prop)
          ? props[prop]
          : attrEntry && Object.hasOwn(props, attrEntry.prop)
            ? props[attrEntry.prop]
            : undefined
        : undefined
      if (propDef !== undefined) {
        const attrName = propDef.attribute ?? name
        const property = Object.hasOwn(props!, prop) ? prop : attrEntry!.prop
        if (!spec!.attrs?.[attrName]) {
          writeCustomElementProperty(element as StyleTarget, property, value)
          return true
        }
        const source = propDef.source ?? prop
        const isRemoved = value == null || (removeFalse && value === false)
        const nextValue =
          value == null
            ? freshDefault(spec!.defaults?.[source])
            : isRemoved
              ? spec!.attrs![attrName]!.parse(null)
              : propDef.coerce(value)
        if (!(kernel.flags & F_MOUNTED) && Object.hasOwn(element, prop)) {
          deleteOwnDataProperty(element, prop)
        }
        dropAdoptedReflection(kernel, attrName)
        const changed = !Object.is(kernel.props[source], nextValue)
        if (changed) {
          kernel.props[source] = nextValue
          markDirty(kernel, propDef.bit || source, propDef.cMask)
          // Generated code writes these two through `setChildProp()` as well.
          if (
            name !== "value" &&
            name !== "disabled" &&
            kernel.flags & F_MOUNTED &&
            hasLiveProperty(kernel, property)
          ) {
            liveWritesHook = applyLiveWrites
            ;(ensureCold(kernel).liveWrites ??= new Map()).set(property, nextValue)
          }
        }
        // Like `setProp()`: the attribute can be out of step with an unchanged
        // prop, such as one that still holds its default (#575).
        if (propDef.reflect) reflectQuietly(kernel, attrName, isRemoved ? null : nextValue)
        if (changed) flushPropChange(kernel)
        return
      }
    } else if (
      (typeof value === "function" || (typeof value === "object" && value !== null)) &&
      isPendingCustomElement(element)
    ) {
      writeCustomElementProperty(element as StyleTarget, prop, value)
      return true
    } else if (Object.hasOwn(element, prop) && isPendingCustomElement(element)) {
      // A later upgrade must not adopt an earlier rich value over this write.
      // Upgraded elements keep their own fields.
      deleteOwnDataProperty(element, prop)
    }
    const next = value == null || (removeFalse && value === false) ? null : String(value)
    const restoresDefault = value == null
    if (kernel === undefined) {
      // A child that upgrades later applies a `false` when it does; it starts
      // from its defaults anyway.
      const pending = pendingAttrRemovals.get(element)
      if (next !== null || restoresDefault) pending?.delete(name)
      else if (pending) pending.add(name)
      else {
        attrRemovalsHook = applyPendingAttrRemovals
        pendingAttrRemovals.set(element, new Set([name]))
      }
    }
    // An observed attribute write with an unchanged value is a no-op for a Naos child.
    const unchanged = kernel !== undefined && element.getAttribute(name) === next
    if (unchanged && next !== null) return
    if (next !== null) element.setAttribute(name, next)
    // An attribute without a prop, such as a form model's `checked`, keeps
    // its own reaction.
    else if (spec?.attrs?.[name] === undefined) {
      if (!unchanged) element.removeAttribute(name)
    } else {
      // The removal's reaction would parse the absent attribute, so the prop
      // is written here instead.
      if (!unchanged) removeAttributeQuietly(kernel!, name)
      applyAttr(kernel!, name, null, restoresDefault ? freshDefault : undefined)
    }
  } finally {
    batchingChild = previous
  }
}

/**
 * Whether a mounted child's prop already has the value, so that writing it
 * would change nothing. A list writes the props of every row on each update,
 * and most of them are unchanged. Reflected props are left out: their
 * attribute can be out of step with an unchanged prop (#575). So are values
 * that restore a default, which is evaluated once per write.
 */
function holdsValue(kernel: Kernel, name: string, value: unknown, prop: string): boolean {
  if (typeof value !== "string" && value !== true && !Number.isFinite(value)) return false
  const definition = kernel.spec.props?.[prop]
  return (
    definition?.source !== undefined &&
    definition.parse !== undefined &&
    definition.attribute === name &&
    !definition.reflect &&
    (kernel.flags & F_MOUNTED) !== 0 &&
    Object.is(kernel.props[definition.source], value)
  )
}

/** Drops an earlier pre-upgrade write that the upgrade would otherwise adopt. */
function deleteOwnDataProperty(element: Element, name: string): void {
  const descriptor = Object.getOwnPropertyDescriptor(element, name)
  if (descriptor && "value" in descriptor && descriptor.configurable) {
    delete (element as unknown as Record<string, unknown>)[name]
  }
}

/** A custom element that has not upgraded yet, registered or not. */
function isPendingCustomElement(element: Element): boolean {
  // The element's own registry: a scoped one, or its window's in an iframe.
  const registry =
    (element as Element & { customElementRegistry?: CustomElementRegistry | null })
      .customElementRegistry ??
    element.ownerDocument?.defaultView?.customElements ??
    globalThis.customElements
  if (!registry || !element.localName.includes("-")) return false
  const definition = registry.get(element.localName)
  return definition === undefined || !(element instanceof definition)
}

function removeAttributeQuietly(kernel: Kernel, name: string): void {
  const previous = reflectingElement
  reflectingElement = kernel.element
  try {
    kernel.element.removeAttribute(name)
  } finally {
    reflectingElement = previous
  }
}

/**
 * Assigns a property of a compiler-known child component, batching its flush
 * like `setChildAttr()`. It follows a `setChildAttr()` of the same name, so a
 * Naos prop with that attribute already has its value: the property write is
 * skipped, which keeps a number prop from a second, string-typed write and
 * the child from a second flush (#238), unless the element installed its own
 * accessor for the property. `null` and `undefined` leave an
 * element that has not upgraded yet at its defaults. Other properties, such
 * as a form model's live `value`, get `emptyValue` for them.
 */
export function setChildProp(
  element: Element,
  name: string,
  value: unknown,
  emptyValue?: unknown,
): void {
  const kernel = (element as KernelElement)[K]
  if (kernel?.spec.attrs?.[name] !== undefined) {
    // A live `value` that the prop only initializes still gets the write.
    if (value == null || !hasLiveProperty(kernel, name)) {
      // The first connect adopts a pre-upgrade write over the attribute, so
      // an older one must not survive this write.
      if (!(kernel.flags & F_MOUNTED)) deleteOwnDataProperty(element, name)
      return
    }
  }
  if (value == null) {
    if (kernel === undefined && isPendingCustomElement(element)) {
      deleteOwnDataProperty(element, name)
      return
    }
    value = emptyValue
  }
  const previous = batchingChild
  if (updatePassDepth > 0 && kernel !== undefined) {
    batchingChild = kernel
  }
  try {
    ;(element as unknown as Record<string, unknown>)[name] = value
  } finally {
    batchingChild = previous
  }
}

/** Materializes the compiled DOM once, without starting connection effects or form callbacks. */
function prepareDom(kernel: Kernel): void {
  if (kernel.flags & (F_DOM_PREPARING | F_DOM_PREPARED)) return
  // `F_DOM_PREPARING` guards against a reentrant connect mounting a
  // second copy; a failed mount clears the bit so the next connect retries.
  let prepared = false
  kernel.flags |= F_DOM_PREPARING
  try {
    if (!(kernel.flags & F_STYLES_ADOPTED)) {
      adoptStyles(kernel)
      kernel.flags |= F_STYLES_ADOPTED
    }
    const { spec } = kernel
    run(kernel, spec.initState)
    if (kernel.flags & F_DECLARATIVE_ROOT) {
      try {
        run(kernel, spec.hydrate)
        run(kernel, spec.wire)
      } catch (error) {
        if (!spec.remount) throw error
        kernel.root.replaceChildren()
        run(kernel, spec.mount)
        run(kernel, spec.wire)
      }
    } else if (spec.mount) {
      postUpgradeMountDepth += 1
      try {
        run(kernel, spec.mount)
        run(kernel, spec.wire)
      } finally {
        postUpgradeMountDepth -= 1
      }
    }
    // Hydration can remount before returning. Initialize against the final nodes.
    run(kernel, spec.initFormActions)
    prepared = true
  } finally {
    kernel.flags &= ~F_DOM_PREPARING
    if (prepared) kernel.flags |= F_DOM_PREPARED
  }
}

/** Lets a custom element subclass wire its compiled shadow controls during construction. */
export function prepareShadow(element: HTMLElement): ShadowRoot {
  const kernel = requiredKernel(element)
  if (!(kernel.root instanceof ShadowRoot)) throw new Error("Expected a compiled shadow component.")
  prepareDom(kernel)
  return kernel.root
}

/** Walks up the composed tree (light DOM and shadow hosts) to find the nearest Naos ancestor. */
function computeDepth(element: HTMLElement): number {
  let node: Node | null = element
  while ((node = parentOf(node) ?? (node.nodeType === 11 ? (node as ShadowRoot).host : null))) {
    const parentKernel = (node as KernelElement)[K]
    if (parentKernel) return parentKernel.depth + 1
  }
  return 0
}

/** Refreshes cached tree depth after `moveBefore()` keeps the host connected (#534). */
export function connectedMove(kernel: Kernel): void {
  const next = computeDepth(kernel.element)
  if (next === kernel.depth) return
  kernel.depth = next
  kernel.flags &= ~F_IN_QUEUE
  if (kernel.flags & F_FLUSH_SCHEDULED) enqueueScheduled?.(kernel)
}

/** Runs the generated mount/hydration callbacks and the first render. */
export function connect(kernel: Kernel): void {
  // Refresh depth before mounting children so child `connect()` sees parent depth.
  connectedMove(kernel)
  // Connects and disconnects alternate, so an odd count means connected.
  const connection = ++kernel.connection
  if (!(kernel.flags & (F_MOUNTED | F_DOM_PREPARING))) {
    if (kernel.spec.props && postUpgradeMountDepth === 0) adoptPropsHook?.(kernel)
    prepareDom(kernel)
    kernel.flags |= F_MOUNTED
    // Mounting a child that removed this host left it disconnected.
    if (kernel.connection % 2 === 0) return
  } else {
    // A reconnect ends the previous connection, also one whose teardown is
    // still running because user code reinserted the host during it, or one
    // a child ended while this host mounts. An abort listener may disconnect
    // the host again; that disconnect then owns the state.
    const cold = kernel.cold
    if (cold?.eventAbortControllers) abortEventsHook?.(cold)
    if (kernel.connection !== connection) return
    if (cold?.lifecycleAbort) abortLifecycleHook?.(cold)
    if (kernel.connection !== connection) return
    // A child that moved this host while it mounts: the outer connect finishes.
    if (!(kernel.flags & F_MOUNTED)) return
    markAllDirty(kernel)
  }
  // The previous connection's aborted signal; this one creates its own on request.
  const cold = kernel.cold
  if (cold?.lifecycleAbort?.signal.aborted) cold.lifecycleAbort = null

  kernel.flags |= F_EFFECTS_CONNECTED
  if (cold?.formEnhancements) connectFormHook?.(kernel, cold.formEnhancements)
  runCallback(kernel, kernel.spec.connected)
  const afterCold = kernel.cold
  if (afterCold?.adoptedReflections) reflectAdoptedHook?.(kernel, afterCold)
  flushSync(kernel)
}

function connectFormEnhancements(kernel: Kernel, enhancements: Array<() => () => void>): void {
  const signal = lifecycleSignal(kernel)
  for (const enhance of enhancements) {
    if (signal.aborted) break
    const cleanup = enhance()
    if (signal.aborted) cleanup()
    else signal.addEventListener("abort", cleanup, { once: true })
  }
}

/** Records an enhancement after the generated DOM has mounted or hydrated. */
export function registerFormEnhancement(kernel: Kernel, enhance: () => () => void): void {
  connectFormHook = connectFormEnhancements
  ;(ensureCold(kernel).formEnhancements ??= []).push(enhance)
}

/** Releases lifecycle-scoped work while preserving DOM for a later reconnect. */
export function disconnect(kernel: Kernel): void {
  const connection = ++kernel.connection
  kernel.flags &= ~(F_EFFECTS_CONNECTED | F_FLUSH_SCHEDULED | F_PROP_FLUSH_QUEUED)
  // User code below (the callback, abort listeners, cleanups) may reconnect
  // the host synchronously. That reconnect ended this connection's signals
  // and reruns every effect, so the rest of the teardown is skipped.
  runCallback(kernel, kernel.spec.disconnected)
  if (kernel.connection !== connection) return
  const cold = kernel.cold
  if (!cold) return
  if (cold.eventAbortControllers) abortEventsHook?.(cold)
  if (kernel.connection !== connection) return
  // Effect cleanups and code running while disconnected observe an aborted
  // `host().signal` (returned lazily if requested while disconnected).
  if (cold.lifecycleAbort) abortLifecycleHook?.(cold)
  if (kernel.connection !== connection) return
  if (cold.updateAbort || cold.pendingUpdateResolvers || cold.queuedHostTasks) {
    abortUpdateHook?.(cold)
  }
  if (cold.effectCleanups) cleanupEffectsHook?.(kernel, cold, connection)
}

/** Calls a generated callback the way the class body's own methods run. */
function run(kernel: Kernel, callback: ((kernel: Kernel) => void) | undefined): void {
  callback?.call(kernel.element, kernel)
}

/** Runs a generated lifecycle callback, reporting instead of propagating its error. */
export function runCallback(
  kernel: Kernel,
  callback: ((kernel: Kernel) => void) | undefined,
): void {
  try {
    run(kernel, callback)
  } catch (error) {
    reportError(kernel, error)
  }
}

/** Marks a compiler source as dirty and invalidates dependent computed values. */
export function markDirty(kernel: Kernel, source: number | string, cMask?: number): void {
  if (kernel.dirtyMask !== -1) {
    if (typeof source === "number") {
      if (source !== 0) kernel.dirtyMask |= source
    } else {
      ;(ensureCold(kernel).dirtyOverflow ??= new Set()).add(source)
    }
  }
  kernel.flags = (kernel.flags & ~F_STRUCTURAL_ONLY) | F_NON_STRUCTURAL
  if (cMask === undefined) {
    kernel.cValid = 0
    kernel.cold?.computed?.clear()
  } else if (cMask !== 0) {
    kernel.cValid &= ~cMask
    if (cMask < 0) kernel.cold?.computed?.clear()
  }
}

/** Marks a compiled state source dirty and schedules a coalesced flush. */
export function markStateDirty(kernel: Kernel, source: number | string, cMask = 0): void {
  markDirty(kernel, source, cMask)
  scheduleFlush(kernel)
}

/** Marks a compiled state source dirty, queues its keyed selectors, and schedules a flush. */
export function markStateKeyedDirty(
  kernel: Kernel,
  source: number | string,
  cMask: number,
  selectors: readonly string[],
  previousValue: unknown,
  nextValue: unknown,
): void {
  markDirty(kernel, source, cMask)
  const cold = kernel.cold
  if (cold && (cold.keyedBindings || cold.keyedLists)) {
    const pending = (cold.keyedPending ??= [])
    for (const selector of selectors) {
      pending.push(selector, previousValue, selector, nextValue)
    }
  }
  scheduleFlush(kernel)
}

/**
 * Marks a structural source (such as a virtual list window change) dirty
 * without invalidating authored `computed()` caches.
 */
export function markStructuralDirty(kernel: Kernel, source: number | string): void {
  if (kernel.dirtyMask === 0 && !kernel.cold?.dirtyOverflow && !(kernel.flags & F_NON_STRUCTURAL)) {
    kernel.flags |= F_STRUCTURAL_ONLY
  }
  if (kernel.dirtyMask !== -1) {
    if (typeof source === "number") {
      if (source !== 0) kernel.dirtyMask |= source
    } else {
      ;(ensureCold(kernel).dirtyOverflow ??= new Set()).add(source)
    }
  }
}

/** Forces the next update pass to visit every generated binding. */
export function markAllDirty(kernel: Kernel): void {
  kernel.dirtyMask = -1
  kernel.flags = (kernel.flags & ~F_STRUCTURAL_ONLY) | F_NON_STRUCTURAL
  kernel.cValid = 0
  const cold = kernel.cold
  if (cold) {
    cold.dirtyOverflow = null
    cold.computed?.clear()
  }
}

function enqueueAtDepth(kernel: Kernel): void {
  const depth = kernel.depth
  if (!(kernel.flags & F_IN_QUEUE)) {
    kernel.flags |= F_IN_QUEUE
    ;(flushQueue[depth] ??= []).push(kernel)
  }
  if (depth > flushQueueMaxDepth) flushQueueMaxDepth = depth
  if (flushQueueCurrentDepth >= 0) {
    if (depth <= flushQueueCurrentDepth) flushQueuePendingNext = true
    return
  }
  if (!flushQueueScheduled) {
    flushQueueScheduled = true
    scheduleNaosUpdate(drainFlushQueue)
  }
}

function drainFlushQueue(): void {
  flushQueueScheduled = false
  flushQueuePendingNext = false
  try {
    for (let depth = 0; depth <= flushQueueMaxDepth; depth += 1) {
      flushQueueCurrentDepth = depth
      const bucket = flushQueue[depth]
      if (!bucket) continue
      // Detach the bucket so re-scheduling at `depth` runs on the next turn.
      flushQueue[depth] = undefined
      for (const queued of bucket) {
        if (queued.depth === depth) queued.flags &= ~F_IN_QUEUE
      }
      for (const kernel of bucket) {
        if (
          kernel.depth !== depth ||
          (kernel.flags & (F_FLUSH_SCHEDULED | F_IN_QUEUE)) !== F_FLUSH_SCHEDULED
        ) {
          continue
        }
        kernel.flags &= ~F_FLUSH_SCHEDULED
        if (flushCounts) {
          // An effect that writes state it reads, like `n.set(n() + 1)`, would
          // queue a flush from every flush and never yield. Skip a kernel after
          // 100 flushes in a row; its dirty sources stay marked for the next
          // update, and other kernels go on (#345, #534).
          const count = (flushCounts.get(kernel) ?? 0) + 1
          flushCounts.set(kernel, count)
          if (count > 100) {
            if (count === 101) reportError(kernel, new Error("Naos: effect update loop stopped"))
            continue
          }
        }
        flush(kernel)
      }
    }
  } finally {
    flushQueueCurrentDepth = -1
    if (!flushQueuePendingNext) {
      flushQueueMaxDepth = -1
      flushCounts = null
    } else {
      flushCounts ??= new Map()
      if (!flushQueueScheduled) {
        flushQueueScheduled = true
        scheduleNaosUpdate(drainFlushQueue)
      }
    }
  }
}

/** Schedules a coalesced microtask flush in the global depth-ordered queue (#534). */
export function scheduleFlush(kernel: Kernel): void {
  enqueueScheduled = enqueueAtDepth
  if (kernel.flags & F_FLUSH_SCHEDULED) return
  kernel.flags |= F_FLUSH_SCHEDULED
  enqueueAtDepth(kernel)
}

/** Flushes pending work synchronously, cancelling a scheduled turn if present. */
export function flushSync(kernel: Kernel): void {
  kernel.flags &= ~F_FLUSH_SCHEDULED
  flush(kernel)
}

/** Executes the generated update pipeline within one host-update scope. */
export function flush(kernel: Kernel): void {
  kernel.flags &= ~F_PROP_FLUSH_QUEUED
  if (!(kernel.flags & F_MOUNTED)) return
  if (kernel.flags & F_BRANCHES_LOCKED) {
    kernel.flags |= F_FLUSH_MISSED
    return
  }

  // Code that runs in an update can ask for another one. While the outer one is
  // busy with new branches, the inner one only updates the bindings, so those
  // that follow don't run behind an outdated condition. The rest is up to the
  // outer one, once everything is in place.
  const isInner = (kernel.flags & F_BRANCH_PASS) !== 0
  let flushError: unknown
  let didFail = false
  let connection = kernel.connection
  const cold = kernel.cold
  if (cold?.updateAbort) beginUpdateHook?.(cold)

  try {
    const structuralOnly = (kernel.flags & F_STRUCTURAL_ONLY) !== 0 && kernel.dirtyMask !== -1
    kernel.flags &= ~(F_STRUCTURAL_ONLY | F_NON_STRUCTURAL)
    const mask = kernel.dirtyMask
    const overflow = cold?.dirtyOverflow ?? null
    kernel.dirtyMask = 0
    if (cold) cold.dirtyOverflow = null
    const bitmask = kernel.spec.bitmask === true
    if (!structuralOnly && !bitmask && cold?.computed) cold.computed.clear()
    let dirty: DirtySources = bitmask
      ? (mask as unknown as DirtySources)
      : mask === -1
        ? null
        : (overflow ?? emptyDirtySet)
    let extra: DirtySources = bitmask ? overflow : null
    runUpdatePass(kernel, dirty, extra)
    if (isInner) {
      branchesHook!.record(kernel, mask, overflow)
      return
    }
    if (kernel.flags & F_BRANCH_PASS) {
      ;[dirty, extra] = branchesHook!.settle(kernel, mask, overflow, connection)
      connection = kernel.connection
    }
    kernel.spec.syncFormValue?.call(kernel.element, kernel, dirty, extra)
    // A host moved while rendering already ran its effects in the reconnect.
    const effects = kernel.spec.effects
    if (effects && kernel.flags & F_EFFECTS_CONNECTED && kernel.connection === connection) {
      const effectCold = ensureCold(kernel)
      const outerPass = effectCold.effectPass
      effectCold.effectPass = connection
      try {
        effects.call(kernel.element, kernel, dirty, extra)
      } finally {
        effectCold.effectPass = outerPass
      }
    }
  } catch (error) {
    flushError = error
    didFail = true
    if (!isInner && kernel.flags & F_BRANCH_PASS) branchesHook!.finish(kernel)
    markAllDirty(kernel)
  } finally {
    const afterCold = isInner ? undefined : kernel.cold
    if (afterCold && (afterCold.pendingUpdateResolvers || afterCold.queuedHostTasks)) {
      finishUpdateHook?.(kernel, afterCold)
    }
  }

  if (didFail) reportError(kernel, flushError)
  const liveCold = kernel.cold
  if (liveCold?.liveWrites) liveWritesHook?.(kernel, liveCold)
}

/** Runs the generated bindings, then flushes any synchronously-batched children once. */
function runUpdatePass(kernel: Kernel, dirty: DirtySources, overflow: DirtySources = null): void {
  const syncStart = syncChildFlushes.length
  updatePassDepth += 1
  try {
    kernel.spec.update?.call(kernel.element, kernel, dirty, overflow)
    const cold = kernel.cold
    if (cold?.keyedPending) cold.runKeyed?.(kernel)
  } finally {
    updatePassDepth -= 1
    if (syncChildFlushes.length > syncStart) flushChildrenHook?.(syncStart)
  }
}

function flushSyncChildren(start: number): void {
  try {
    // A child flush may queue more entries; nested passes drain their own.
    for (let index = start; index < syncChildFlushes.length; index += 1) {
      const child = syncChildFlushes[index]!
      if (child.flags & F_PROP_FLUSH_QUEUED) flushSync(child)
    }
  } finally {
    syncChildFlushes.length = start
  }
}

/** Returns true when a generated guarded binding needs to run. */
export function shouldUpdate(dependencies: readonly string[] | null, dirty: DirtySources): boolean {
  if (dirty === null || dependencies === null) return true
  return dependencies.some((source) => dirty.has(source))
}

/** Returns a state accessor used by compiled `state()` bindings. */
export function stateAccessor<Value>(kernel: Kernel, name: string): StateAccessor<Value> {
  const state = (ensureCold(kernel).state ??= {})
  const read = (() => state[name] as Value) as StateAccessor<Value>

  read.set = (value) => {
    if (Object.is(state[name], value)) return
    const previousValue = state[name]
    state[name] = value
    markDirty(kernel, name)
    markKeyedSelectorsDirty(kernel, name, previousValue, value)
    scheduleFlush(kernel)
  }
  read.update = (updater) => {
    read.set(updater(read()))
  }

  return read
}

/** Wraps compiled private state read/write callbacks as a first-class state accessor when it escapes. */
export function makeStateAccessor<Value>(
  get: () => Value,
  set: (value: Value) => void,
): StateAccessor<Value> {
  const read = get as StateAccessor<Value>
  read.set = set
  read.update = (updater) => set(updater(read()))
  return read
}

/** Returns a cached compiler-generated `computed()` accessor. */
export function computedAccessor<Value>(
  kernel: Kernel,
  name: string,
  compute: () => Value,
): () => Value {
  return () => computedGet(kernel, name, compute)
}

/** Reads or computes one cached overflow `computed()` slot on `kernel.cold.computed`. */
export function computedGet<Value>(kernel: Kernel, name: string, compute: () => Value): Value {
  const cache = (ensureCold(kernel).computed ??= new Map())
  if (!cache.has(name)) {
    cache.set(name, compute())
  }
  return cache.get(name) as Value
}

/** Dispatches one compiler-declared Custom Event directly without allocating an emitter object. */
export function dispatchEmitter(
  element: HTMLElement,
  name: string,
  detail: unknown,
  options?: Readonly<EventInitOptions>,
): void {
  element.dispatchEvent(createNaosEvent(name, detail, options))
}

/**
 * Creates a compiler-declared Custom Event emitter. `options` holds the static
 * dispatch flags the compiler read from `event(name, options)`.
 */
export function emitter<Detail>(
  kernel: Kernel,
  name: string,
  options?: Readonly<EventInitOptions>,
): { readonly eventName: string; emit(detail: Detail): void } {
  return {
    eventName: name,
    emit(detail) {
      kernel.element.dispatchEvent(createNaosEvent(name, detail, options))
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
  beginUpdateHook = beginHostUpdateScope
  finishUpdateHook = finishHostUpdateScope
  abortUpdateHook = abortHostUpdateScope
  return () => ({
    // Deriving the id scans the host's root, so it runs only when read.
    get id() {
      return hostId(kernel)
    },
    element: kernel.element,
    root: kernel.root,
    props: kernel.props,
    signal: lifecycleSignal(kernel),
    update: () =>
      new Promise((resolve) => {
        ;(ensureCold(kernel).pendingUpdateResolvers ??= []).push(resolve)
        markAllDirty(kernel)
        scheduleFlush(kernel)
      }),
    queueTask: (task) => {
      ;(ensureCold(kernel).queuedHostTasks ??= []).push(task)
      scheduleFlush(kernel)
    },
    flushSync: () => flushSync(kernel),
  })
}

/**
 * Installs a component listener.
 *
 * A handler declaring a second parameter receives an abort signal scoped to its
 * latest run: it aborts on the next run of the same listener, on disposal and
 * when the host disconnects. The compiler emits one-parameter handlers when the
 * authored handler cannot observe that signal; those are installed as plain
 * listeners without per-dispatch controllers.
 */
export function listen(
  kernel: Kernel,
  node: EventTarget,
  type: string,
  handler: ((event: Event) => void) | ((event: Event, signal: AbortSignal) => void),
  options?: AddEventListenerOptions | boolean,
): () => void {
  const capture = typeof options === "boolean" ? options : options?.capture
  if (handler.length < 2) {
    const plain = handler as (event: Event) => void
    node.addEventListener(type, plain, options)
    return () => node.removeEventListener(type, plain, capture)
  }

  let controller: AbortController | undefined
  abortEventsHook = abortEventHandlers
  const abortCurrent = () => {
    const current = controller
    if (!current) return
    controller = undefined
    kernel.cold?.eventAbortControllers?.delete(current)
    current.abort(abortReason())
  }
  const listener = (event: Event) => {
    abortCurrent()
    const nextController = new AbortController()
    controller = nextController
    ;(ensureCold(kernel).eventAbortControllers ??= new Set()).add(nextController)
    handler(event, nextController.signal)
  }
  node.addEventListener(type, listener, options)

  return () => {
    abortCurrent()
    node.removeEventListener(type, listener, capture)
  }
}

/**
 * Installs a non-delegated listener on a `<For keepAlive>` row (#227).
 *
 * Suppresses dispatch while `record.parked` is true (preserving `{ once: true }`
 * until the first active invocation) and returns `(park?: boolean) => void`:
 * passing `true` aborts any in-flight invocation signal on park without
 * removing the listener, while calling without arguments disposes it.
 */
export function listenPooled(
  kernel: Kernel,
  node: EventTarget,
  type: string,
  record: KeyedListRecord,
  handler: ((event: Event) => void) | ((event: Event, signal: AbortSignal) => void),
  options?: AddEventListenerOptions | boolean,
): (park?: boolean) => void {
  const capture = typeof options === "boolean" ? options : options?.capture
  const once = typeof options === "object" && Boolean(options?.once)
  const nativeOptions = once ? { ...(options as AddEventListenerOptions), once: false } : options
  const takesSignal = handler.length >= 2

  let controller: AbortController | undefined
  if (takesSignal) abortEventsHook = abortEventHandlers
  const abortController = (target: AbortController | undefined) => {
    if (!target) return
    if (controller === target) controller = undefined
    kernel.cold?.eventAbortControllers?.delete(target)
    if (!target.signal.aborted) target.abort(abortReason())
  }
  let aborting = false
  const abortCurrent = () => {
    if (aborting) return
    aborting = true
    try {
      while (controller) abortController(controller)
    } finally {
      aborting = false
    }
  }
  let removed = false
  let disposed = false
  const removeListener = () => {
    if (removed) return
    removed = true
    node.removeEventListener(type, listener, capture)
  }
  const listener = (event: Event) => {
    if (disposed || removed || record.parked || aborting) return
    if (!takesSignal) {
      if (once) removeListener()
      ;(handler as (event: Event) => void)(event)
      return
    }
    abortCurrent()
    // An abort listener inside `abortCurrent()` can synchronously park, dispose, or consume `once`.
    if (disposed || removed || record.parked) return
    if (once) removeListener()
    const nextController = new AbortController()
    controller = nextController
    ;(ensureCold(kernel).eventAbortControllers ??= new Set()).add(nextController)
    try {
      ;(handler as (event: Event, signal: AbortSignal) => void)(event, nextController.signal)
    } finally {
      // Never leave an orphaned active controller if nested dispatch or re-entrant
      // teardown parked/disposed the row while `handler` ran (`removed` alone from
      // `{ once: true }` keeps the in-flight controller alive until park or dispose).
      if (disposed || record.parked) abortController(nextController)
    }
  }
  node.addEventListener(type, listener, nativeOptions)

  return (park?: boolean) => {
    if (!park) {
      disposed = true
      removeListener()
    }
    abortCurrent()
  }
}

/** Links the root element of a list row with delegated listeners to its record. */
export const ROW = Symbol("naos.row")

/** The record of the row in `container` that holds `node`, if it is still attached. */
function rowRecord(container: Node, node: Node | null): unknown {
  let parent: Node | null
  while (node && (parent = parentOf(node)) !== container) node = parent
  return (node as { [ROW]?: unknown } | null)?.[ROW]
}

/**
 * Installs one listener per event type for all rows of a list (#224).
 *
 * `handlers` maps the record property that holds a row element to the handler
 * of that element. The container listener runs in the capture phase, before
 * the event reaches any row, and adds the real listeners to the elements on
 * the event's path. The browser then calls them like directly installed ones,
 * so target, `currentTarget`, order, `stopPropagation()` and events that do
 * not bubble need no emulation.
 *
 * The listeners stay on the elements an event has reached; adding the same
 * function again has no effect. Removing them after a dispatch would take them
 * away from an outer event when a handler dispatches a nested one. Rows need
 * no cleanup: a handler only runs while its row is in the container.
 */
export function delegateRows<Rec>(
  container: Element,
  type: string,
  handlers: Record<string, (event: Event, record: Rec) => void>,
): void {
  const listeners = Object.entries(handlers).map(
    ([target, handler]) =>
      [
        target,
        (event: Event) => {
          const record = rowRecord(container, event.currentTarget as Node)
          if (record) handler(event, record as Rec)
        },
      ] as const,
  )
  container.addEventListener(
    type,
    (event) => {
      const path = event.composedPath() as Node[]
      let record: Record<string, unknown> | undefined
      for (let index = path.indexOf(container) - 1; index >= 0; index -= 1) {
        const node = path[index]!
        // Slots between the container and its row are on the path as well.
        if (parentOf(node) === container) record = rowRecord(container, node) as typeof record
        if (!record) continue
        for (const [target, listener] of listeners) {
          if (record[target] !== node) continue
          // A form can have a method of its own, or a field of that name.
          const own = node.addEventListener
          const add = typeof own === "function" ? own : member(node, "addEventListener")
          add.call(node, type, listener)
        }
      }
    },
    true,
  )
}

/**
 * Runs one generated effect with cleanup and dependency gating. Effects of a
 * host that disconnected earlier in the pass are skipped; a throwing effect is
 * reported without stopping the effects after it.
 */
export function runEffect(
  kernel: Kernel,
  index: number,
  dirty: DirtySources,
  dependencies: readonly string[] | null,
  body: () => Cleanup,
): void {
  const cold = kernel.cold
  const pass = cold?.effectPass ?? kernel.connection
  if (isStalePass(kernel, pass) || !shouldUpdate(dependencies, dirty)) return
  if (cold?.effectCleanups) cleanupEffect(kernel, cold, index)
  // The previous cleanup may have disconnected or moved the host.
  if (isStalePass(kernel, pass)) return
  let cleanup: Cleanup
  try {
    cleanup = body()
  } catch (error) {
    reportError(kernel, error)
    return
  }
  if (typeof cleanup !== "function") return
  const cleanups = (ensureCold(kernel).effectCleanups ??= [])
  cleanupEffectsHook = cleanupEffects
  // The effect disconnected or moved its host, or a nested pass already ran
  // it again: release this run instead of keeping or replacing a cleanup.
  if (isStalePass(kernel, pass) || cleanups[index] !== undefined) {
    runCallback(kernel, () => cleanup())
  } else {
    cleanups[index] = cleanup
  }
}

/** True when the host disconnected or reconnected since the effect pass began. */
function isStalePass(kernel: Kernel, pass: number): boolean {
  return !(kernel.flags & F_EFFECTS_CONNECTED) || kernel.connection !== pass
}

/**
 * The text of a JSX child expression: `null`, `undefined` and booleans render
 * nothing, as in JSX and the DSD prerender (#320).
 */
export function childText(value: unknown): string {
  return value == null || typeof value === "boolean" ? "" : String(value)
}

/** Attribute names and values in turn, or `0` for none. */
type BuildAttributes = readonly string[] | 0
type BuildChild = Node | string

/**
 * Fills a new element of a generated `mount()` or list row prototype. Every
 * child is appended on its own, so each string becomes one text node, also an
 * empty one that a binding fills later.
 */
function build<Built extends Element>(
  element: Built,
  attributes: BuildAttributes,
  children: readonly BuildChild[],
): Built {
  if (attributes) {
    for (let index = 0; index < attributes.length; index += 2) {
      element.setAttribute(attributes[index] as string, attributes[index + 1] as string)
    }
  }
  for (const child of children) element.append(child)
  return element
}

/**
 * Adds children to a node one after the other. A function creates its child
 * only when its turn comes, so custom elements construct in document order and
 * find the earlier ones in place.
 */
export function fill<Filled extends ParentNode>(
  parent: Filled,
  ...children: readonly (BuildChild | (() => BuildChild))[]
): Filled {
  for (const child of children) parent.append(typeof child === "function" ? child() : child)
  return parent
}

/** Fills the `content` of a new `<template>`, like {@link fill}. */
export function fillContent(
  element: HTMLElement,
  ...children: readonly (BuildChild | (() => BuildChild))[]
): HTMLElement {
  fill((element as HTMLTemplateElement).content, ...children)
  return element
}

/** Sets static attributes: namespace (`0` for none), name and value in turn. */
export function setAttrsNS<Target extends Element>(
  element: Target,
  ...attributes: readonly (string | 0)[]
): Target {
  for (let index = 0; index < attributes.length; index += 3) {
    const namespace = attributes[index]
    const name = attributes[index + 1] as string
    const value = attributes[index + 2] as string
    if (namespace) element.setAttributeNS(namespace, name, value)
    else element.setAttribute(name, value)
  }
  return element
}

/** Creates an HTML element with its static attributes and children. */
export function el(
  tag: string,
  attributes: BuildAttributes = 0,
  ...children: BuildChild[]
): HTMLElement {
  return build(document.createElement(tag), attributes, children)
}

/** `el()` in the inert document, where custom elements do not upgrade. */
export function inertEl(
  tag: string,
  attributes: BuildAttributes = 0,
  ...children: BuildChild[]
): HTMLElement {
  return build(inertDocument().createElement(tag), attributes, children)
}

/** `el()` for an SVG element. */
export function svgEl(
  tag: string,
  attributes: BuildAttributes = 0,
  ...children: BuildChild[]
): Element {
  return build(document.createElementNS("http://www.w3.org/2000/svg", tag), attributes, children)
}

/** `el()` for a MathML element. */
export function mathEl(
  tag: string,
  attributes: BuildAttributes = 0,
  ...children: BuildChild[]
): Element {
  return build(
    document.createElementNS("http://www.w3.org/1998/Math/MathML", tag),
    attributes,
    children,
  )
}

/**
 * Creates the `display: contents` span around a control-flow branch or a
 * list. `kind` is its `data-naos-control` value, if it has one.
 */
export function control(kind: string | 0 = 0, ...children: BuildChild[]): HTMLElement {
  const container = document.createElement("span")
  // Through CSSOM: a strict `style-src` blocks a `style` attribute.
  container.style.display = "contents"
  return build(container, kind ? ["data-naos-control", kind] : 0, children)
}

/** Creates a text node that the component keeps a reference to. */
export function text(value = ""): Text {
  return document.createTextNode(value)
}

/** Writes or removes one native attribute using JSX's nullish/falsy semantics. */
export function setAttr(element: Element, name: string, value: unknown, removeFalse = true): void {
  if (value == null || (removeFalse && value === false)) {
    element.removeAttribute(name)
    return
  }
  element.setAttribute(name, String(value))
}

/**
 * `setAttr()` for an attribute in `namespace`, such as `xlink:href` on an SVG
 * element. `name` is the qualified name. Kept apart from `setAttr()` so
 * components without namespaced attributes don't ship it.
 */
export function setAttrNS(element: Element, namespace: string, name: string, value: unknown): void {
  if (value == null || value === false) {
    element.removeAttributeNS(namespace, name.slice(name.indexOf(":") + 1))
  } else {
    element.setAttributeNS(namespace, name, String(value))
  }
}

/**
 * The string an attribute binding writes, or `null` when it removes the
 * attribute. List rows cache this value to skip unchanged writes.
 */
export function attrValue(value: unknown, removeFalse = true): string | null {
  return value == null || (removeFalse && value === false) ? null : String(value)
}

/** Maps `true` and `false` to the keywords of an enumerated attribute, such as `spellcheck`. */
export function attrKeyword(value: unknown, on: string, off: string): unknown {
  return value === true ? on : value === false ? off : value
}

/**
 * `setAttr()` for a binding that reruns on every flush: compares with the
 * attribute's current DOM value, so an unchanged value records no mutation.
 */
export function diffAttr(element: Element, name: string, value: unknown, removeFalse = true): void {
  const next = attrValue(value, removeFalse)
  if (element.getAttribute(name) !== next) setAttr(element, name, next)
}

/**
 * Writes a boolean attribute together with its live property (`disabled`,
 * `checked`, `selected`): once the user changed the control, only the property
 * decides what it shows (#222).
 */
export function setBoolean(element: Element, name: string, value: unknown): void {
  const next = Boolean(value)
  setAttr(element, name, next)
  ;(element as unknown as Record<string, unknown>)[name] = next
}

/** Writes a form control's `value` attribute together with its live property. */
export function setValue(element: Element, value: unknown): void {
  setAttr(element, "value", value)
  ;(element as HTMLInputElement).value = attrValue(value) ?? ""
}

/**
 * Shows or hides the container of a `<Show>`/`<Switch>` branch. An inline
 * `display: contents` overrides the browser's `[hidden]` rule, so the semantic
 * state and the effective display stay in sync. A branch whose visibility did
 * not change is not written.
 */
export function showBranch(element: HTMLElement, visible: boolean): void {
  if (element.hidden === visible) {
    element.hidden = !visible
    element.style.display = visible ? "contents" : "none"
  }
}

/**
 * Builds the content of a `<Show>`/`<Switch>` branch that opens for the first
 * time. It goes into the document after the update pass, so its children find
 * all nodes with their bindings in place when they connect.
 */
export function insertBranch(
  kernel: Kernel,
  container: Element,
  build: () => DocumentFragment,
): void {
  branchesHook = { finish: finishBranches, record: recordPass, settle: settleBranches }
  if (!(kernel.flags & F_BRANCH_PASS)) {
    const { connection } = kernel
    branchPasses.set(kernel, { branches: [], connection, mask: 0, overflow: null })
  }
  kernel.flags |= F_BRANCH_PASS | F_BRANCHES_LOCKED
  let hasMissedFlush: number
  try {
    const content = build.call(kernel.element)
    // A branch inside another new one arrives in the document together with it.
    // The host itself may be out of the document for a moment.
    if (container.isConnected || kernel.root.contains(container)) {
      branchPasses.get(kernel)!.branches.push([container, content])
    } else {
      container.append(content)
    }
  } finally {
    hasMissedFlush = kernel.flags & F_FLUSH_MISSED
    kernel.flags &= ~(F_BRANCHES_LOCKED | F_FLUSH_MISSED)
  }
  // The new children may have changed the condition of their own branch.
  if (hasMissedFlush) flushSync(kernel)
}

/** Inserts the branches that the update has built so far. */
function insertBranches(kernel: Kernel, { branches }: BranchPass): void {
  // Inner updates may have built a later branch first.
  branches.sort(([a], [b]) => (a.compareDocumentPosition(b) & 4 ? -1 : 1))
  kernel.flags |= F_BRANCHES_LOCKED
  for (const [container, content] of branches.splice(0)) container.append(content)
  kernel.flags &= ~(F_BRANCHES_LOCKED | F_FLUSH_MISSED)
}

/** Ends the branch pass. A failed update may still have branches to insert. */
function finishBranches(kernel: Kernel): void {
  insertBranches(kernel, branchPasses.get(kernel)!)
  branchPasses.delete(kernel)
  kernel.flags &= ~F_BRANCH_PASS
  if (kernel.dirtyMask || kernel.cold?.dirtyOverflow) scheduleFlush(kernel)
}

/** Remembers what a pass updates, for the effects at the end of the update. */
function recordPass(kernel: Kernel, mask: number, overflow: Set<string> | null): void {
  const pass = branchPasses.get(kernel)!
  pass.mask |= mask
  if (overflow) pass.overflow = new Set([...(pass.overflow ?? []), ...overflow])
}

/**
 * Inserts the new branches and updates the bindings of what changed meanwhile.
 * Returns the dirty sources of the whole update for its effects.
 */
function settleBranches(
  kernel: Kernel,
  mask: number,
  overflow: Set<string> | null,
  connection: number,
): readonly [dirty: DirtySources, overflow: DirtySources] {
  const pass = branchPasses.get(kernel)!
  const isBitmask = kernel.spec.bitmask === true
  const toDirty = (passMask: number, passOverflow: Set<string> | null): DirtySources =>
    isBitmask
      ? (passMask as unknown as DirtySources)
      : passMask === -1
        ? null
        : (passOverflow ?? emptyDirtySet)
  // If the host moved before its first new branch, the effects already ran for
  // what changed up to then.
  if (pass.connection === connection) recordPass(kernel, mask, overflow)
  // Only new branches need another pass. Other changes are up to the next update.
  while (pass.branches.length > 0) {
    insertBranches(kernel, pass)
    const { cold, dirtyMask: nextMask } = kernel
    const next = cold?.dirtyOverflow ?? null
    if (!(kernel.flags & F_MOUNTED) || !(nextMask || next)) break
    kernel.flags &= ~(F_FLUSH_SCHEDULED | F_STRUCTURAL_ONLY | F_NON_STRUCTURAL)
    kernel.dirtyMask = 0
    if (cold) cold.dirtyOverflow = null
    if (!isBitmask) cold?.computed?.clear()
    recordPass(kernel, nextMask, next)
    runUpdatePass(kernel, toDirty(nextMask, next), isBitmask ? next : null)
  }
  finishBranches(kernel)
  return [toDirty(pass.mask, pass.overflow), isBitmask ? pass.overflow : null]
}

/** `showBranch()` for the `<g>`/`<tspan>` containers SVG uses, which have no `hidden`. */
export function showSvgBranch(element: SVGElement, visible: boolean): void {
  if ((element.style.display === "none") === visible) {
    element.style.display = visible ? "" : "none"
  }
}

/** The rows of a list expression: nullish renders none, iterables become arrays. */
export function listItems<Item>(source: Iterable<Item> | null | undefined): readonly Item[] {
  if (Array.isArray(source)) return source as readonly Item[]
  return source == null ? [] : Array.from(source)
}

/** Empty per-node cache for `applySpreadAttributes()`. */
export function spreadCache(): SpreadAttributeCache {
  return { names: new Set(), listeners: new Map(), styles: new Set(), raw: false }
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

/**
 * Applies one property of a static-key JSX style object (`style={{ "--x": v }}`).
 * `previous` is the value this binding last applied (`null` when unset); the
 * DOM is written only when the normalized value changes. Returns the value to
 * pass as `previous` next time.
 */
export function setStyleProp(
  target: StyleTarget,
  property: string,
  value: unknown,
  previous: string | null,
): string | null {
  const next = value == null || value === false ? null : String(value)
  if (next !== previous) setStyleProperty(target, property, next)
  return next
}

/**
 * Applies a dynamic JSX spread and removes values that disappeared since its last update.
 *
 * Spread objects often carry data from outside the component (server JSON, URL
 * state), so keys are filtered before they reach the DOM:
 *
 * - `onX` keys with an uppercase letter after `on` become event listeners when
 *   their value is a function; any other key starting with `on` is skipped, so
 *   a string never becomes an inline event handler attribute (`onclick`).
 * - `innerHTML`, `outerHTML` and `srcdoc`, and the prototype keys `__proto__`,
 *   `constructor` and `prototype`, are skipped.
 * - Every other key is written as an attribute. On native elements, only live
 *   state that an attribute cannot reach (see `spreadLiveProperties`) is also
 *   assigned as a property. On custom elements, properties their own class
 *   defines also receive the raw value.
 *
 * A skipped key logs one console warning per kind of key.
 */
export function applySpreadAttributes(
  target: StyleTarget,
  cache: SpreadAttributeCache,
  values: unknown,
): void {
  const entries = Object.entries(values ?? {}).filter(([name]) => !isBlockedSpreadKey(name))
  const seen = new Set(entries.map(([name]) => name))
  // Remove stale keys first, so resetting one (`value`, `className`) cannot
  // undo a related key (`valueAsDate`, `class`) applied by this spread.
  for (const name of Array.from(cache.names)) {
    if (!seen.has(name)) removeSpreadValue(target, cache, name)
  }
  for (const [name, value] of entries) applySpreadValue(target, cache, name, value)
  cache.names = seen
}

// Assigning these through a spread would parse markup or replace an object's
// prototype; the attribute forms are either inert or (`srcdoc`) markup sinks.
const blockedSpreadKeys = new Set([
  "innerhtml",
  "outerhtml",
  "srcdoc",
  "__proto__",
  "constructor",
  "prototype",
])

// Live state of native elements that the matching attribute stops
// controlling after user input or playback (`value`, `checked`, `selected`,
// `muted`) or that has no attribute at all. Every other key on a native element
// is attribute-only: assigning reflected properties such as `title` or `href`
// would write `false` or `""` back into the attribute. The entry is the
// property's type. Removing a key resets a string to `""`, a boolean to
// `false` and an object to `null`, and leaves a number or a view of `value`
// (`valueAsDate`) as it is, so it cannot clear a `value` set in the same spread.
type SpreadLiveProperty = "string" | "boolean" | "number" | "object" | "view"
const spreadLiveProperties: ReadonlyMap<string, SpreadLiveProperty> = new Map<
  string,
  SpreadLiveProperty
>([
  ["value", "string"],
  ["checked", "boolean"],
  ["selected", "boolean"],
  ["indeterminate", "boolean"],
  ["muted", "boolean"],
  ["selectedIndex", "number"],
  ["valueAsNumber", "number"],
  ["valueAsDate", "view"],
  ["volume", "number"],
  ["currentTime", "number"],
  ["playbackRate", "number"],
  ["defaultPlaybackRate", "number"],
  ["srcObject", "object"],
  ["scrollTop", "number"],
  ["scrollLeft", "number"],
])

const spreadWarnings = new Set<string>()

function isBlockedSpreadKey(name: string): boolean {
  if (/^on[A-Z]/.test(name)) return false
  const lower = name.toLowerCase()
  if (lower.startsWith("on")) {
    warnBlockedSpreadKey(
      "handler",
      `naos-ui: ignored "${name}" in a JSX spread. Spreads never set inline event handler attributes; pass a function as an onX key such as onClick.`,
    )
    return true
  }
  if (blockedSpreadKeys.has(lower)) {
    warnBlockedSpreadKey(
      lower,
      `naos-ui: ignored "${name}" in a JSX spread. Spreads never write innerHTML, outerHTML, srcdoc, __proto__, constructor or prototype.`,
    )
    return true
  }
  return false
}

function warnBlockedSpreadKey(kind: string, message: string): void {
  if (spreadWarnings.has(kind)) return
  spreadWarnings.add(kind)
  console.warn(message)
}

/** Resets module-scoped spread warning state for isolated tests. */
export function resetSpreadWarningsForTesting(): void {
  spreadWarnings.clear()
}

/**
 * Whether `name` is a property the custom element itself defines, such as a
 * Naos prop: an own field, or a member of its class chain below `HTMLElement`
 * (which also covers a prop named like an inherited one, such as `children`).
 * Those receive the raw spread value, as rich props need; inherited element
 * properties (`title`, `id`, `innerHTML`) stay attribute-only.
 */
function isCustomElementProperty(target: StyleTarget, name: string): boolean {
  const member = customElementMember(target, name)
  if (!member) return false
  // Own fields and accessors (such as Naos props) qualify; methods on the class
  // such as `connectedCallback` never take a spread value.
  return member.own
    ? member.descriptor.set !== undefined || member.descriptor.writable === true
    : member.descriptor.set !== undefined ||
        (member.descriptor.writable === true && typeof member.descriptor.value !== "function")
}

/** Finds `name` as an own field of a custom element or in its class chain below `HTMLElement`. */
function customElementMember(
  target: StyleTarget,
  name: string,
): { descriptor: PropertyDescriptor; own: boolean } | null {
  if (!target.localName.includes("-")) return null
  const own = Object.getOwnPropertyDescriptor(target, name)
  if (own) return { descriptor: own, own: true }
  const base = typeof HTMLElement === "undefined" ? null : HTMLElement.prototype
  for (
    let prototype: object | null = Object.getPrototypeOf(target) as object | null;
    prototype && prototype !== base && prototype !== Object.prototype;
    prototype = Object.getPrototypeOf(prototype) as object | null
  ) {
    const descriptor = Object.getOwnPropertyDescriptor(prototype, name)
    if (descriptor) return { descriptor, own: false }
  }
  return null
}

/**
 * Writes a custom element property from a spread. `null`, `undefined` and a
 * removed key restore a Naos prop's declared default (a fresh copy of an array
 * or plain object), or assign `undefined` on other custom elements.
 */
/**
 * The kernel spec's defaults are shared by every instance, while each instance
 * evaluates its own default expression. Deep-copy arrays, plain objects
 * (keeping a null prototype), Maps, Sets and Dates so restoring a default never
 * shares mutable state with another instance or with the spec itself. Other
 * values (functions, class instances) are kept as they are.
 */
function freshDefault(value: unknown, seen = new Map<object, unknown>()): unknown {
  if (value === null || typeof value !== "object") return value
  const copied = seen.get(value)
  if (copied !== undefined) return copied
  // Exact built-in prototypes only: subclasses are class instances and are kept.
  const prototype = Object.getPrototypeOf(value) as object | null
  if (prototype === Array.prototype) {
    const copy: unknown[] = []
    seen.set(value, copy)
    for (const item of value as unknown[]) copy.push(freshDefault(item, seen))
    return copy
  }
  if (prototype === Date.prototype) return new Date((value as Date).getTime())
  if (prototype === Map.prototype) {
    const copy = new Map()
    seen.set(value, copy)
    // Keys stay shared: they are identities that lookups compare against.
    for (const [key, item] of value as Map<unknown, unknown>) {
      copy.set(key, freshDefault(item, seen))
    }
    return copy
  }
  if (prototype === Set.prototype) {
    const copy = new Set()
    seen.set(value, copy)
    for (const item of value as Set<unknown>) copy.add(freshDefault(item, seen))
    return copy
  }
  if (prototype !== Object.prototype && prototype !== null) return value
  const copy = Object.create(prototype) as Record<string, unknown>
  seen.set(value, copy)
  for (const key of Object.keys(value)) {
    copy[key] = freshDefault((value as Record<string, unknown>)[key], seen)
  }
  return copy
}

function writeCustomElementProperty(target: StyleTarget, name: string, value: unknown): void {
  let next = value
  if (value == null) {
    const spec = (target as KernelElement)[K]?.spec
    next = freshDefault(spec?.defaults?.[spec.props?.[name]?.source ?? name])
  }
  try {
    ;(target as unknown as Record<string, unknown>)[name] = next
  } catch {}
}

function writeSpreadLiveProperty(
  target: StyleTarget,
  name: string,
  value: unknown,
  removed: boolean,
): void {
  const type = spreadLiveProperties.get(name)
  // A custom element's own member of the same name (such as a `value()`
  // method) is not the native live property.
  if (!type || !(name in target) || customElementMember(target, name)) return
  const empty = removed || value == null || value === false
  if ((type === "number" && empty) || (type === "view" && removed)) return
  const next =
    type === "string"
      ? empty
        ? ""
        : String(value)
      : type === "boolean"
        ? Boolean(value)
        : type === "number"
          ? Number(value)
          : empty
            ? null
            : value
  const attributeName = attributeNameFromSpreadKey(name)
  const hadAttribute = target.hasAttribute(attributeName)
  try {
    ;(target as unknown as Record<string, unknown>)[name] = next
  } catch {}
  // Some `value` properties reflect (`<option>`, checkbox and hidden inputs):
  // clearing them must not leave `value=""` in place of their fallback value.
  if (type === "string" && empty && !hadAttribute && target.hasAttribute(attributeName)) {
    target.removeAttribute(attributeName)
  }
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

  // A custom element's own property takes the raw value; the element reflects
  // it under its own attribute name if it wants to.
  if (isCustomElementProperty(target, name)) {
    writeCustomElementProperty(target, name, value)
    return
  }

  const attributeName = attributeNameFromSpreadKey(name)
  const keywords =
    typeof value === "boolean"
      ? enumeratedBooleanKeywords.get(attributeName.toLowerCase())
      : undefined
  if (keywords) {
    target.setAttribute(attributeName, value ? keywords[0] : keywords[1])
  } else if (value == null || (value === false && !attributeName.startsWith("aria-"))) {
    target.removeAttribute(attributeName)
  } else {
    const attributeValue = attributeName.startsWith("aria-")
      ? String(value)
      : value === true
        ? ""
        : String(value)
    target.setAttribute(attributeName, attributeValue)
  }
  writeSpreadLiveProperty(target, name, value, false)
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

  if (isCustomElementProperty(target, name)) {
    writeCustomElementProperty(target, name, undefined)
    return
  }
  target.removeAttribute(attributeNameFromSpreadKey(name))
  writeSpreadLiveProperty(target, name, undefined, true)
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
  const style = member(target, "style")
  if (property.startsWith("--")) {
    if (value == null) style.removeProperty(property)
    else style.setProperty(property, value)
    return
  }
  ;(style as unknown as Record<string, string>)[property] = value ?? ""
}

// Enumerated attributes where `false` is a value, not an absent boolean:
// removing the attribute would restore the element's default (spellchecking,
// dragging links). Keep in sync with the compiler's
// `enumerated_boolean_keywords()`.
const enumeratedBooleanKeywords: ReadonlyMap<string, readonly [string, string]> = new Map<
  string,
  readonly [string, string]
>([
  ["spellcheck", ["true", "false"]],
  ["draggable", ["true", "false"]],
  ["contenteditable", ["true", "false"]],
  ["writingsuggestions", ["true", "false"]],
  ["translate", ["yes", "no"]],
  ["autocorrect", ["on", "off"]],
])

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

/** Caches one constructable sheet and its 1-element `[sheet]` array per generated module (#535). */
export function lazySheet(sources: readonly string[]): () => CSSStyleSheet[] {
  let sheets: CSSStyleSheet[] | undefined
  return () => {
    if (!sheets) {
      const sheet = new CSSStyleSheet()
      sheet.replaceSync(sources.join("\n"))
      sheets = [sheet]
    }
    return sheets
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
    if (!callback || !(kernel.flags & F_EFFECTS_CONNECTED)) {
      release()
      return
    }
    if (active?.callback === callback) return
    release()
    // A previous cleanup can disconnect the host or install another binding.
    if (active || !(kernel.flags & F_EFFECTS_CONNECTED)) return
    const binding: Binding = { callback, signal: lifecycleSignal(kernel) }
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

/** Records of duplicate keys from the last `reconcileKeyed()` call per container. */
const keyedDuplicates = new WeakMap<Node, readonly unknown[]>()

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
  let duplicates: Record[] | undefined

  for (let index = 0; index < items!.length; index += 1) {
    const item = items![index]!
    const key = keyOf!(item, index)
    // A key an earlier item already used gets a record of its own, kept out
    // of the map and released by the next call (#236).
    const duplicate = nextRecords.has(key)
    const record = (duplicate ? undefined : records.get(key)) ?? build!(item, index)
    patch!(record, item, index)
    if (duplicate) (duplicates ??= []).push(record)
    else nextRecords.set(key, record)
    nodes.push(record.node)
  }

  reconcileKeyedNodesByCursor(container, nodes)

  // Hand the duplicates over before any dispose callback runs, so a throwing
  // one cannot leave them untracked.
  const stale = keyedDuplicates.get(container) as Record[] | undefined
  if (duplicates && dispose) keyedDuplicates.set(container, duplicates)
  else keyedDuplicates.delete(container)
  if (dispose) {
    for (const [key, record] of records) {
      if (!nextRecords.has(key)) dispose(record)
    }
    if (stale) for (const record of stale) dispose(record)
  }
  return nextRecords
}

const duplicateKeyWarnings = new WeakSet<Node>()

/**
 * Development builds of generated lists call this for a key that an earlier
 * row of the same update already used. Warns once per list container.
 */
export function warnDuplicateKey(container: Node, tagName: string, key: unknown): void {
  if (duplicateKeyWarnings.has(container)) return
  duplicateKeyWarnings.add(container)
  console.warn(
    `naos-ui: <${tagName}> rendered a list with the duplicate key ${String(key)}. Give every row a unique key; rows with a repeated key are recreated on every update.`,
  )
}

/**
 * Development builds call this before a virtual list creates its layout, with
 * the `<For virtual>` options that read a module constant or an import. The
 * compiler checks literals itself, by the same rules.
 */
export function checkVirtualNumbers(tagName: string, numbers: Record<string, unknown>): void {
  for (const [option, value] of Object.entries(numbers)) {
    const isCount = option === "overscan" || option === "headerRows"
    const valid = isCount
      ? Number.isInteger(value) && (value as number) >= 0
      : Number.isFinite(value) && (value as number) > 0
    if (valid) continue
    const received = typeof value === "string" ? JSON.stringify(value) : String(value)
    throw new RangeError(
      `naos-ui: <${tagName}> has a <For virtual> list whose \`${option}\` is ${received}. It must be a ${isCount ? "non-negative integer" : "positive number"}.`,
    )
  }
}

/** Horizontal lists `checkHorizontalList()` has looked at. */
const checkedLists = /* @__PURE__ */ new WeakSet<Element>()

/**
 * Development builds call this after they rendered a horizontal virtual list.
 * Once its rows show, warns if the CSS doesn't lay them out side by side: the
 * list looks almost right then, but jumps and leaves gaps as it scrolls.
 */
export function checkHorizontalList(
  tagName: string,
  list: HTMLElement,
  scroller: HTMLElement,
  size = 0,
): void {
  if (checkedLists.has(list)) return
  // In the next frame, so it doesn't force a layout in the middle of an update.
  globalThis.requestAnimationFrame?.(() => {
    const rows = [...list.children].filter(
      (row): row is HTMLElement => !row.hasAttribute("data-naos-virtual-spacer"),
    )
    if (checkedLists.has(list) || !rows[1]?.getClientRects().length) return
    checkedLists.add(list)
    const starts = rows.map((row) => row.offsetLeft)
    // Rows run to the left in a right-to-left list.
    const distance = starts[1]! - starts[0]!
    const inOneLine = starts.every(
      (start, index) => index === 0 || (start - starts[index - 1]!) * distance > 0,
    )
    const { overflowX, scrollSnapType } = getComputedStyle(scroller)
    const problem = !inOneLine
      ? "whose rows aren't side by side in one line. Set `display: flex` on the list and `flex: none` on its rows"
      : Math.abs(distance) < size - 1
        ? `with \`size: ${size}\`, but its rows are only ${Math.abs(distance)}px apart. Give them that width, and \`flex: none\` so they don't shrink`
        : overflowX === "visible" || overflowX === "clip"
          ? 'that can\'t scroll sideways. Set `overflow-x: auto` on the list for `scroller: "self"`, or on an element around it'
          : /^(x|inline|both) mandatory/.test(scrollSnapType)
            ? "with mandatory scroll snapping, which stops at the last rendered row. Use `scroll-snap-type: x proximity`"
            : undefined
    if (problem) console.warn(`naos-ui: <${tagName}> has a horizontal virtual list ${problem}.`)
  })
}

/** The scroller of a virtual list. Only a window has `scrollY`. */
type ListScroller = HTMLElement & { readonly scrollY?: number }

/** What a jump uses of a driver of `@naos-ui/virtual`. */
type JumpDriver = {
  readonly scroller: ListScroller
  measure(): void
  scrollToIndex(index: number, options?: object): void
}

/** The arguments of `scrollToIndex()` and, once it waits, the scroll offset it waits at. */
type ListJump = [index: number, options?: object, waitsAt?: number]

/** Drivers whose hidden list a jump waits for, with what ends the wait. */
const hiddenLists = /* @__PURE__ */ new WeakMap<JumpDriver, () => void>()

/**
 * The element whose box a list has. `<Show>` and sibling elements put rows into
 * a `display: contents` wrapper, which has none itself.
 */
function boxOf(list: Element): Element {
  let box = list
  while (getComputedStyle(box).display === "contents") {
    box = box.parentElement ?? (box.getRootNode() as ShadowRoot).host
  }
  return box
}

/** The scroll offset of a scroller, or `undefined` while it has no viewport. */
type ReadScrollOffset = (scroller: ListScroller) => number | undefined

const verticalScrollOffset: ReadScrollOffset = (scroller) =>
  scroller.scrollY ?? (scroller.clientHeight ? scroller.scrollTop : undefined)

/**
 * The jump helpers get this one for a horizontal list. Its height says nothing:
 * a list that shows is 0px high until it has rows.
 */
export const horizontalScrollOffset: ReadScrollOffset = (scroller) =>
  scroller.clientWidth ? scroller.scrollLeft : undefined

/**
 * Notes where the reader is while a jump waits, so it can tell whether they
 * scrolled. It does so in the next frame, because until then the driver, or a
 * router that just mounted the page, may scroll as well.
 */
function holdListJump(
  kernel: Kernel,
  driver: JumpDriver | undefined,
  jump: ListJump,
  readOffset: ReadScrollOffset,
): void {
  globalThis.requestAnimationFrame?.(() => {
    jump[2] = driver && kernel.element.isConnected ? readOffset(driver.scroller) : undefined
  })
}

/** `scrollToIndex()` of a virtual list's `ref`. Like a state write, it waits for the next update. */
export function requestListJump(
  kernel: Kernel,
  source: number | string,
  driver: JumpDriver | undefined,
  jump: ListJump,
  readOffset = verticalScrollOffset,
): void {
  holdListJump(kernel, driver, jump, readOffset)
  markStructuralDirty(kernel, source)
  scheduleFlush(kernel)
}

/**
 * Generated code calls this with a requested jump after it rendered the list.
 * Returns `false` while the list is empty, hidden or disconnected. The jump
 * then stays for the next update, which also comes once a hidden list shows. A
 * reader who scrolled in the meantime stays where they are.
 */
export function runListJump(
  kernel: Kernel,
  source: number | string,
  list: Element,
  driver: JumpDriver,
  jump: ListJump,
  count: number,
  readOffset = verticalScrollOffset,
): boolean {
  // The next connection brings a new driver.
  if (!kernel.element.isConnected) return false
  const { scroller } = driver
  // `checkVisibility()` also knows a closed <details> and `content-visibility`.
  const isShown = () =>
    readOffset(scroller) !== undefined && boxOf(list).checkVisibility?.() !== false
  const shown = isShown()
  const stop = hiddenLists.get(driver)
  if (stop && shown) {
    stop()
    // The list may have corrected its scroll offset as soon as it showed, so
    // that says nothing about the reader. Their scrolling ended the wait below.
    jump[2] = undefined
  }
  const offset = readOffset(scroller)
  if (jump[2] !== undefined && offset !== undefined && jump[2] !== offset) {
    stop?.()
    return true
  }
  if (shown && count > 0) {
    jump[2] = undefined
    driver.measure()
    driver.scrollToIndex(jump[0], jump[1])
    return true
  }
  if (!shown && !stop && globalThis.ResizeObserver) {
    watchHiddenList(kernel, source, list, driver, isShown)
  }
  holdListJump(kernel, driver, jump, readOffset)
  return false
}

/** Updates the component once a hidden list shows, or when the content around it scrolls. */
function watchHiddenList(
  kernel: Kernel,
  source: number | string,
  list: Element,
  driver: JumpDriver,
  isShown: () => boolean,
): void {
  const { scroller } = driver
  const signal = lifecycleSignal(kernel)
  // The document gets the scroll events of its scrolling element.
  const { ownerDocument } = list
  const scrolls = scroller === ownerDocument.scrollingElement ? ownerDocument : scroller
  const update = () => {
    markStructuralDirty(kernel, source)
    scheduleFlush(kernel)
  }
  const observer = new ResizeObserver(() => {
    if (isShown()) update()
  })
  const stop = () => {
    observer.disconnect()
    hiddenLists.delete(driver)
    scrolls.removeEventListener("scroll", update)
    signal.removeEventListener("abort", stop)
  }
  hiddenLists.set(driver, stop)
  scrolls.addEventListener("scroll", update)
  signal.addEventListener("abort", stop)
  observer.observe(boxOf(list))
  if (!("scrollY" in scroller)) observer.observe(scroller)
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

export type KeyedListRecord = {
  key: unknown
  node: Node
  /** Marked on a row whose key duplicated an earlier row in the same render. */
  dup?: boolean
  /** True while the row is detached inside a `<For keepAlive>` pool (#227). */
  parked?: boolean
}

function sameKey(a: unknown, b: unknown): boolean {
  return a === b || (a !== a && b !== b)
}

function removeAllRecords(container: Node, records: readonly KeyedListRecord[]): void {
  if (
    records.length > 0 &&
    container.firstChild === records[0]!.node &&
    container.lastChild === records[records.length - 1]!.node
  ) {
    container.textContent = ""
    return
  }
  for (let index = 0; index < records.length; index += 1) {
    container.removeChild(records[index]!.node)
  }
}

/**
 * Array-first two-ended keyed list reconciler (#533).
 *
 * Matches common prefix, common suffix, and two-ended swaps directly by key on
 * the ordered `previous` record array before allocating any `Map`. Only the
 * unmatched middle slice allocates one temporary `Map<Key, number>` and runs
 * LIS directly on its indices in a single pass.
 */
export function reconcileKeyedList<Item, Rec extends KeyedListRecord>(
  container: Node,
  previous: Rec[],
  items: readonly Item[],
  keyOf: (item: Item, index: number) => unknown,
  create: (item: Item, index: number, key: unknown) => Rec,
  patch: (record: Rec, item: Item, index: number) => void,
  dispose?: (record: Rec) => void,
  warnDuplicate?: (key: unknown) => void,
): Rec[] {
  const prevLen = previous.length
  const nextLen = items.length

  if (nextLen === 0) {
    if (prevLen === 0) return previous
    removeAllRecords(container, previous)
    if (dispose) {
      for (let index = 0; index < prevLen; index += 1) dispose(previous[index]!)
    }
    return []
  }

  const next: Rec[] = []
  next.length = nextLen
  if (prevLen === 0) {
    const seen = warnDuplicate ? new Set<unknown>() : undefined
    postUpgradeMountDepth += 1
    try {
      for (let index = 0; index < nextLen; index += 1) {
        const item = items[index]!
        const key = keyOf(item, index)
        const record = create(item, index, key)
        if (seen) {
          if (seen.has(key)) {
            record.dup = true
            warnDuplicate!(key)
          } else {
            seen.add(key)
          }
        }
        next[index] = record
        container.insertBefore(record.node, null)
      }
    } finally {
      postUpgradeMountDepth -= 1
    }
    return next
  }

  const parent = container as MoveParent
  const movable = typeof parent.moveBefore === "function" && container.isConnected
  let prevStart = 0
  let prevEnd = prevLen - 1
  let nextStart = 0
  let nextEnd = nextLen - 1
  let nextStartKey = keyOf(items[0]!, 0)
  let nextEndKey = nextLen > 1 ? keyOf(items[nextEnd]!, nextEnd) : nextStartKey

  for (;;) {
    while (prevStart <= prevEnd && nextStart <= nextEnd) {
      const prev = previous[prevStart]!
      if (prev.dup || !sameKey(prev.key, nextStartKey)) break
      patch(prev, items[nextStart]!, nextStart)
      next[nextStart] = prev
      prevStart += 1
      nextStart += 1
      if (nextStart <= nextEnd) {
        nextStartKey = nextStart === nextEnd ? nextEndKey : keyOf(items[nextStart]!, nextStart)
      }
    }
    while (prevStart <= prevEnd && nextStart <= nextEnd) {
      const prev = previous[prevEnd]!
      if (prev.dup || !sameKey(prev.key, nextEndKey)) break
      patch(prev, items[nextEnd]!, nextEnd)
      next[nextEnd] = prev
      prevEnd -= 1
      nextEnd -= 1
      if (nextStart <= nextEnd) {
        nextEndKey = nextEnd === nextStart ? nextStartKey : keyOf(items[nextEnd]!, nextEnd)
      }
    }
    if (prevStart > prevEnd || nextStart > nextEnd) break

    const prevFirst = previous[prevStart]!
    if (!prevFirst.dup && sameKey(prevFirst.key, nextEndKey)) {
      patch(prevFirst, items[nextEnd]!, nextEnd)
      next[nextEnd] = prevFirst
      moveNode(
        parent,
        movable,
        prevFirst.node,
        nextEnd + 1 < nextLen ? next[nextEnd + 1]!.node : null,
      )
      prevStart += 1
      nextEnd -= 1
      if (nextStart <= nextEnd) {
        nextEndKey = nextEnd === nextStart ? nextStartKey : keyOf(items[nextEnd]!, nextEnd)
      }
      continue
    }

    const prevLast = previous[prevEnd]!
    if (!prevLast.dup && sameKey(prevLast.key, nextStartKey)) {
      patch(prevLast, items[nextStart]!, nextStart)
      next[nextStart] = prevLast
      moveNode(parent, movable, prevLast.node, prevFirst.node)
      prevEnd -= 1
      nextStart += 1
      if (nextStart <= nextEnd) {
        nextStartKey = nextStart === nextEnd ? nextEndKey : keyOf(items[nextStart]!, nextStart)
      }
      continue
    }
    break
  }

  if (prevStart > prevEnd) {
    if (nextStart <= nextEnd) {
      const reference = nextEnd + 1 < nextLen ? next[nextEnd + 1]!.node : null
      let seen: Set<unknown> | undefined
      if (warnDuplicate) {
        seen = new Set()
        for (let index = 0; index < nextStart; index += 1) seen.add(next[index]!.key)
        for (let index = nextEnd + 1; index < nextLen; index += 1) seen.add(next[index]!.key)
      }
      postUpgradeMountDepth += 1
      try {
        for (let index = nextStart; index <= nextEnd; index += 1) {
          const item = items[index]!
          const key =
            index === nextStart ? nextStartKey : index === nextEnd ? nextEndKey : keyOf(item, index)
          const record = create(item, index, key)
          if (seen) {
            if (seen.has(key)) {
              record.dup = true
              warnDuplicate!(key)
            } else {
              seen.add(key)
            }
          }
          next[index] = record
          container.insertBefore(record.node, reference)
        }
      } finally {
        postUpgradeMountDepth -= 1
      }
    }
    return next
  }

  if (nextStart > nextEnd) {
    for (let index = prevStart; index <= prevEnd; index += 1) {
      const stale = previous[index]!
      container.removeChild(stale.node)
      dispose?.(stale)
    }
    return next
  }

  // Unmatched middle slice: build one temporary Map<Key, number> and run LIS in one pass.
  const count = nextEnd - nextStart + 1
  const nextIndexByKey = new Map<unknown, number>()
  if (warnDuplicate) {
    for (let index = 0; index < nextStart; index += 1) nextIndexByKey.set(next[index]!.key, -1)
    for (let index = nextEnd + 1; index < nextLen; index += 1) {
      nextIndexByKey.set(next[index]!.key, -1)
    }
  }
  const nextKeys: unknown[] = []
  nextKeys.length = count
  let isDup: Uint8Array | undefined
  for (let offset = 0; offset < count; offset += 1) {
    const nextIndex = nextStart + offset
    const key =
      offset === 0
        ? nextStartKey
        : offset === count - 1
          ? nextEndKey
          : keyOf(items[nextIndex]!, nextIndex)
    nextKeys[offset] = key
    if (nextIndexByKey.has(key)) {
      ;(isDup ??= new Uint8Array(count))[offset] = 1
      warnDuplicate?.(key)
    } else {
      nextIndexByKey.set(key, offset)
    }
  }

  const sources = new Int32Array(count).fill(-1)
  let deferRemove = prevStart === 0 && prevEnd === prevLen - 1
  let moved = false
  let lastPosition = -1

  for (let index = prevStart; index <= prevEnd; index += 1) {
    const prev = previous[index]!
    const position = prev.dup ? undefined : nextIndexByKey.get(prev.key)
    if (position === undefined || position < 0 || sources[position] !== -1) {
      if (!deferRemove) {
        container.removeChild(prev.node)
        dispose?.(prev)
      }
      continue
    }
    if (deferRemove) {
      deferRemove = false
      for (let dropped = 0; dropped < index; dropped += 1) {
        const stale = previous[dropped]!
        container.removeChild(stale.node)
        dispose?.(stale)
      }
    }
    sources[position] = index
    patch(prev, items[nextStart + position]!, nextStart + position)
    next[nextStart + position] = prev
    if (position < lastPosition) moved = true
    else lastPosition = position
  }

  if (deferRemove) {
    removeAllRecords(container, previous)
    if (dispose) {
      for (let index = 0; index < prevLen; index += 1) dispose(previous[index]!)
    }
    postUpgradeMountDepth += 1
    try {
      for (let offset = 0; offset < count; offset += 1) {
        const nextIndex = nextStart + offset
        const record = create(items[nextIndex]!, nextIndex, nextKeys[offset])
        if (isDup?.[offset]) record.dup = true
        next[nextIndex] = record
        container.insertBefore(record.node, null)
      }
    } finally {
      postUpgradeMountDepth -= 1
    }
    return next
  }

  let keep: Uint8Array | undefined
  if (moved) {
    keep = new Uint8Array(count)
    markLongestIncreasingRun(sources, keep)
  }

  let reference = nextEnd + 1 < nextLen ? next[nextEnd + 1]!.node : null
  postUpgradeMountDepth += 1
  try {
    for (let offset = count - 1; offset >= 0; offset -= 1) {
      const nextIndex = nextStart + offset
      if (sources[offset] === -1) {
        const record = create(items[nextIndex]!, nextIndex, nextKeys[offset])
        if (isDup?.[offset]) record.dup = true
        next[nextIndex] = record
        container.insertBefore(record.node, reference)
        reference = record.node
      } else {
        const record = next[nextIndex]!
        if (keep && keep[offset] === 0) moveNode(parent, movable, record.node, reference)
        reference = record.node
      }
    }
  } finally {
    postUpgradeMountDepth -= 1
  }
  return next
}

/** Bounded key-indexed row retention pool for `<For keepAlive>` (#227). */
export type KeyedPool<Rec extends KeyedListRecord = KeyedListRecord> = Map<unknown, Rec>

type KeyedPoolState = {
  epoch: number
  run: number
  active?: KeyedListRecord[]
}

const keyedPoolStates = /* @__PURE__ */ new WeakMap<KeyedPool, KeyedPoolState>()

function ensurePoolState(pool: KeyedPool): KeyedPoolState {
  let state = keyedPoolStates.get(pool)
  if (!state) {
    state = { epoch: 0, run: 0 }
    keyedPoolStates.set(pool, state)
  }
  return state
}

function safeRemoveChild(container: Node, node: Node): void {
  if (node.parentNode === undefined || node.parentNode === container) {
    container.removeChild(node)
  }
}

function removeAllRecordsSafe(container: Node, records: readonly KeyedListRecord[]): void {
  if (
    records.length > 0 &&
    container.firstChild === records[0]!.node &&
    container.lastChild === records[records.length - 1]!.node
  ) {
    container.textContent = ""
    return
  }
  for (let index = 0; index < records.length; index += 1) {
    safeRemoveChild(container, records[index]!.node)
  }
}

function syncPreviousInPlace<Rec>(previous: Rec[], next: readonly Rec[]): void {
  previous.length = next.length
  for (let index = 0; index < next.length; index += 1) {
    previous[index] = next[index]!
  }
}

/**
 * Clears a `<For keepAlive>` retention pool, running `dispose` on every
 * retained record so listeners and refs release cleanly on host disconnect.
 * Increments the pool's disconnect epoch and snapshots/empties the map before
 * disposing so re-entrant reconnects during teardown cannot reclaim a
 * partially disposed row or park stale rows after teardown.
 */
export function clearKeyedPool<Rec extends KeyedListRecord>(
  pool: KeyedPool<Rec>,
  dispose?: (record: Rec) => void,
): void {
  const state = ensurePoolState(pool as KeyedPool)
  state.epoch += 1
  if (pool.size === 0) return
  const records = dispose ? Array.from(pool.values()) : undefined
  pool.clear()
  if (records) {
    for (const record of records) dispose!(record)
  }
}

/**
 * Standalone bounded opt-in `<For keepAlive>` reconciler (#227).
 *
 * Kept completely separate from {@link reconcileKeyedList} so lists without
 * `keepAlive` tree-shake this code away with zero bundle or runtime overhead.
 * Preserves first-occurrence identity for duplicate keys across all paths,
 * marks all departing rows `parked = true` and commits the active list before
 * running any `onPark` callback, guards retention against disconnect/reconnect
 * epoch changes, and trims excess oldest entries after entering rows are
 * reclaimed from `pool`.
 */
export function reconcileKeyedListPooled<Item, Rec extends KeyedListRecord>(
  container: Node,
  previous: Rec[],
  items: readonly Item[],
  keyOf: (item: Item, index: number) => unknown,
  create: (item: Item, index: number, key: unknown) => Rec,
  patch: (record: Rec, item: Item, index: number) => void,
  pool: KeyedPool<Rec>,
  poolLimit: number,
  restore?: (record: Rec, item: Item, index: number) => void,
  dispose?: (record: Rec) => void,
  onPark?: (record: Rec) => void,
  warnDuplicate?: (key: unknown) => void,
): Rec[] {
  const state = ensurePoolState(pool as KeyedPool)
  const myRun = ++state.run
  const startEpoch = state.epoch
  const restoreRecord = restore ?? patch
  const prevLen = previous.length
  const nextLen = items.length

  const finishDeparting = (departing: readonly Rec[]): void => {
    for (let index = 0; index < departing.length; index += 1) {
      const stale = departing[index]!
      if (
        stale.dup ||
        !container.isConnected ||
        state.epoch !== startEpoch ||
        state.run !== myRun
      ) {
        dispose?.(stale)
        continue
      }
      onPark?.(stale)
      if (!container.isConnected || state.epoch !== startEpoch || state.run !== myRun) {
        dispose?.(stale)
        continue
      }
      const replaced = pool.get(stale.key)
      if (replaced !== undefined) {
        pool.delete(stale.key)
        if (replaced !== stale) dispose?.(replaced)
      }
      pool.set(stale.key, stale)
    }
  }

  const finalize = (next: Rec[], departing?: readonly Rec[]): Rec[] => {
    state.active = next
    if (departing && departing.length > 0) {
      for (let index = 0; index < departing.length; index += 1) {
        departing[index]!.parked = true
      }
      syncPreviousInPlace(previous, next)
      finishDeparting(departing)
    }
    if (!container.isConnected) {
      clearKeyedPool(pool, dispose)
    } else if (state.run === myRun && pool.size > poolLimit) {
      let excess = pool.size - poolLimit
      const evicted: Rec[] = []
      for (const [key, record] of pool) {
        pool.delete(key)
        evicted.push(record)
        if (--excess === 0) break
      }
      if (dispose) {
        for (const record of evicted) dispose(record)
      }
    }
    return state.run === myRun ? next : (state.active as Rec[])
  }

  const acquire = (item: Item, index: number, key: unknown, dup: boolean): Rec => {
    if (!dup) {
      const cached = pool.get(key)
      if (cached !== undefined) {
        pool.delete(key)
        cached.parked = false
        restoreRecord(cached, item, index)
        return cached
      }
    }
    const record = create(item, index, key)
    if (dup) record.dup = true
    return record
  }

  if (nextLen === 0) {
    if (prevLen === 0) {
      if (!container.isConnected) clearKeyedPool(pool, dispose)
      return previous
    }
    const departing = previous.slice()
    for (let index = 0; index < departing.length; index += 1) {
      departing[index]!.parked = true
    }
    removeAllRecordsSafe(container, departing)
    return finalize([], departing)
  }

  // Pre-scan keys once so the first occurrence of every key always owns the
  // primary record across prefix, suffix, swap, and middle-slice paths.
  const nextKeys: unknown[] = []
  nextKeys.length = nextLen
  const seenKeys = new Set<unknown>()
  let isDup: Uint8Array | undefined
  for (let index = 0; index < nextLen; index += 1) {
    const key = keyOf(items[index]!, index)
    nextKeys[index] = key
    if (seenKeys.has(key)) {
      ;(isDup ??= new Uint8Array(nextLen))[index] = 1
      warnDuplicate?.(key)
    } else {
      seenKeys.add(key)
    }
  }

  const next: Rec[] = []
  next.length = nextLen
  if (prevLen === 0) {
    postUpgradeMountDepth += 1
    try {
      for (let index = 0; index < nextLen; index += 1) {
        const record = acquire(items[index]!, index, nextKeys[index], Boolean(isDup?.[index]))
        next[index] = record
        container.insertBefore(record.node, null)
      }
    } finally {
      postUpgradeMountDepth -= 1
    }
    return finalize(next)
  }

  const parent = container as MoveParent
  const movable = typeof parent.moveBefore === "function" && container.isConnected
  let prevStart = 0
  let prevEnd = prevLen - 1
  let nextStart = 0
  let nextEnd = nextLen - 1

  for (;;) {
    while (prevStart <= prevEnd && nextStart <= nextEnd) {
      const prev = previous[prevStart]!
      if (prev.dup || isDup?.[nextStart] || !sameKey(prev.key, nextKeys[nextStart])) break
      patch(prev, items[nextStart]!, nextStart)
      next[nextStart] = prev
      prevStart += 1
      nextStart += 1
    }
    while (prevStart <= prevEnd && nextStart <= nextEnd) {
      const prev = previous[prevEnd]!
      if (prev.dup || isDup?.[nextEnd] || !sameKey(prev.key, nextKeys[nextEnd])) break
      patch(prev, items[nextEnd]!, nextEnd)
      next[nextEnd] = prev
      prevEnd -= 1
      nextEnd -= 1
    }
    if (prevStart > prevEnd || nextStart > nextEnd) break

    const prevFirst = previous[prevStart]!
    if (!prevFirst.dup && !isDup?.[nextEnd] && sameKey(prevFirst.key, nextKeys[nextEnd])) {
      patch(prevFirst, items[nextEnd]!, nextEnd)
      next[nextEnd] = prevFirst
      moveNode(
        parent,
        movable,
        prevFirst.node,
        nextEnd + 1 < nextLen ? next[nextEnd + 1]!.node : null,
      )
      prevStart += 1
      nextEnd -= 1
      continue
    }

    const prevLast = previous[prevEnd]!
    if (!prevLast.dup && !isDup?.[nextStart] && sameKey(prevLast.key, nextKeys[nextStart])) {
      patch(prevLast, items[nextStart]!, nextStart)
      next[nextStart] = prevLast
      moveNode(parent, movable, prevLast.node, prevFirst.node)
      prevEnd -= 1
      nextStart += 1
      continue
    }
    break
  }

  if (prevStart > prevEnd) {
    if (nextStart <= nextEnd) {
      const reference = nextEnd + 1 < nextLen ? next[nextEnd + 1]!.node : null
      postUpgradeMountDepth += 1
      try {
        for (let index = nextStart; index <= nextEnd; index += 1) {
          const record = acquire(items[index]!, index, nextKeys[index], Boolean(isDup?.[index]))
          next[index] = record
          container.insertBefore(record.node, reference)
        }
      } finally {
        postUpgradeMountDepth -= 1
      }
    }
    return finalize(next)
  }

  if (nextStart > nextEnd) {
    const departing: Rec[] = []
    for (let index = prevStart; index <= prevEnd; index += 1) {
      const stale = previous[index]!
      stale.parked = true
      departing.push(stale)
    }
    for (let index = 0; index < departing.length; index += 1) {
      safeRemoveChild(container, departing[index]!.node)
    }
    return finalize(next, departing)
  }

  // Unmatched middle slice: map only primary (non-duplicate) keys.
  const count = nextEnd - nextStart + 1
  const nextIndexByKey = new Map<unknown, number>()
  for (let offset = 0; offset < count; offset += 1) {
    const nextIndex = nextStart + offset
    if (!isDup?.[nextIndex]) {
      nextIndexByKey.set(nextKeys[nextIndex], offset)
    }
  }

  const sources = new Int32Array(count).fill(-1)
  const departing: Rec[] = []
  let deferRemove = prevStart === 0 && prevEnd === prevLen - 1
  let moved = false
  let lastPosition = -1

  for (let index = prevStart; index <= prevEnd; index += 1) {
    const prev = previous[index]!
    const position = prev.dup ? undefined : nextIndexByKey.get(prev.key)
    if (position === undefined || sources[position] !== -1) {
      if (!deferRemove) {
        prev.parked = true
        departing.push(prev)
      }
      continue
    }
    if (deferRemove) {
      deferRemove = false
      for (let dropped = 0; dropped < index; dropped += 1) {
        const stale = previous[dropped]!
        stale.parked = true
        departing.push(stale)
      }
    }
    sources[position] = index
    patch(prev, items[nextStart + position]!, nextStart + position)
    next[nextStart + position] = prev
    if (position < lastPosition) moved = true
    else lastPosition = position
  }

  if (deferRemove) {
    const allDeparting = previous.slice()
    for (let index = 0; index < allDeparting.length; index += 1) {
      allDeparting[index]!.parked = true
    }
    removeAllRecordsSafe(container, allDeparting)
    postUpgradeMountDepth += 1
    try {
      for (let offset = 0; offset < count; offset += 1) {
        const nextIndex = nextStart + offset
        const record = acquire(
          items[nextIndex]!,
          nextIndex,
          nextKeys[nextIndex],
          Boolean(isDup?.[nextIndex]),
        )
        next[nextIndex] = record
        container.insertBefore(record.node, null)
      }
    } finally {
      postUpgradeMountDepth -= 1
    }
    return finalize(next, allDeparting)
  }

  for (let index = 0; index < departing.length; index += 1) {
    safeRemoveChild(container, departing[index]!.node)
  }

  let keep: Uint8Array | undefined
  if (moved) {
    keep = new Uint8Array(count)
    markLongestIncreasingRun(sources, keep)
  }

  let reference = nextEnd + 1 < nextLen ? next[nextEnd + 1]!.node : null
  postUpgradeMountDepth += 1
  try {
    for (let offset = count - 1; offset >= 0; offset -= 1) {
      const nextIndex = nextStart + offset
      if (sources[offset] === -1) {
        const record = acquire(
          items[nextIndex]!,
          nextIndex,
          nextKeys[nextIndex],
          Boolean(isDup?.[nextIndex]),
        )
        next[nextIndex] = record
        container.insertBefore(record.node, reference)
        reference = record.node
      } else {
        const record = next[nextIndex]!
        if (keep && keep[offset] === 0) moveNode(parent, movable, record.node, reference)
        reference = record.node
      }
    }
  } finally {
    postUpgradeMountDepth -= 1
  }
  return finalize(next, departing)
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
  postUpgradeMountDepth += 1
  try {
    for (let index = start; index <= end; index += 1) {
      container.insertBefore(nodes[index]!, reference)
    }
  } finally {
    postUpgradeMountDepth -= 1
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
  let cursor = member(container, "firstChild")
  for (const node of nodes) {
    if (cursor === node) {
      cursor = member(cursor, "nextSibling")
    } else {
      container.insertBefore(node, cursor)
    }
  }
  while (cursor) {
    const next = member(cursor, "nextSibling")
    container.removeChild(cursor)
    cursor = next
  }
}

/**
 * Registers one list-level keyed-selector binding shared by every row of a
 * list (#533): zero per-row closures and zero duplicate `N`-entry `Map`s.
 */
export function registerKeyedList<Rec>(
  kernel: Kernel,
  selector: string,
  rows: () => Iterable<Rec>,
  update: (record: Rec) => void,
  keyOf?: (record: Rec) => unknown,
  active?: () => boolean,
): void {
  const cold = ensureCold(kernel)
  const registry = (cold.keyedLists ??= new Map())
  cold.runKeyed = runKeyedBindings
  let list = registry.get(selector)
  if (!list) {
    list = []
    registry.set(selector, list)
  }
  list.push({ rows, update, keyOf, active } as KeyedListBinding)
}

/**
 * Registers one keyed-selector binding of a generated list row: `update` runs
 * when the selector's source moves to or away from `key`. A row registers once
 * and re-registers only when its key expression changes.
 */
export function registerKeyedBinding(
  kernel: Kernel,
  selector: string,
  key: unknown,
  update: KeyedUpdate,
): void {
  const cold = ensureCold(kernel)
  const registry = (cold.keyedBindings ??= new Map())
  cold.runKeyed = runKeyedBindings
  let bindings = registry.get(selector)
  if (!bindings) {
    bindings = new Map()
    registry.set(selector, bindings)
  }
  const entry = bindings.get(key)
  if (entry === undefined) bindings.set(key, update)
  else if (typeof entry === "function") bindings.set(key, [entry, update])
  else entry.push(update)
}

/** Removes a binding added by `registerKeyedBinding()`, for a disposed row or a changed key. */
export function unregisterKeyedBinding(
  kernel: Kernel,
  selector: string,
  key: unknown,
  update: KeyedUpdate,
): void {
  const registry = kernel.cold?.keyedBindings
  if (!registry) return
  const bindings = registry.get(selector)
  if (!bindings) return
  const entry = bindings.get(key)
  if (entry === update) {
    bindings.delete(key)
  } else if (Array.isArray(entry)) {
    const index = entry.indexOf(update)
    if (index >= 0) entry.splice(index, 1)
    if (entry.length === 1) bindings.set(key, entry[0]!)
  }
  if (bindings.size === 0) registry.delete(selector)
}

/** Registers a Custom Element with Naos's package/version conflict guard. */
export function defineComponent(
  tagName: string,
  elementConstructor: CustomElementConstructor,
  /** Output of earlier compilers repeats the tag name in it. */
  owner: Omit<ComponentMetadata, "tagName"> & Partial<ComponentMetadata>,
): void {
  const metadata: ComponentMetadata = { ...owner, tagName }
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
  const next = value == null || value === false ? null : value === true ? "" : String(value)
  if (element.getAttribute(name) === next) return
  if (next === null) element.removeAttribute(name)
  else element.setAttribute(name, next)
}

function adoptStyles(kernel: Kernel): void {
  const styles = kernel.spec.styles
  if (!styles) return
  const sheets = styles()
  if (kernel.root instanceof ShadowRoot) {
    kernel.root.adoptedStyleSheets = sheets
    // Remove prerendered DSD `<style data-naos-style>` tags right after the
    // constructable sheet is attached so zero-FOUC styling does not double CSS
    // cascade work after hydration (#536).
    if (kernel.flags & F_DECLARATIVE_ROOT) {
      for (let node = kernel.root.firstChild, next: ChildNode | null; node; node = next) {
        next = member(node, "nextSibling")
        if (
          (node as Element).localName === "style" &&
          (node as Element).getAttribute("data-naos-style") !== null
        ) {
          node.remove()
        }
      }
    }
    return
  }

  const root = kernel.element.getRootNode()
  if ("adoptedStyleSheets" in root) {
    const styleRoot = root as Document | ShadowRoot
    const sheet = sheets[0]!
    if (!styleRoot.adoptedStyleSheets.includes(sheet)) {
      // A light-DOM sheet belongs to the document/shadow root, not one element;
      // retain it so reconnecting or unmounting one instance cannot affect peers.
      styleRoot.adoptedStyleSheets = [...styleRoot.adoptedStyleSheets, sheet]
    }
  }
}

/** Aborts the previous pass's update signal; the next one is created on request. */
function beginHostUpdateScope(cold: KernelCold): void {
  const controller = cold.updateAbort
  cold.updateAbort = null
  controller?.abort(abortReason())
}

function finishHostUpdateScope(kernel: Kernel, cold: KernelCold): void {
  const resolvers = cold.pendingUpdateResolvers
  if (resolvers) {
    cold.pendingUpdateResolvers = null
    const signal = (cold.updateAbort ??= new AbortController()).signal
    for (const resolve of resolvers) resolve(signal)
  }

  const tasks = cold.queuedHostTasks
  if (tasks) {
    cold.queuedHostTasks = null
    for (const task of tasks) {
      try {
        task()
      } catch (error) {
        reportError(kernel, error)
      }
    }
  }
}

function abortHostUpdateScope(cold: KernelCold): void {
  const resolvers = cold.pendingUpdateResolvers
  cold.pendingUpdateResolvers = null
  cold.queuedHostTasks = null
  const controller = resolvers ? (cold.updateAbort ??= new AbortController()) : cold.updateAbort
  cold.updateAbort = null
  if (!controller) return
  controller.abort(abortReason())
  if (resolvers) {
    for (const resolve of resolvers) resolve(controller.signal)
  }
}

function abortEventHandlers(cold: KernelCold): void {
  const controllers = cold.eventAbortControllers
  cold.eventAbortControllers = null
  if (!controllers) return
  const reason = abortReason()
  for (const controller of Array.from(controllers)) controller.abort(reason)
}

function cleanupEffects(kernel: Kernel, cold: KernelCold, connection: number): void {
  const cleanups = cold.effectCleanups
  if (!cleanups) return
  // Stops if a cleanup reconnected the host; its new effects own the slots.
  for (let index = 0; index < cleanups.length && kernel.connection === connection; index += 1) {
    cleanupEffect(kernel, cold, index)
  }
}

function cleanupEffect(kernel: Kernel, cold: KernelCold, index: number): void {
  const cleanups = cold.effectCleanups
  if (!cleanups) return
  const cleanup = cleanups[index]
  cleanups[index] = undefined
  if (typeof cleanup === "function") runCallback(kernel, () => cleanup())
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

/**
 * Returns the instance id: the host's own `id` attribute, otherwise its tag name
 * and a number. It is derived on the first read while the host is connected and
 * then kept. Until then only the `id` attribute is known.
 */
export function hostId(kernel: Kernel): string {
  // An odd connection count means connected.
  if (!kernel.cold?.hostId && kernel.connection % 2 === 1) ensureHostId(kernel)
  return kernel.cold?.hostId || kernel.element.id
}

/**
 * The last number in a derived host id, by tag name. It only counts up and
 * doesn't depend on the root, so hosts can leave, move and come back without
 * meeting another one with their id.
 */
const lastHostNumbers = new Map<string, number>()

export function ensureHostId(kernel: Kernel): void {
  if (kernel.cold?.hostId) return
  const element = kernel.element
  const tag = element.localName
  let id = element.id
  let number = lastHostNumbers.get(tag) ?? 0
  if (id) {
    // An attribute that looks like a derived id: count on from there. The limit
    // leaves room to count, and no counter gets that far on its own.
    const own = id.startsWith(`${tag}-`) ? Number(id.slice(tag.length + 1)) : 0
    if (Number.isInteger(own) && own < 2 ** 52) number = Math.max(number, own)
  } else {
    const root = element.getRootNode()
    do id = `${tag}-${(number += 1)}`
    while (hasElementWithId(root, id))
  }
  lastHostNumbers.set(tag, number)
  ensureCold(kernel).hostId = id
}

function hasElementWithId(root: Node, id: string): boolean {
  const find = member(root as Document, "getElementById") as Document["getElementById"] | undefined
  return Boolean(find?.call(root, id))
}

function markKeyedSelectorsDirty(
  kernel: Kernel,
  source: string,
  previousValue: unknown,
  nextValue: unknown,
): void {
  if (Object.is(previousValue, nextValue)) return
  const selectors = kernel.spec.keyedSelectors?.[source]
  const cold = kernel.cold
  if (!selectors || !cold || (!cold.keyedBindings?.size && !cold.keyedLists?.size)) return
  const pending = (cold.keyedPending ??= [])
  for (const selector of selectors) {
    pending.push(selector, previousValue, selector, nextValue)
  }
}

function runKeyedBindings(kernel: Kernel): void {
  // Selector changes queued before or during this flush. A full update has
  // re-rendered every row already, but a change queued while rendering has not.
  const cold = kernel.cold
  const pending = cold?.keyedPending
  if (!pending || pending.length === 0) return
  cold.keyedPending = null

  const registry = cold.keyedBindings
  if (registry && registry.size > 0) {
    for (let index = 0; index < pending.length; index += 2) {
      const entry = registry.get(pending[index] as string)?.get(pending[index + 1])
      if (entry === undefined) continue
      if (typeof entry === "function") entry()
      else for (const update of entry.slice()) update()
    }
  }

  const lists = cold.keyedLists
  if (!lists || lists.size === 0) return

  const keysBySelector = new Map<string, Set<unknown>>()
  for (let index = 0; index < pending.length; index += 2) {
    const selector = pending[index] as string
    let keys = keysBySelector.get(selector)
    if (!keys) keysBySelector.set(selector, (keys = new Set()))
    keys.add(pending[index + 1])
  }
  for (const [selector, keys] of keysBySelector) {
    for (const entry of lists.get(selector) ?? []) {
      if (!entry.active || entry.active()) updateKeyedRows(entry, keys)
    }
  }
}

/** Rows from which a keyed list is worth indexing instead of scanning. */
const KEYED_INDEX_MIN_ROWS = 64

/** Updates the rows of one list whose selector key is in `keys`. */
function updateKeyedRows(entry: KeyedListBinding, keys: ReadonlySet<unknown>): void {
  const { keyOf = (record) => (record as KeyedListRecord).key, update } = entry
  const rows = entry.rows()
  let byKey: Map<unknown, unknown> | null | undefined
  // `reconcileKeyedList()` returns a new array for every render, so an index
  // of its keyed records stays valid as long as the array is the same, and is
  // collected with it. `<Index>` rows have no `key` and are patched in place,
  // and virtual lists pass an iterator over few rows; both are scanned.
  if (Array.isArray(rows) && rows.length >= KEYED_INDEX_MIN_ROWS && "key" in rows[0]) {
    const cache = (entry.index ??= new WeakMap())
    byKey = cache.get(rows)
    // Rows replaced with every selector change never pay for an index.
    if (byKey === undefined) cache.set(rows, null)
    else if (byKey === null) cache.set(rows, (byKey = indexRows(rows, keyOf)))
  }
  if (byKey) {
    for (const key of keys) {
      const match = byKey.get(key)
      if (Array.isArray(match)) for (const record of match) update(record)
      else if (match !== undefined) update(match)
    }
    return
  }
  for (const record of rows) if (keys.has(keyOf(record))) update(record)
}

/** Rows by key. Rows that share a key are kept in an array, in list order. */
function indexRows(
  rows: readonly unknown[],
  keyOf: (record: unknown) => unknown,
): Map<unknown, unknown> {
  const byKey = new Map<unknown, unknown>()
  for (const record of rows) {
    const key = keyOf(record)
    const match = byKey.get(key)
    if (match === undefined) byKey.set(key, record)
    else if (Array.isArray(match)) match.push(record)
    else byKey.set(key, [match, record])
  }
  return byKey
}
