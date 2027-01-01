/** @jsxImportSource @naos-ui/core */
import {
  Show,
  Switch,
  Match,
  For,
  Index,
  computed,
  effect,
  event,
  host,
  on,
  state,
  type ComponentOptions,
  type ElementRef,
  type VirtualListHandle,
  type VirtualOptions,
} from "@naos-ui/core"

type NaosCore = typeof import("@naos-ui/core")

// @ts-expect-error component() is not part of the v0.1 public API
type _RemovedComponentApi = NaosCore["component"]

// @ts-expect-error prop.*() is not part of the v0.1 public API
type _RemovedPropApi = NaosCore["prop"]

// @ts-expect-error signal() is not part of the v0.1 public API
type _RemovedSignalApi = NaosCore["signal"]

// @ts-expect-error useHost() is not part of the v0.1 public API
type _RemovedUseHostApi = NaosCore["useHost"]

const componentOptions = {
  styles: [":host { display: block; }"],
} satisfies ComponentOptions

const componentOptionsWithShadow = {
  // @ts-expect-error shadow is not part of the public v0.1 ComponentOptions API
  shadow: false,
} satisfies ComponentOptions

const componentOptionsWithDefine = {
  delegatesFocus: true,
  define: false,
} satisfies ComponentOptions

void componentOptions
void componentOptionsWithShadow
void componentOptionsWithDefine

type FunctionCounterProps = {
  enabled?: boolean
  label?: string
  onChange?: (event: CustomEvent<number>) => void
}

function FunctionCounter({ enabled = true, label = "Count", onChange }: FunctionCounterProps = {}) {
  let buttonRef: HTMLButtonElement | null = null
  const callbackRef: ElementRef = (element) => element.setAttribute("data-ref", "typed")
  void callbackRef
  const count = state(0)
  const doubled = computed(() => count() * 2)
  const items = computed(() => [label, String(doubled())] as const)
  const editableItems = computed(() => ["Alpha", "Beta"] as const)
  const change = event<number>("change")
  const ready = event<void>("ready", { bubbles: false })

  count.set(1)
  count.update((value) => value + 1)
  const doubledValue: number = doubled()
  ready.emit()

  // @ts-expect-error numeric events require numeric detail
  change.emit("wrong")

  // @ts-expect-error computed values are read-only
  doubled.set(1)

  effect(() => {
    const lifecycle = host()
    lifecycle.element.dataset.ready = "true"
    lifecycle.signal.addEventListener("abort", () => undefined)
    count()
    return () => {
      onChange?.(new CustomEvent("change", { detail: doubledValue }))
    }
  })

  // @ts-expect-error effects may only return cleanup functions
  effect(() => "wrong")

  const hostHandle = host()
  const updateSignal: Promise<AbortSignal> = hostHandle.update()
  hostHandle.queueTask(() => undefined)
  const hostId: string = hostHandle.id
  const hostProps: Readonly<Record<string, unknown>> = hostHandle.props
  void updateSignal
  void hostId
  void hostProps

  const typedHostHandle = host<FunctionCounterProps>()
  const typedLabel: string | undefined = typedHostHandle.props.label
  void typedLabel

  on(
    (event: MouseEvent, signal) => {
      event.preventDefault()
      signal.throwIfAborted()
    },
    { once: true },
  )

  // @ts-expect-error the JSX attribute owns the event name
  on("click", () => undefined)

  return (
    <button
      ref={buttonRef}
      disabled={!enabled}
      onClick={on((event, signal) => {
        const pointerEvent: PointerEvent = event
        const mouseButton: number = event.button
        event.preventDefault()
        signal.throwIfAborted()
        void buttonRef
        count.update((value) => value + 1)
        change.emit(count())
        onChange?.(new CustomEvent("change", { detail: count() }))
        void mouseButton
        void pointerEvent
      })}
    >
      {label}: {count()}
      <Show when={count() > 0} fallback={<span>Empty</span>}>
        <span ref={(element) => element.setAttribute("data-ref", "callback")}>{doubled()}</span>
      </Show>
      <Switch>
        <Match when={count() < 0}>
          <span>Negative</span>
        </Match>
        <Match when={count() === 0}>
          <span>Zero</span>
        </Match>
        <Match>
          <span>Positive</span>
        </Match>
      </Switch>
      {items().map((item, index) => (
        <span key={item} data-index={index} part="item">
          {item}
        </span>
      ))}
      <For each={items()} motion="flip">
        {(item, index) => (
          <span
            key={item}
            data-index={index}
            part="for-item"
            ref={(element) => {
              element.dataset.bound = item
              return () => {
                delete element.dataset.bound
              }
            }}
          >
            {item}
          </span>
        )}
      </For>
      <Index each={editableItems()}>
        {(item, index) => <input data-index={index} value={item()} />}
      </Index>
    </button>
  )
}

;<FunctionCounter
  enabled
  label="Clicks"
  onChange={(event) => {
    const detail: number = event.detail
    return detail
  }}
/>

// @ts-expect-error label rejects numeric values
;<FunctionCounter label={1} />

// @ts-expect-error For motion currently supports only FLIP
;<For each={[1]} motion="fade">
  {(item) => <span key={item}>{item}</span>}
</For>

function VirtualLists() {
  // `let list: VirtualListHandle | null = null` would be `null` in the handlers.
  let list = null as VirtualListHandle | null
  let field = null as HTMLInputElement | null
  const show = (index: number) => {
    list?.scrollToIndex(index)
    list?.scrollToIndex(index, { align: "nearest", behavior: "smooth" })
    // @ts-expect-error "auto" is a behavior, not an alignment
    list?.scrollToIndex(index, { align: "auto" })
    // @ts-expect-error a handle can only jump
    list?.measure()
  }
  void show
  return (
    <ul>
      <For each={[1]} virtual={{ size: 32, ref: list }}>
        {(item) => <li key={item}>{item}</li>}
      </For>
      <For
        each={[1]}
        virtual={{ size: 32, ref: (handle) => handle.scrollToIndex(1, { align: "center" }) }}
      >
        {(item) => <li key={item}>{item}</li>}
      </For>
      {/* @ts-expect-error a virtual list has a handle, not an element */}
      <For each={[1]} virtual={{ size: 32, ref: field }}>
        {(item) => <li key={item}>{item}</li>}
      </For>
    </ul>
  )
}
void VirtualLists

// @ts-expect-error the ref is an option of `virtual`, not an attribute of <For>
;<For each={[1]} ref={() => undefined} virtual={{ size: 32 }}>
  {(item) => <li key={item}>{item}</li>}
</For>

const virtualOptions: VirtualOptions = {
  size: 32,
  // @ts-expect-error a ref receives the handle, a string can't
  ref: "list",
}
void virtualOptions

const photoStripOptions: VirtualOptions = { size: 160, axis: "horizontal", scroller: "self" }
void photoStripOptions

// @ts-expect-error an axis is "vertical" or "horizontal"
const inlineAxisOptions: VirtualOptions = { size: 160, axis: "inline" }
void inlineAxisOptions

const tableOptions: VirtualOptions = { size: 32, headerRows: 1, scroller: "window" }
void tableOptions

const pageStrip = (
  <For
    each={[1]}
    virtual={{
      size: 160,
      axis: "horizontal",
      // @ts-expect-error the page doesn't scroll sideways
      scroller: "window",
    }}
  >
    {(item) => <li key={item}>{item}</li>}
  </For>
)
void pageStrip

const stripWithHeader = (
  <For
    each={[1]}
    virtual={{
      size: 160,
      axis: "horizontal",
      // @ts-expect-error only tables and grids have header rows, and they are vertical
      headerRows: 1,
    }}
  >
    {(item) => <li key={item}>{item}</li>}
  </For>
)
void stripWithHeader
