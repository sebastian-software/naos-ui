import { tabs } from "@ui-sdk/core/tabs"
import { primitiveId } from "../ui-sdk/id.js"
import { touchesItems } from "./item-mutations.js"

export type NaosTabsController = ReturnType<typeof tabs>

export function createNaosTabsController(options: Parameters<typeof tabs>[0]): NaosTabsController {
  return tabs(options)
}

type NaosTabElement = HTMLElement & {
  disabled?: boolean
  value?: string
}

type NaosTabPanelElement = HTMLElement & {
  value?: string
}

type SyncNaosTabsItemsOptions = {
  api: NaosTabsController["api"]
  host: HTMLElement
  onRequestUpdate(): void
  orientation: "horizontal" | "vertical"
}

type TabItem = {
  disabled: boolean
  element: NaosTabElement
  value: string
}

const tabSelector = "naos-tab"
const panelSelector = "naos-tab-panel"

export function syncNaosTabsItems({
  api,
  host,
  onRequestUpdate,
  orientation,
}: SyncNaosTabsItemsOptions) {
  const cleanups: VoidFunction[] = []
  const items = tabItemsFor(host)
  const panels = tabPanelsFor(host).filter((panel) => panel.closest("naos-tabs") === host)

  linkTabsAndPanels(host, items, panels)
  for (const item of items) {
    cleanups.push(syncTabItem({ api, item, items, onRequestUpdate, orientation }))
  }
  for (const panel of panels) syncTabPanel({ api, panel })

  const observer = new MutationObserver((records) => {
    if (touchesItems(records, `${tabSelector}, ${panelSelector}`)) onRequestUpdate()
  })
  observer.observe(host, {
    // `id` too: an author id set later must update the IDREFs (#303).
    attributeFilter: ["disabled", "id", "value"],
    attributes: true,
    childList: true,
    subtree: true,
  })
  cleanups.push(() => observer.disconnect())

  return () => {
    for (const cleanup of cleanups.splice(0)) cleanup()
  }
}

function syncTabItem({
  api,
  item,
  items,
  onRequestUpdate,
  orientation,
}: {
  api: NaosTabsController["api"]
  item: TabItem
  items: TabItem[]
  onRequestUpdate(): void
  orientation: "horizontal" | "vertical"
}) {
  const { disabled, element, value } = item
  const isSelected = api.getValue() === value
  const isTabStop =
    !disabled && (isSelected || (!api.getValue() && firstEnabledItem(items)?.element === element))

  setStringAttribute(element, "slot", "tab")
  setStringAttribute(element, "role", "tab")
  setStringAttribute(element, "aria-selected", isSelected ? "true" : "false")
  setStringAttribute(element, "aria-disabled", disabled ? "true" : null)
  setStringAttribute(element, "data-state", isSelected ? "selected" : "unselected")
  setStringAttribute(element, "data-orientation", orientation)
  setStringAttribute(element, "data-disabled", disabled ? "" : null)
  element.tabIndex = isTabStop ? 0 : -1

  const selectCurrent = (event: Event) => {
    if (disabled || event.defaultPrevented) return
    api.setValue(value, { reason: "item-press", event })
    element.focus()
    onRequestUpdate()
  }
  const clickListener = (event: MouseEvent) => selectCurrent(event)
  const keyListener = (event: KeyboardEvent) => {
    const next = nextTabItemForKey({ current: item, event, items, orientation })
    if (next == null || event.defaultPrevented) return
    if (next !== item) {
      api.setValue(next.value, { reason: "list-navigation", event })
      next.element.focus()
      onRequestUpdate()
    } else {
      selectCurrent(event)
    }
    event.preventDefault()
  }

  element.addEventListener("click", clickListener)
  element.addEventListener("keydown", keyListener)
  return () => {
    element.removeEventListener("click", clickListener)
    element.removeEventListener("keydown", keyListener)
  }
}

function syncTabPanel({
  api,
  panel,
}: {
  api: NaosTabsController["api"]
  panel: NaosTabPanelElement
}) {
  const value = panelValue(panel)
  if (!value) return
  const isSelected = api.getValue() === value

  setStringAttribute(panel, "slot", "panel")
  setStringAttribute(panel, "role", "tabpanel")
  setStringAttribute(panel, "data-state", isSelected ? "selected" : "unselected")
  setStringAttribute(panel, "data-value", value)
  setStringAttribute(panel, "hidden", isSelected ? null : "")
}

/**
 * Tabs and panels are light-DOM siblings, so plain IDREFs connect them: each
 * tab controls the panel with its value, and that panel is labelled by the tab
 * (#303). Author ids are kept; the generated ones are unique per page.
 */
function linkTabsAndPanels(host: HTMLElement, items: TabItem[], panels: NaosTabPanelElement[]) {
  const panelsByValue = new Map<string, NaosTabPanelElement>()
  for (const panel of panels) {
    const value = panelValue(panel)
    if (value && !panelsByValue.has(value)) panelsByValue.set(value, panel)
  }
  const tabsByValue = new Map<string, NaosTabElement>()
  for (const { element, value } of items) {
    if (!tabsByValue.has(value)) tabsByValue.set(value, element)
  }
  for (const { element, value } of items) {
    const panel = panelsByValue.get(value)
    if (!element.id) element.id = uniqueId(element, "tab")
    if (panel && !panel.id) panel.id = uniqueId(panel, "tab-panel")
    setStringAttribute(element, "aria-controls", panel?.id ?? null)
  }
  for (const [value, panel] of panelsByValue) {
    setStringAttribute(panel, "aria-labelledby", tabsByValue.get(value)?.id ?? null)
  }
  // A tab or panel without a value is no longer linked: drop links that still
  // point at this tabs' own panels or tabs.
  const linked = new Set<Element>(items.map((item) => item.element))
  const panelIds = new Set(panels.map((panel) => panel.id).filter(Boolean))
  const ownTabs = Array.from(host.querySelectorAll<HTMLElement>(tabSelector)).filter(
    (tab) => tab.closest("naos-tabs") === host,
  )
  // Valueless tabs count too: a panel may still name one that just lost its value.
  const tabIds = new Set(ownTabs.map((tab) => tab.id).filter(Boolean))
  for (const tab of ownTabs) {
    if (linked.has(tab)) continue
    if (panelIds.has(tab.getAttribute("aria-controls") ?? "")) tab.removeAttribute("aria-controls")
  }
  for (const panel of panels) {
    if (panelsByValue.get(panelValue(panel)) === panel) continue
    if (tabIds.has(panel.getAttribute("aria-labelledby") ?? ""))
      panel.removeAttribute("aria-labelledby")
  }
}

/** A generated id that no element in `element`'s tree already uses. */
function uniqueId(element: HTMLElement, name: string) {
  const scope = element.getRootNode() as Document | ShadowRoot
  let id = primitiveId(name)
  while (scope.getElementById?.(id)) id = primitiveId(name)
  return id
}

function panelValue(panel: NaosTabPanelElement) {
  return panel.value ?? panel.getAttribute("value") ?? ""
}

function tabItemsFor(host: HTMLElement): TabItem[] {
  return Array.from(host.querySelectorAll<NaosTabElement>(tabSelector))
    .filter((element) => element.closest("naos-tabs") === host)
    .map((element) => {
      const value = element.value ?? element.getAttribute("value") ?? ""
      return {
        disabled: Boolean(element.disabled) || element.hasAttribute("disabled"),
        element,
        value,
      }
    })
    .filter((item) => item.value.length > 0)
}

function tabPanelsFor(host: HTMLElement): NaosTabPanelElement[] {
  return Array.from(host.querySelectorAll<NaosTabPanelElement>(panelSelector))
}

function firstEnabledItem(items: TabItem[]) {
  return items.find((item) => !item.disabled) ?? null
}

function nextTabItemForKey({
  current,
  event,
  items,
  orientation,
}: {
  current: TabItem
  event: KeyboardEvent
  items: TabItem[]
  orientation: "horizontal" | "vertical"
}) {
  const enabled = items.filter((item) => !item.disabled)
  if (enabled.length === 0) return null

  if (event.key === " " || event.key === "Enter") return current
  if (event.key === "Home") return enabled[0]
  if (event.key === "End") return enabled[enabled.length - 1]

  const index = enabled.findIndex((item) => item.element === current.element)
  if (index < 0) return null
  if (orientation === "horizontal" && event.key === "ArrowRight") {
    return enabled[(index + 1) % enabled.length]
  }
  if (orientation === "horizontal" && event.key === "ArrowLeft") {
    return enabled[(index - 1 + enabled.length) % enabled.length]
  }
  if (orientation === "vertical" && event.key === "ArrowDown") {
    return enabled[(index + 1) % enabled.length]
  }
  if (orientation === "vertical" && event.key === "ArrowUp") {
    return enabled[(index - 1 + enabled.length) % enabled.length]
  }
  return null
}

function setStringAttribute(element: HTMLElement, name: string, value: string | null) {
  if (value == null) {
    if (!element.hasAttribute(name)) return
    element.removeAttribute(name)
    return
  }
  if (element.getAttribute(name) === value) return
  element.setAttribute(name, value)
}

export function firstCustomTabValue(host: HTMLElement) {
  return tabItemsFor(host)[0]?.value ?? ""
}

export function firstEnabledCustomTabValue(host: HTMLElement) {
  return firstEnabledItem(tabItemsFor(host))?.value ?? ""
}

/** Whether `value` still names a tab: a slotted naos-tab, or a legacy tab without them. */
export function hasTabValue(host: HTMLElement, value: string) {
  if (!hasCustomTabs(host)) return value === "first" || value === "second" || value === "third"
  return tabItemsFor(host).some((item) => item.value === value)
}

export function hasCustomTabs(host: HTMLElement) {
  return Array.from(host.querySelectorAll("naos-tab")).some(
    (element) => element.closest("naos-tabs") === host,
  )
}

export function getLegacyTabProps({
  api,
  orientation,
  selected,
  value,
}: {
  api: NaosTabsController["api"] | undefined
  orientation: "horizontal" | "vertical"
  selected: string
  value: string
}) {
  const active = selected === value
  return {
    id: `tabs:naos-tabs:trigger-${value}`,
    type: "button",
    role: "tab",
    "aria-controls": `tabs:naos-tabs:content-${value}`,
    "aria-selected": String(active),
    "data-scope": "tabs",
    "data-part": "trigger",
    "data-selected": active ? "" : undefined,
    "data-orientation": orientation,
    "data-value": value,
    tabindex: active ? 0 : -1,
    onClick(event: Event) {
      if (!event.defaultPrevented) api?.setValue(value, { reason: "item-press", event })
    },
    onKeyDown(event: Event) {
      if (!(event instanceof KeyboardEvent)) return
      const current = event.currentTarget
      if (event.defaultPrevented || !(current instanceof HTMLElement)) return
      const triggers = Array.from(
        current.parentElement?.querySelectorAll<HTMLElement>('[role="tab"]') ?? [],
      )
      const index = triggers.indexOf(current)
      if (index < 0) return
      const isVertical = orientation === "vertical"
      const rtl = !isVertical && getComputedStyle(current).direction === "rtl"
      const forward = isVertical ? "ArrowDown" : rtl ? "ArrowLeft" : "ArrowRight"
      const backward = isVertical ? "ArrowUp" : rtl ? "ArrowRight" : "ArrowLeft"
      let next: HTMLElement | undefined
      if (event.key === "Home") next = triggers[0]
      if (event.key === "End") next = triggers.at(-1)
      if (event.key === forward) next = triggers[(index + 1) % triggers.length]
      if (event.key === backward) next = triggers[(index - 1 + triggers.length) % triggers.length]
      const nextValue = next?.dataset.value
      if (!nextValue) return
      api?.setValue(nextValue, { reason: "list-navigation", event })
      event.preventDefault()
      next?.focus()
    },
  }
}
