import type { JSX, JsxChild } from "./jsx-runtime.js"

export type ComponentOptions = {
  /** Leave registration to the consumer, e.g. a subclass with a public field API. */
  define?: boolean
  delegatesFocus?: boolean
  styles?: readonly string[]
}

export type Accessor<T> = {
  (): T
}

export type WritableAccessor<T> = Accessor<T> & {
  set(value: T): void
  update(updater: (value: T) => T): void
}

export type StateAccessor<T> = WritableAccessor<T>

export type ComputedAccessor<T> = Accessor<T>

export type EffectCleanup = () => void

export type EffectCallback = () => void | EffectCleanup

export type ShowProps = {
  when: boolean
  fallback?: JsxChild
  children?: JsxChild
}

export type SwitchProps = {
  children?: JsxChild
}

export type MatchProps = {
  when?: boolean
  children?: JsxChild
}

export type VirtualRange = {
  /** First rendered index in the active window (inclusive). */
  readonly start: number
  /** Last rendered index in the active window (exclusive). */
  readonly end: number
  /** Total item count of the virtualized list. */
  readonly count: number
}

export type VirtualOptions = {
  /** Fixed block size per row in pixels (selects `fixedLayout`). */
  size?: number
  /** Estimated block size per row in pixels (selects `measuredLayout`). */
  estimate?: number
  /** Trailing overscan count in rows. */
  overscan?: number
  /** Scrollport resolution mode. Defaults to `"parent"`. */
  scroller?: "self" | "parent" | "window"
  /** Pin scrolling to `"start"` (default) or `"end"` (chat / streaming feeds). */
  anchor?: "start" | "end"
  /** Explicit header row count for table/grid `aria-rowindex` and `aria-rowcount` offsets. */
  headerRows?: number
  /** Opt-in scaled scrolling for lists exceeding browser height limits (> 10M px). */
  scaled?: boolean | { maxSize?: number }
  /** Invoked after a flush whenever `(start, end, count)` changes. */
  onRangeChange?: (range: VirtualRange) => void
}

export type ForProps<T> = {
  each: readonly T[] | null | undefined
  motion?: "flip"
  virtual?: true | VirtualOptions
  children: (item: T, index: number) => JSX.Element
}

export type IndexProps<T> = {
  each: readonly T[] | null | undefined
  children: (item: Accessor<T>, index: number) => JSX.Element
}

export type HostHandle<Props extends object = Record<string, unknown>> = {
  readonly id: string
  readonly element: HTMLElement
  readonly root: ParentNode
  readonly props: Readonly<Props>
  readonly signal: AbortSignal
  update(): Promise<AbortSignal>
  queueTask(task: () => void): void
  flushSync(): void
}

export type EventOptions = {
  bubbles?: boolean
  cancelable?: boolean
  composed?: boolean
}

export type ListenerOptions = AddEventListenerOptions

export type EventEmitter<Detail> = {
  readonly eventName: string
  emit: [Detail] extends [void] ? (detail?: void) => void : (detail: Detail) => void
}

export type FormControlOptions = {
  /** Manage the live property and its reflected default using native dirty-value semantics. */
  model?: "checked" | "value"
  value(): FormDataEntryValue | FormData | null
  /** Browser restoration state, independently of submitted entries. */
  state?(): FormDataEntryValue | FormData | null
  restore?(state: FormDataEntryValue | FormData, mode: "restore" | "autocomplete"): void
  /** Return the validation anchor to also use it for custom messages. */
  validate?:
    ((internals: ElementInternals) => void) | ((internals: ElementInternals) => HTMLElement)
  /** Runs synchronously after field constraints and the stored custom message are applied. */
  afterValidate?(internals: ElementInternals): void
  reset?(): void
  disabled?: boolean
}

/** Access the compiler-owned form handle on a generated form-associated host. */
export const formControlKey: unique symbol = Symbol.for("naos.formControl")

export type FormControlHandle = {
  /** Available for a declared model. An explicit assignment stays dirty until form reset. */
  isValueDirty?(): boolean
  readonly internals: ElementInternals
  /** Write submission value, restoration state and validity synchronously. */
  sync(): void
  readonly formAssociated: true
}

export type NaosClassValue =
  | string
  | number
  | null
  | undefined
  | boolean
  | readonly NaosClassValue[]
  | Readonly<Record<string, unknown>>

// Inside compiled components the compiler swaps clx for a generated
// __naosClx helper (emit_clx_helper in crates/naos-core/src/codegen.rs);
// semantic changes here must be mirrored there.
export function clx(...inputs: NaosClassValue[]): string {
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

export function state<T>(_initialValue: T): StateAccessor<T> {
  return authoringRuntimeError("state")
}

export function computed<T>(_derive: () => T): ComputedAccessor<T> {
  return authoringRuntimeError("computed")
}

export function effect(_callback: EffectCallback): void {
  authoringRuntimeError("effect")
}

export function Show(_props: ShowProps): JSX.Element {
  return authoringRuntimeError("Show")
}

export function Switch(_props: SwitchProps): JSX.Element {
  return authoringRuntimeError("Switch")
}

export function Match(_props: MatchProps): JSX.Element {
  return authoringRuntimeError("Match")
}

export function For<T>(_props: ForProps<T>): JSX.Element {
  return authoringRuntimeError("For")
}

export function Index<T>(_props: IndexProps<T>): JSX.Element {
  return authoringRuntimeError("Index")
}

export function on<EventType extends Event = Event>(
  handler: (event: EventType, signal: AbortSignal) => void | Promise<void>,
  options?: ListenerOptions,
): (event: EventType & { currentTarget: EventTarget }) => void
export function on(): never {
  return authoringRuntimeError("on")
}

export function host<Props extends object = Record<string, unknown>>(): HostHandle<Props> {
  return authoringRuntimeError("host")
}

export function event<Detail = void>(_name: string, _options?: EventOptions): EventEmitter<Detail> {
  return authoringRuntimeError("event")
}

export function formControl(_options: FormControlOptions): FormControlHandle {
  return authoringRuntimeError("formControl")
}

export function inspect(..._values: unknown[]): void {
  authoringRuntimeError("inspect")
}

export function onConnected(_callback: () => void): void {
  authoringRuntimeError("onConnected")
}

export function onDisconnected(_callback: () => void): void {
  authoringRuntimeError("onDisconnected")
}

function authoringRuntimeError(apiName: string): never {
  throw new Error(
    `Naos ${apiName}() can only be used in source files transformed by the Naos compiler.`,
  )
}

export type { ElementRef, JSX, NaosStyleValue } from "./jsx-runtime.js"
