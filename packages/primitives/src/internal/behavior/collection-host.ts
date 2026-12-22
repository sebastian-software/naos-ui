import { touchesItems } from "./item-mutations.js"
import { selectionArrowStep } from "../ui-sdk/selection-key.js"

export type DelegatedCollectionHost<State> = {
  destroy(): void
  refresh(): void
  update(state: State): void
}

export type DelegatedCollectionHostOptions<Item, State> = {
  host: HTMLElement
  selector?: string
  attributeFilter?: string[]
  discover(): {
    items: Item[]
    lookup: Map<EventTarget, Item>
  }
  project(items: readonly Item[], state: State): void
  onClick?(item: Item, event: MouseEvent, state: State, items: readonly Item[]): void
  onKeyDown?(item: Item, event: KeyboardEvent, state: State, items: readonly Item[]): void
  onFocusIn?(item: Item, event: FocusEvent, state: State, items: readonly Item[]): void
  onFocusOut?(item: Item, event: FocusEvent, state: State, items: readonly Item[]): void
  onDestroy?(): void
}

export function setStringAttribute(element: HTMLElement, name: string, value: string | null) {
  if (value == null) {
    if (!element.hasAttribute(name)) return
    element.removeAttribute(name)
    return
  }
  if (element.getAttribute(name) === value) return
  element.setAttribute(name, value)
}

/**
 * Whether a collection item is disabled. The property wins once it is set; a
 * raw attribute parses like a compiled boolean prop, so `="false"` is enabled.
 */
export function isItemDisabled(element: HTMLElement & { disabled?: boolean }): boolean {
  if (typeof element.disabled === "boolean") return element.disabled
  const attribute = element.getAttribute("disabled")
  return attribute !== null && attribute !== "false"
}

export function findItemInEvent<T>(
  event: Event,
  host: HTMLElement,
  lookup: ReadonlyMap<EventTarget, T>,
): T | undefined {
  for (const node of event.composedPath()) {
    const item = lookup.get(node)
    if (item !== undefined) return item
    if (node === host) break
  }
  return undefined
}

export function findValueTabStop<Item extends { disabled: boolean; value: string }>(
  items: readonly Item[],
  selectedValue: string | null,
  groupDisabled = false,
): Item | null {
  let firstEnabled: Item | null = null
  for (const item of items) {
    if (groupDisabled || item.disabled) continue
    if (firstEnabled === null) firstEnabled = item
    if (item.value === selectedValue) return item
  }
  return firstEnabled
}

export function nextCollectionItemForKey<Item extends { disabled: boolean; element: HTMLElement }>({
  current,
  event,
  groupDisabled = false,
  items,
  orientation,
  crossAxis = false,
}: {
  current: Item
  event: KeyboardEvent
  groupDisabled?: boolean
  items: readonly Item[]
  orientation: "horizontal" | "vertical"
  crossAxis?: boolean
}): Item | null {
  const enabled = items.filter((item) => !(groupDisabled || item.disabled))
  if (enabled.length === 0) return null
  if (event.key === " " || event.key === "Enter") return current
  if (event.key === "Home") return enabled[0] ?? null
  if (event.key === "End") return enabled[enabled.length - 1] ?? null

  const index = enabled.findIndex((item) => item.element === current.element)
  if (index < 0) return null
  const step = selectionArrowStep(event.key, orientation, current.element, { crossAxis })
  return step === 0 ? null : (enabled[(index + step + enabled.length) % enabled.length] ?? null)
}

export function discoverValueItems<
  ElementType extends HTMLElement & { disabled?: boolean; value?: string },
>(
  host: HTMLElement,
  hostTag: string,
  itemSelector: string,
): {
  items: Array<{ disabled: boolean; element: ElementType; value: string }>
  lookup: Map<EventTarget, { disabled: boolean; element: ElementType; value: string }>
} {
  const items: Array<{ disabled: boolean; element: ElementType; value: string }> = []
  const lookup = new Map<EventTarget, { disabled: boolean; element: ElementType; value: string }>()
  for (const element of host.querySelectorAll<ElementType>(itemSelector)) {
    if (element.closest(hostTag) !== host) continue
    const value = element.value ?? element.getAttribute("value") ?? ""
    if (!value) continue
    const item = {
      disabled: isItemDisabled(element),
      element,
      value,
    }
    items.push(item)
    lookup.set(element, item)
  }
  return { items, lookup }
}

export function createDelegatedCollectionHost<Item, State>({
  host,
  selector,
  attributeFilter,
  discover,
  project,
  onClick,
  onKeyDown,
  onFocusIn,
  onFocusOut,
  onDestroy,
}: DelegatedCollectionHostOptions<Item, State>): DelegatedCollectionHost<State> {
  const abort = new AbortController()
  const { signal } = abort
  let state: State | null = null
  let items: Item[] = []
  let lookup = new Map<EventTarget, Item>()
  let destroyed = false

  const runDiscover = () => {
    const next = discover()
    items = next.items
    lookup = next.lookup
  }

  const runProject = () => {
    if (state !== null) project(items, state)
  }

  const refresh = () => {
    if (destroyed) return
    runDiscover()
    runProject()
  }

  runDiscover()

  const handlers: Array<
    readonly [
      string,
      ((item: Item, event: never, state: State, items: readonly Item[]) => void) | undefined,
    ]
  > = [
    ["click", onClick],
    ["keydown", onKeyDown],
    ["focusin", onFocusIn],
    ["focusout", onFocusOut],
  ]
  for (const [type, handler] of handlers) {
    if (!handler) continue
    host.addEventListener(
      type,
      (event) => {
        if (state === null) return
        const item = findItemInEvent(event, host, lookup)
        if (item !== undefined) handler(item, event as never, state, items)
      },
      { signal },
    )
  }

  let observer: MutationObserver | null = null
  if (selector) {
    observer = new MutationObserver((records) => {
      if (touchesItems(records, selector)) refresh()
    })
    observer.observe(host, {
      ...(attributeFilter ? { attributeFilter, attributes: true } : {}),
      childList: true,
      subtree: true,
    })
  }

  return {
    update(nextState) {
      if (destroyed) return
      state = nextState
      runProject()
    },
    refresh,
    destroy() {
      if (destroyed) return
      destroyed = true
      observer?.disconnect()
      observer = null
      abort.abort()
      items = []
      lookup = new Map()
      state = null
      onDestroy?.()
    },
  }
}
