import { accordion } from "@ui-sdk/core/accordion"
import { logicalArrowKey } from "../ui-sdk/selection-key.js"
import { touchesItems } from "./item-mutations.js"

export type NaosAccordionController = ReturnType<typeof accordion>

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

export function syncNaosAccordionItems({
  api,
  disabled,
  host,
  idPrefix,
  onRequestUpdate,
}: {
  api: NaosAccordionController["api"]
  disabled: boolean
  host: HTMLElement
  /** Unique per accordion instance, so two accordions never share item ids. */
  idPrefix: string
  onRequestUpdate(): void
}) {
  const listeners = new AbortController()
  const items: AccordionItem[] = []
  const elements = host.querySelectorAll<HTMLElement & { value?: string; disabled?: boolean }>(
    "naos-accordion-item",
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
    items.push({
      element,
      trigger,
      content,
      indicator,
      value,
      disabled: disabled || Boolean(element.disabled) || element.hasAttribute("disabled"),
    })
  }

  function reflectFocus(item: AccordionItem, focused: boolean) {
    item.element.toggleAttribute("data-focus", focused)
    item.trigger.toggleAttribute("data-focus", focused)
  }

  const enabled = items.filter((item) => !item.disabled)
  for (const item of items) {
    const { element, trigger, content, indicator, value, disabled } = item
    const expanded = api.isOpen(value)
    const state = expanded ? "open" : "closed"
    // The item is author light DOM: keep its id, and only (re)assign one
    // when it has none or still carries the one generated here.
    if (!element.id || generatedItemIds.get(element) === element.id) {
      element.id = uniqueItemId(element, `${idPrefix}-item-${value}`)
      generatedItemIds.set(element, element.id)
    }
    // Trigger and content live in the item's own shadow root.
    trigger.id = "trigger"
    content.id = "content"
    trigger.setAttribute("aria-controls", content.id)
    trigger.setAttribute("aria-expanded", String(expanded))
    content.setAttribute("aria-labelledby", trigger.id)
    content.setAttribute("role", "region")
    trigger.disabled = disabled
    content.hidden = !expanded
    indicator.textContent = expanded ? "-" : "+"
    if (disabled) element.setAttribute("aria-disabled", "true")
    else element.removeAttribute("aria-disabled")
    for (const [part, target] of [
      ["item", element],
      ["item-trigger", trigger],
      ["item-content", content],
      ["item-indicator", indicator],
    ] as const) {
      target.dataset.scope = "accordion"
      target.dataset.part = part
      target.dataset.state = state
      target.toggleAttribute("data-disabled", disabled)
    }
    reflectFocus(item, trigger.matches(":focus"))

    const options = { signal: listeners.signal }
    trigger.addEventListener(
      "click",
      (event) => {
        if (!disabled && !event.defaultPrevented)
          api.toggle(value, { reason: "trigger-press", event })
      },
      options,
    )
    trigger.addEventListener("focus", () => reflectFocus(item, true), options)
    trigger.addEventListener("blur", () => reflectFocus(item, false), options)
    trigger.addEventListener(
      "keydown",
      (event) => {
        const index = enabled.indexOf(item)
        if (index < 0 || event.defaultPrevented) return
        // Horizontal arrows follow the reading direction (#347).
        const key = logicalArrowKey(event.key, trigger)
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
      options,
    )
  }

  const observer = new MutationObserver((records) => {
    if (touchesItems(records, "naos-accordion-item")) onRequestUpdate()
  })
  observer.observe(host, {
    attributeFilter: ["disabled", "label", "value"],
    attributes: true,
    childList: true,
    subtree: true,
  })
  const pendingUpgrade = waitingForUpgrade ? setTimeout(onRequestUpdate, 0) : undefined
  return () => {
    if (pendingUpgrade !== undefined) clearTimeout(pendingUpgrade)
    observer.disconnect()
    listeners.abort()
  }
}
