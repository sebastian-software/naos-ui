import type { JSX, JsxChild } from "./jsx-runtime.js"

/**
 * Shape of the `options` constant a `.wc.tsx` module can export next to its
 * component. The compiler reads it statically.
 *
 * @example
 * ```ts
 * import css from "./text-field.css?inline"
 *
 * export const options = { styles: [css] } satisfies ComponentOptions
 * ```
 */
export type ComponentOptions = {
  /** Leave registration to the consumer, e.g. a subclass with a public field API. */
  define?: boolean
  /** Delegate focus into the shadow root, for client-created and declarative roots. */
  delegatesFocus?: boolean
  /**
   * Primitive props whose JS updates reflect back to DOM attributes on the
   * host element. Defaults to `false` (no automatic reflection). Pass a
   * list of prop names to reflect those attributes, or `true` to reflect all
   * primitive props.
   */
  reflect?: boolean | readonly string[]
  /** CSS text, usually `?inline` imports, adopted as one shared constructable style sheet. */
  styles?: readonly string[]
}

/** Read-only reactive value. Call it to read the current value. */
export type Accessor<T> = {
  (): T
}

/** Reactive value that can also be written. */
export type WritableAccessor<T> = Accessor<T> & {
  /** Replace the value. An `Object.is`-equal value schedules no update. */
  set(value: T): void
  /** Derive the next value from the current one. */
  update(updater: (value: T) => T): void
}

/** Accessor returned by {@link state}. */
export type StateAccessor<T> = WritableAccessor<T>

/** Accessor returned by {@link computed}. */
export type ComputedAccessor<T> = Accessor<T>

/** Cleanup returned from an effect. Runs before the next effect pass and on disconnect. */
export type EffectCleanup = () => void

/** Callback passed to {@link effect}. May return an {@link EffectCleanup}. */
export type EffectCallback = () => void | EffectCleanup

/** Props of {@link Show}. */
export type ShowProps = {
  /** Render `children` while `true`, otherwise `fallback`. */
  when: boolean
  /** Content rendered while `when` is `false`. */
  fallback?: JsxChild
  children?: JsxChild
}

/** Props of {@link Switch}. Children must be {@link Match} arms. */
export type SwitchProps = {
  children?: JsxChild
}

/** Props of {@link Match}. Omit `when` on the trailing arm to make it the default. */
export type MatchProps = {
  when?: boolean
  children?: JsxChild
}

/** Rendered window reported by `<For virtual>` through `onRangeChange`. */
export type VirtualRange = {
  /** First rendered index in the active window (inclusive). */
  readonly start: number
  /** Last rendered index in the active window (exclusive). */
  readonly end: number
  /** Total item count of the virtualized list. */
  readonly count: number
}

type SharedVirtualOptions = {
  /**
   * Fixed size per row in pixels: its height, or its width with
   * `axis: "horizontal"` (selects `fixedLayout`).
   */
  size?: number
  /** Estimated size per row in pixels, for rows of different sizes (selects `measuredLayout`). */
  estimate?: number
  /** Trailing overscan count in rows. */
  overscan?: number
  /** Pin scrolling to `"start"` (default) or `"end"` (chat / streaming feeds). */
  anchor?: "start" | "end"
  /**
   * Opt-in scaled scrolling for lists exceeding browser height limits (> 10M px).
   * Horizontal lists always scale, so they need it only to change `maxSize`.
   */
  scaled?: boolean | { maxSize?: number }
  /** Invoked after a flush whenever `(start, end, count)` changes. */
  onRangeChange?: (range: VirtualRange) => void
  /**
   * Receives the list's handle: a setup `let` variable the compiler assigns
   * before `onConnected()` runs, or an inline arrow function. Each virtual
   * list needs its own variable.
   */
  ref?: VirtualListHandle | null | undefined | ((list: VirtualListHandle) => void)
}

type VerticalOptions = {
  /** Defaults to `"vertical"`. `"horizontal"` puts the rows side by side. */
  axis?: "vertical"
  /** Scrollport resolution mode. Defaults to `"parent"`. */
  scroller?: "self" | "parent" | "window"
  /** Explicit header row count for table/grid `aria-rowindex` and `aria-rowcount` offsets. */
  headerRows?: number
}

type HorizontalOptions = {
  /**
   * Rows side by side in a list that scrolls sideways. Your CSS lays them out in
   * one line, for example with `display: flex` on the list and `flex: none` on
   * the rows. Not for tables and grids.
   */
  axis: "horizontal"
  /** Scrollport resolution mode. Defaults to `"parent"`. The page can't be it. */
  scroller?: "self" | "parent"
  /** Only for tables and grids, which are vertical. */
  headerRows?: never
}

/**
 * Windowing options for `<For virtual={…}>`. `virtual` alone uses the defaults.
 *
 * The numbers are read once, so they must be literals, module-level constants
 * or imports, or `+`, `-`, `*` and `/` between them. Props and state don't work.
 */
export type VirtualOptions = SharedVirtualOptions & (VerticalOptions | HorizontalOptions)

/** Handle of a virtual list, received through the `ref` of {@link VirtualOptions}. */
export type VirtualListHandle = {
  /**
   * Scroll until the row at `index` is visible. Like a state write, the jump
   * waits for the next update, so it reaches rows you added right before the
   * call. `host().flushSync()` runs it at once. While the list is empty or
   * hidden, the last jump waits until it has rows and shows, unless the reader
   * scrolls first or the component is disconnected. An index outside the list
   * goes to the first or last row.
   *
   * @param options.align - Where the row ends up in the viewport, without the
   *   CSS `scroll-padding` of the scroll container. `"nearest"`, the default,
   *   scrolls only as far as needed.
   * @param options.behavior - `"smooth"` animates, except for people who prefer
   *   reduced motion. `"auto"`, the default, follows the CSS `scroll-behavior`.
   */
  scrollToIndex(
    index: number,
    options?: { align?: "start" | "center" | "end" | "nearest"; behavior?: ScrollBehavior },
  ): void
}

/** Props of {@link For}. */
export type ForProps<T> = {
  /** Items to render. `null` and `undefined` render nothing. */
  each: readonly T[] | null | undefined
  /** Animate preserved keyed rows to their new position (FLIP). */
  motion?: "flip"
  /** Render only the visible window of rows. */
  virtual?: true | VirtualOptions
  /**
   * Retain detached keyed rows in a bounded pool when they leave `each`, so
   * toggling filters reuses existing DOM nodes instead of rebuilding them.
   * Pass `true` (or bare `keepAlive`) for the default limit of `1000` rows, or
   * a positive integer literal limit. Evicted rows and all pooled rows on host
   * disconnect run their normal cleanup. Cannot be combined with `virtual`.
   */
  keepAlive?: boolean | number
  /** Row template. The returned element needs a stable `key`. */
  children: (item: T, index: number) => JSX.Element
}

/** Props of {@link Index}. */
export type IndexProps<T> = {
  /** Items to render. `null` and `undefined` render nothing. */
  each: readonly T[] | null | undefined
  /** Row template. Rows are keyed by position and read their item through an accessor. */
  children: (item: Accessor<T>, index: number) => JSX.Element
}

/** Lifecycle handle returned by {@link host}. */
export type HostHandle<Props extends object = Record<string, unknown>> = {
  /** Stable instance id: the host `id` attribute, or the tag name and a unique number. */
  readonly id: string
  /** The generated custom element instance. */
  readonly element: HTMLElement
  /** The render root: the shadow root, or the host element without shadow DOM. */
  readonly root: ParentNode
  /** Current generated prop values. */
  readonly props: Readonly<Props>
  /** Aborted when the host disconnects. Each connection gets a fresh signal. */
  readonly signal: AbortSignal
  /**
   * Schedule a generated update pass. Resolves after the pass with a signal
   * that aborts on the next update or on disconnect.
   */
  update(): Promise<AbortSignal>
  /** Run `task` after the next generated update pass. */
  queueTask(task: () => void): void
  /** Run pending generated updates now, so the DOM reflects state written in this handler. */
  flushSync(): void
}

/**
 * Dispatch flags for {@link event}. Flags you leave out keep the defaults:
 * generated events bubble, are composed and are not cancelable. The compiler
 * reads them at build time, so pass an object literal with boolean literals.
 */
export type EventOptions = {
  bubbles?: boolean
  cancelable?: boolean
  composed?: boolean
}

/** Native `addEventListener()` options accepted by {@link on}. */
export type ListenerOptions = AddEventListenerOptions

/** Typed `CustomEvent` dispatcher returned by {@link event}. */
export type EventEmitter<Detail> = {
  /** DOM event name passed to {@link event}. */
  readonly eventName: string
  /** Dispatch the event from the host with `detail`. */
  emit: [Detail] extends [void] ? (detail?: void) => void : (detail: Detail) => void
}

/** Options for {@link formControl}. */
export type FormControlOptions = {
  /** Manage the live property and its reflected default using native dirty-value semantics. */
  model?: "checked" | "value"
  /** Submitted form value. `null` submits nothing. */
  value(): FormDataEntryValue | FormData | null
  /**
   * State the browser saves for {@link FormControlOptions.restore | restore},
   * independently of submitted entries. Defaults to the submitted value.
   */
  state?(): FormDataEntryValue | FormData | null
  /** Apply state the browser saved or autofilled. Without it, nothing is restored. */
  restore?(state: FormDataEntryValue | FormData, mode: "restore" | "autocomplete"): void
  /** Return the validation anchor to also use it for custom messages. */
  validate?:
    ((internals: ElementInternals) => void) | ((internals: ElementInternals) => HTMLElement)
  /** Runs synchronously after field constraints and the stored custom message are applied. */
  afterValidate?(internals: ElementInternals): void
  /**
   * Restore defaults when the owning form resets. Without it, every `state()` of
   * the component is initialized again from the current props.
   */
  reset?(): void
  /**
   * Pass a boolean prop (usually `disabled`) to keep it `true` while an
   * ancestor `<fieldset>` is disabled. The compiler rejects other expressions.
   */
  disabled?: boolean
}

/** Access the compiler-owned form handle on a generated form-associated host. */
export const formControlKey: unique symbol = Symbol.for("naos.formControl")

/** Form handle returned by {@link formControl}. */
export type FormControlHandle = {
  /** Available for a declared model. An explicit assignment stays dirty until form reset. */
  isValueDirty?(): boolean
  /** The host's `ElementInternals`. */
  readonly internals: ElementInternals
  /** Write submission value, restoration state and validity synchronously. */
  sync(): void
  readonly formAssociated: true
}

/** Input accepted by {@link clx}: strings, numbers, nested arrays, or `{ className: active }` maps. */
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
/**
 * Join class names from strings, numbers, nested arrays and `{ name: active }`
 * objects. Falsy inputs are skipped.
 *
 * @example
 * ```tsx
 * <span class={clx("chip", active() && "chip--active", { "chip--idle": !active() })} />
 * ```
 */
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

/**
 * Create writable state local to the component instance. Writes are batched
 * into a microtask update; use `host().flushSync()` to apply them at once.
 *
 * Compile-time API: call it synchronously in the component body. It throws
 * when the module runs without the Naos compiler.
 *
 * @param initialValue - Value before the first write.
 * @returns An accessor with `set()` and `update()`.
 * @example
 * ```tsx
 * const count = state(0)
 * return <button onClick={() => count.update((n) => n + 1)}>{count()}</button>
 * ```
 */
export function state<T>(initialValue: T): StateAccessor<T>
export function state(): never {
  return authoringRuntimeError("state")
}

/**
 * Derive a read-only value from state, props and other computed values. The
 * compiler tracks its dependencies.
 *
 * Compile-time API: call it synchronously in the component body.
 *
 * @param derive - Pure function that computes the value.
 * @example
 * ```ts
 * const doubled = computed(() => count() * 2)
 * ```
 */
export function computed<T>(derive: () => T): ComputedAccessor<T>
export function computed(): never {
  return authoringRuntimeError("computed")
}

/**
 * Run a side effect after the host mounts and whenever its detected state,
 * prop or computed dependencies change. The returned cleanup runs before the
 * next pass and on disconnect; effects run again after a reconnect.
 *
 * Compile-time API: call it synchronously in the component body, not inside
 * callbacks or after `await`.
 *
 * @param callback - Effect body. May return a cleanup function.
 * @example
 * ```ts
 * effect(() => {
 *   const { element } = host()
 *   element.dataset.ready = "true"
 *   return () => delete element.dataset.ready
 * })
 * ```
 */
export function effect(callback: EffectCallback): void
export function effect(): void {
  authoringRuntimeError("effect")
}

/**
 * Render `children` while `when` is true, otherwise `fallback`. Each of the two
 * is built when it first shows and stays mounted, but hidden, from then on.
 * With a `ref` in it, it is built with the component.
 *
 * Compile-time control flow: only valid in component JSX.
 *
 * @example
 * ```tsx
 * <Show when={loaded()} fallback={<p>Loading…</p>}>
 *   <p>Ready</p>
 * </Show>
 * ```
 */
export function Show(props: ShowProps): JSX.Element
export function Show(): never {
  return authoringRuntimeError("Show")
}

/**
 * Render the first {@link Match} arm whose `when` is true. A trailing `Match`
 * without `when` is the default. Like with {@link Show}, an arm is built when it
 * is first chosen and stays mounted.
 *
 * Compile-time control flow: only valid in component JSX.
 *
 * @example
 * ```tsx
 * <Switch>
 *   <Match when={status() === "loading"}>Loading…</Match>
 *   <Match when={status() === "error"}>Failed</Match>
 *   <Match>Ready</Match>
 * </Switch>
 * ```
 */
export function Switch(props: SwitchProps): JSX.Element
export function Switch(): never {
  return authoringRuntimeError("Switch")
}

/**
 * One static branch of a {@link Switch}.
 *
 * Compile-time control flow: only valid as a direct child of `<Switch>`.
 */
export function Match(props: MatchProps): JSX.Element
export function Match(): never {
  return authoringRuntimeError("Match")
}

/**
 * Render a list keyed by each row's `key`. Supports FLIP moves with
 * `motion="flip"`, windowing with `virtual`, and bounded row retention with
 * `keepAlive`.
 *
 * Compile-time control flow: only valid in component JSX.
 *
 * @example
 * ```tsx
 * <For each={items()}>{(item) => <li key={item.id}>{item.label}</li>}</For>
 * ```
 */
export function For<T>(props: ForProps<T>): JSX.Element
export function For(): never {
  return authoringRuntimeError("For")
}

/**
 * Render a list keyed by position. Each row reads its item through an
 * accessor, so a changed item updates the row in place.
 *
 * Compile-time control flow: only valid in component JSX.
 */
export function Index<T>(props: IndexProps<T>): JSX.Element
export function Index(): never {
  return authoringRuntimeError("Index")
}

/**
 * Wrap a JSX event handler to receive an invocation-scoped `AbortSignal` or
 * to pass native listener options such as `capture`, `passive` or `once`.
 * The signal aborts when the same listener runs again or the host
 * disconnects. Plain handlers don't need it.
 *
 * Compile-time API: only valid as a JSX event attribute value.
 *
 * @example
 * ```tsx
 * <button onClick={on(async (event, signal) => {
 *   await save(signal)
 *   if (!signal.aborted) saved.set(true)
 * }, { capture: true })} />
 * ```
 */
export function on<EventType extends Event = Event>(
  handler: (event: EventType, signal: AbortSignal) => void | Promise<void>,
  options?: ListenerOptions,
): (event: EventType & { currentTarget: EventTarget }) => void
export function on(): never {
  return authoringRuntimeError("on")
}

/**
 * Return the lifecycle handle of the current element: the element, its render
 * root, props, the connection `signal`, and the `update()`, `queueTask()` and
 * `flushSync()` scheduling helpers.
 *
 * Compile-time API: call it in the component body or inside effects and handlers.
 *
 * @example
 * ```ts
 * const { element, signal } = host()
 * ```
 */
export function host<Props extends object = Record<string, unknown>>(): HostHandle<Props>
export function host(): never {
  return authoringRuntimeError("host")
}

/**
 * Declare a typed `CustomEvent` the component dispatches from its host. The
 * declaration also feeds the generated element type declarations.
 *
 * Compile-time API: call it synchronously in the component body.
 *
 * @param name - DOM event name, for example `"naos-change"`.
 * @param options - Dispatch flags `bubbles`, `cancelable` and `composed`, as an
 *   object literal with boolean literals. Omitted flags default to bubbling,
 *   composed and not cancelable.
 * @example
 * ```ts
 * const change = event<number>("naos-change")
 * change.emit(count())
 *
 * const local = event("naos-local", { bubbles: false, composed: false })
 * ```
 */
export function event<Detail = void>(name: string, options?: EventOptions): EventEmitter<Detail>
export function event(): never {
  return authoringRuntimeError("event")
}

/**
 * Make the component form-associated: submit its value, validate through
 * `ElementInternals`, and handle form reset and browser state restoration.
 *
 * Compile-time API: call it once, synchronously, in the component body.
 *
 * @example
 * ```ts
 * const form = formControl({
 *   value: () => current() || null,
 *   reset: () => current.set(value),
 * })
 * ```
 */
export function formControl(options: FormControlOptions): FormControlHandle
export function formControl(): never {
  return authoringRuntimeError("formControl")
}

/**
 * Development-only tracing: log the given reactive expressions on mount and
 * whenever one of their sources changes. Skipped when `import.meta.env.DEV`
 * is `false`.
 *
 * @example
 * ```ts
 * inspect(count(), doubled())
 * // [naos] <x-counter> inspect(count(), doubled()) 1 2
 * ```
 */
export function inspect(...values: unknown[]): void
export function inspect(): void {
  authoringRuntimeError("inspect")
}

/**
 * Run `callback` each time the host connects. Use it with
 * {@link onDisconnected} for work tied to the host's connection.
 *
 * Compile-time API: call it synchronously in the component body.
 */
export function onConnected(callback: () => void): void
export function onConnected(): void {
  authoringRuntimeError("onConnected")
}

/**
 * Run `callback` each time the host disconnects, to release what
 * {@link onConnected} set up.
 *
 * Compile-time API: call it synchronously in the component body.
 */
export function onDisconnected(callback: () => void): void
export function onDisconnected(): void {
  authoringRuntimeError("onDisconnected")
}

function authoringRuntimeError(apiName: string): never {
  throw new Error(
    `Naos ${apiName}() can only be used in source files transformed by the Naos compiler.`,
  )
}

export type { ElementRef, JSX, NaosStyleValue } from "./jsx-runtime.js"
