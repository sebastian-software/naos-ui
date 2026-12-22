import {
  createDelegatedCollectionHost,
  discoverValueItems,
  findValueTabStop,
  nextCollectionItemForKey,
  setStringAttribute,
  type DelegatedCollectionHost,
} from "../behavior/collection-host.js"
import type { SegmentedControlApi } from "@ui-sdk/core/segmented-control"

type NaosSegmentedItemElement = HTMLElement & {
  disabled?: boolean
  value?: string
}

export type NaosSegmentedHostState = {
  api: SegmentedControlApi
  disabled: boolean
  orientation: "horizontal" | "vertical"
}

export type NaosSegmentedHostController = DelegatedCollectionHost<NaosSegmentedHostState>

type SegmentedItem = {
  disabled: boolean
  element: NaosSegmentedItemElement
  value: string
}

const segmentedSelector = "naos-segmented-item"

function projectSegmentedItems(items: readonly SegmentedItem[], state: NaosSegmentedHostState) {
  const { api, disabled: groupDisabled, orientation } = state
  const currentValue = api.getValue()
  const tabStop = findValueTabStop(items, currentValue, groupDisabled)

  for (const item of items) {
    const { element, value } = item
    const disabled = groupDisabled || item.disabled
    const chosen = currentValue === value
    setStringAttribute(element, "role", "radio")
    setStringAttribute(element, "aria-checked", chosen ? "true" : "false")
    setStringAttribute(element, "aria-disabled", disabled ? "true" : null)
    setStringAttribute(element, "data-state", chosen ? "selected" : "unselected")
    setStringAttribute(element, "data-orientation", orientation)
    setStringAttribute(element, "data-disabled", disabled ? "" : null)
    element.tabIndex = tabStop === item ? 0 : -1
  }
}

export function createNaosSegmentedHostController({
  host,
}: {
  host: HTMLElement
}): NaosSegmentedHostController {
  return createDelegatedCollectionHost<SegmentedItem, NaosSegmentedHostState>({
    host,
    selector: segmentedSelector,
    attributeFilter: ["disabled", "value"],
    discover: () =>
      discoverValueItems<NaosSegmentedItemElement>(
        host,
        "naos-segmented-control",
        segmentedSelector,
      ),
    project: projectSegmentedItems,
    onClick(item, event, state, items) {
      if (event.defaultPrevented || state.disabled || item.disabled) return
      state.api.setValue(item.value)
      item.element.focus()
      projectSegmentedItems(items, state)
    },
    onKeyDown(item, event, state, items) {
      if (event.defaultPrevented || event.isComposing || state.disabled || item.disabled) return
      // The APG radio group pattern moves on all four arrows.
      const next = nextCollectionItemForKey({
        crossAxis: true,
        current: item,
        event,
        groupDisabled: state.disabled,
        items,
        orientation: state.orientation,
      })
      if (next == null) return
      event.preventDefault()
      state.api.setValue(next.value)
      next.element.focus()
      projectSegmentedItems(items, state)
    },
  })
}
