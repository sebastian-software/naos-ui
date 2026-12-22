import {
  createDelegatedCollectionHost,
  discoverValueItems,
  nextCollectionItemForKey,
  setStringAttribute,
  type DelegatedCollectionHost,
} from "../behavior/collection-host.js"
import type { ToggleGroupApi } from "@ui-sdk/core/toggle"

type NaosToggleItemElement = HTMLElement & {
  disabled?: boolean
  value?: string
}

export type NaosToggleGroupHostState = {
  api: ToggleGroupApi
  disabled: boolean
  multiple: boolean
  orientation: "horizontal" | "vertical"
}

export type NaosToggleGroupHostController = DelegatedCollectionHost<NaosToggleGroupHostState>

type ToggleItem = {
  disabled: boolean
  element: NaosToggleItemElement
  value: string
}

const toggleSelector = "naos-toggle-item"

export function parseNaosToggleGroupValue(value: string): string[] {
  return value.split(/\s+/).filter(Boolean)
}

export function serializeNaosToggleGroupValue(value: string[]): string {
  return value.join(" ")
}

export function toggleGroupFormValue({
  multiple,
  name,
  value,
}: {
  multiple: boolean
  name: string
  value: string[]
}): FormDataEntryValue | FormData | null {
  if (value.length === 0) return null
  if (!multiple) return value[0] ?? null
  if (!name) return null
  const data = new FormData()
  for (const item of value) data.append(name, item)
  return data
}

function projectToggleItems(items: readonly ToggleItem[], state: NaosToggleGroupHostState) {
  const { api, disabled: groupDisabled, multiple, orientation } = state
  const selectedSet = new Set(api.getValue())
  let focusedStop: ToggleItem | null = null
  let pressedStop: ToggleItem | null = null
  let firstEnabled: ToggleItem | null = null
  for (const item of items) {
    if (groupDisabled || item.disabled) continue
    if (firstEnabled === null) firstEnabled = item
    if (pressedStop === null && selectedSet.has(item.value)) pressedStop = item
    if (focusedStop === null && item.element.matches(":focus")) {
      focusedStop = item
      break
    }
  }
  const tabStop = focusedStop ?? pressedStop ?? firstEnabled

  for (const item of items) {
    const { element, value } = item
    const disabled = groupDisabled || item.disabled
    const chosen = selectedSet.has(value)
    setStringAttribute(element, "role", multiple ? "button" : "radio")
    setStringAttribute(element, "aria-pressed", multiple ? String(chosen) : null)
    setStringAttribute(element, "aria-checked", multiple ? null : String(chosen))
    setStringAttribute(element, "aria-disabled", disabled ? "true" : null)
    setStringAttribute(element, "data-state", chosen ? "on" : "off")
    setStringAttribute(element, "data-orientation", orientation)
    setStringAttribute(element, "data-disabled", disabled ? "" : null)
    element.tabIndex = tabStop === item ? 0 : -1
  }
}

export function createNaosToggleGroupHostController({
  host,
}: {
  host: HTMLElement
}): NaosToggleGroupHostController {
  return createDelegatedCollectionHost<ToggleItem, NaosToggleGroupHostState>({
    host,
    selector: toggleSelector,
    attributeFilter: ["disabled", "value"],
    discover: () =>
      discoverValueItems<NaosToggleItemElement>(host, "naos-toggle-group", toggleSelector),
    project: projectToggleItems,
    onClick(item, event, state, items) {
      if (event.defaultPrevented || state.disabled || item.disabled) return
      state.api.toggle(item.value)
      item.element.focus()
      projectToggleItems(items, state)
    },
    onKeyDown(item, event, state, items) {
      if (event.defaultPrevented || event.isComposing || state.disabled || item.disabled) return
      // A single-select group is a radio group, which moves on all four arrows.
      const next = nextCollectionItemForKey({
        crossAxis: !state.multiple,
        current: item,
        event,
        groupDisabled: state.disabled,
        items,
        orientation: state.orientation,
      })
      if (next == null) return
      event.preventDefault()
      if (next !== item) {
        next.element.focus()
        for (const candidate of items) candidate.element.tabIndex = candidate === next ? 0 : -1
        return
      }
      state.api.toggle(item.value)
      item.element.focus()
      projectToggleItems(items, state)
    },
  })
}
