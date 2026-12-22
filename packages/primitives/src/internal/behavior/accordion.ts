import { accordion } from "@ui-sdk/core/accordion"
import { logicalArrowKey } from "../ui-sdk/selection-key.js"
import {
  createDelegatedCollectionHost,
  isItemDisabled,
  setStringAttribute,
  type DelegatedCollectionHost,
} from "./collection-host.js"

export type NaosAccordionController = ReturnType<typeof accordion>

export type NaosAccordionHostState = {
  api: NaosAccordionController["api"]
  disabled: boolean
}

export type NaosAccordionHostController = DelegatedCollectionHost<NaosAccordionHostState>

export function createNaosAccordionController(
  options: Parameters<typeof accordion>[0],
): NaosAccordionController {
  return accordion(options)
}

export function parseNaosAccordionValue(value: string): string[] {
  return value.split(/\s+/).filter(Boolean)
}

type AccordionItem = {
  element: HTMLElement
  trigger: HTMLButtonElement
  content: HTMLElement
  indicator: HTMLElement
  value: string
  disabled: boolean
}

const itemSelector = "naos-accordion-item"

/** Item ids this module generated, so an author's own id is never replaced (#299). */
const generatedItemIds = new WeakMap<HTMLElement, string>()

/** `base`, or `base-2`, `base-3`, … when another element in the tree already has it. */
function uniqueItemId(element: HTMLElement, base: string) {
  const scope = element.getRootNode() as Document | ShadowRoot
  const taken = (id: string) => {
    const owner = scope.getElementById?.(id)
    return owner != null && owner !== element
  }
  let id = base
  for (let suffix = 2; taken(id); suffix++) id = `${base}-${suffix}`
  return id
}

/** Refreshes of connected accordions whose items have no element definition yet. */
const awaitingDefinition = new Set<() => void>()
let watchingDefinition = false

/** Runs `refresh` once `naos-accordion-item` is defined, unless it is removed first. */
function refreshWhenDefined(refresh: () => void) {
  awaitingDefinition.add(refresh)
  if (watchingDefinition) return
  watchingDefinition = true
  // One shared wait, so an accordion that disconnects first can be collected.
  void customElements.whenDefined(itemSelector).then(() => {
    const refreshes = [...awaitingDefinition]
    awaitingDefinition.clear()
    for (const run of refreshes) run()
  })
}

function reflectFocus(item: AccordionItem, focused: boolean) {
  item.element.toggleAttribute("data-focus", focused)
  item.trigger.toggleAttribute("data-focus", focused)
}

function projectAccordionItems(items: readonly AccordionItem[], state: NaosAccordionHostState) {
  const { api, disabled: groupDisabled } = state
  for (const item of items) {
    const { element, trigger, content, indicator, value } = item
    const disabled = groupDisabled || item.disabled
    const expanded = api.isOpen(value)
    const itemState = expanded ? "open" : "closed"
    setStringAttribute(trigger, "aria-expanded", String(expanded))
    trigger.disabled = disabled
    content.hidden = !expanded
    const marker = expanded ? "-" : "+"
    if (indicator.textContent !== marker) indicator.textContent = marker
    setStringAttribute(element, "aria-disabled", disabled ? "true" : null)
    for (const target of [element, trigger, content, indicator]) {
      setStringAttribute(target, "data-state", itemState)
      target.toggleAttribute("data-disabled", disabled)
    }
    reflectFocus(item, trigger.matches(":focus"))
  }
}

export function createNaosAccordionHostController({
  host,
  idPrefix,
}: {
  host: HTMLElement
  /** Unique per accordion instance, so two accordions never share item ids. */
  idPrefix: string
}): NaosAccordionHostController {
  let pendingUpgrade: ReturnType<typeof setTimeout> | undefined
  let retrying = false
  const refresh = () => hostController.refresh()

  const hostController = createDelegatedCollectionHost<AccordionItem, NaosAccordionHostState>({
    host,
    selector: itemSelector,
    attributeFilter: ["disabled", "label", "value"],
    discover() {
      if (pendingUpgrade !== undefined) {
        clearTimeout(pendingUpgrade)
        pendingUpgrade = undefined
      }
      const items: AccordionItem[] = []
      const lookup = new Map<EventTarget, AccordionItem>()
      const elements = host.querySelectorAll<HTMLElement & { value?: string; disabled?: boolean }>(
        itemSelector,
      )
      let waitingForUpgrade = false
      for (const element of elements) {
        if (element.closest("naos-accordion") !== host) continue
        const value = element.value ?? element.getAttribute("value")
        if (!value) continue
        const trigger = element.shadowRoot?.querySelector<HTMLButtonElement>('[part~="trigger"]')
        const content = element.shadowRoot?.querySelector<HTMLElement>('[part~="content"]')
        const indicator = element.shadowRoot?.querySelector<HTMLElement>('[part~="indicator"]')
        if (!trigger || !content || !indicator) {
          waitingForUpgrade = true
          continue
        }
        // The item is author light DOM: keep its id, and only (re)assign one
        // when it has none or still carries the one generated here.
        if (!element.id || generatedItemIds.get(element) === element.id) {
          element.id = uniqueItemId(element, `${idPrefix}-item-${value}`)
          generatedItemIds.set(element, element.id)
        }
        // Trigger and content live in the item's own shadow root.
        trigger.id = "trigger"
        content.id = "content"
        setStringAttribute(trigger, "aria-controls", content.id)
        setStringAttribute(content, "aria-labelledby", trigger.id)
        setStringAttribute(content, "role", "region")
        for (const [part, target] of [
          ["item", element],
          ["item-trigger", trigger],
          ["item-content", content],
          ["item-indicator", indicator],
        ] as const) {
          setStringAttribute(target, "data-scope", "accordion")
          setStringAttribute(target, "data-part", part)
        }
        const item: AccordionItem = {
          element,
          trigger,
          content,
          indicator,
          value,
          disabled: isItemDisabled(element),
        }
        items.push(item)
        lookup.set(trigger, item)
      }
      if (waitingForUpgrade) {
        if (customElements.get(itemSelector) === undefined) {
          refreshWhenDefined(refresh)
        } else if (!retrying) {
          // The accordion connects before its items render. They have by the
          // next task, so one retry is enough.
          pendingUpgrade = setTimeout(() => {
            pendingUpgrade = undefined
            retrying = true
            try {
              refresh()
            } finally {
              retrying = false
            }
          }, 0)
        }
      }
      return { items, lookup }
    },
    project: projectAccordionItems,
    onClick(item, event, state, items) {
      if (state.disabled || item.disabled || event.defaultPrevented) return
      state.api.toggle(item.value, { reason: "trigger-press", event })
      projectAccordionItems(items, state)
    },
    onFocusIn(item) {
      reflectFocus(item, true)
    },
    onFocusOut(item) {
      reflectFocus(item, false)
    },
    onKeyDown(item, event, state, items) {
      if (event.defaultPrevented) return
      const enabled = items.filter((candidate) => !(state.disabled || candidate.disabled))
      const index = enabled.indexOf(item)
      if (index < 0) return
      // Horizontal arrows follow the reading direction (#347).
      const key = logicalArrowKey(event.key, item.trigger)
      const step = key === "ArrowDown" || key === "ArrowRight" ? 1 : -1
      let next: AccordionItem | undefined
      switch (event.key) {
        case "Home":
          next = enabled[0]
          break
        case "End":
          next = enabled.at(-1)
          break
        case "ArrowUp":
        case "ArrowLeft":
        case "ArrowDown":
        case "ArrowRight":
          next = enabled[(index + step + enabled.length) % enabled.length]
          break
      }
      if (!next) return
      event.preventDefault()
      next.trigger.focus()
    },
    onDestroy() {
      awaitingDefinition.delete(refresh)
      if (pendingUpgrade !== undefined) {
        clearTimeout(pendingUpgrade)
        pendingUpgrade = undefined
      }
    },
  })

  return hostController
}
