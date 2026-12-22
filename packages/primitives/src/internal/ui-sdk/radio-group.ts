import type { RadioGroupApi } from "@ui-sdk/core/radio"
import {
  findItemInEvent,
  findValueTabStop,
  nextCollectionItemForKey,
  setStringAttribute,
} from "../behavior/collection-host.js"
import {
  createNaosContext,
  provideNaosContext,
  type NaosContextProvider,
} from "../behavior/context.js"

type NaosRadioItemElement = HTMLElement & {
  disabled?: boolean
  value?: string
}

export type NaosRadioGroupContext = {
  syncRadio(options: SyncNaosRadioOptions): VoidFunction
}

type RadioItem = {
  disabled: boolean
  element: NaosRadioItemElement
  value: string
}

type SyncNaosRadioOptions = {
  disabled: boolean
  element: NaosRadioItemElement
  value: string
}

export type NaosRadioGroupContextController = {
  destroy(): void
  update(options: NaosRadioGroupContextUpdate): void
}

type NaosRadioGroupContextUpdate = {
  api: RadioGroupApi
  disabled: boolean
  orientation: "horizontal" | "vertical"
}

const documentPositionPreceding = 2
const documentPositionFollowing = 4

export const NAOS_RADIO_GROUP_CONTEXT = createNaosContext<NaosRadioGroupContext>("naos-radio-group")

export function createNaosRadioGroupContextController({
  host,
  onRequestUpdate,
}: {
  host: HTMLElement
  onRequestUpdate(): void
}): NaosRadioGroupContextController {
  let current: NaosRadioGroupContextUpdate | null = null
  const radios = new Map<EventTarget, RadioItem>()
  const abort = new AbortController()
  const { signal } = abort
  let orderedItems: RadioItem[] = []
  let orderedDirty = true
  let syncPending = false
  let destroyed = false
  let currentTabStop: NaosRadioItemElement | null = null

  const getOrderedItems = (): readonly RadioItem[] => {
    if (!orderedDirty) return orderedItems
    orderedItems = Array.from(radios.values())
      .filter((item) => item.value.length > 0)
      .sort(compareRadioItems)
    orderedDirty = false
    return orderedItems
  }

  const syncAll = () => {
    syncPending = false
    const active = current
    if (active == null || destroyed) return
    const items = getOrderedItems()
    const selectedValue = active.api.getValue()
    const tabStop = findValueTabStop(items, selectedValue, active.disabled)
    currentTabStop = tabStop?.element ?? null

    for (const item of items) {
      syncRadioItem({
        chosen: selectedValue === item.value,
        disabled: active.disabled || item.disabled,
        element: item.element,
        isTabStop: tabStop === item,
        orientation: active.orientation,
      })
    }
  }

  const scheduleSync = () => {
    if (syncPending || destroyed) return
    syncPending = true
    queueMicrotask(() => {
      if (!syncPending || destroyed) return
      syncAll()
    })
  }

  const selectItem = (item: RadioItem) => {
    if (current == null || current.disabled || item.disabled || !item.value) return
    current.api.setValue(item.value)
    item.element.focus()
    onRequestUpdate()
    syncAll()
  }

  host.addEventListener(
    "click",
    (event) => {
      if (event.defaultPrevented) return
      const item = findItemInEvent(event, host, radios)
      if (item !== undefined) selectItem(item)
    },
    { signal },
  )

  host.addEventListener(
    "keydown",
    (event) => {
      if (event.defaultPrevented || event.isComposing || current == null || current.disabled) return
      const item = findItemInEvent(event, host, radios)
      if (item === undefined || item.disabled) return
      // The APG radio group pattern moves on all four arrows.
      const next = nextCollectionItemForKey({
        crossAxis: true,
        current: item,
        event,
        groupDisabled: current.disabled,
        items: getOrderedItems(),
        orientation: current.orientation,
      })
      if (next == null) return
      event.preventDefault()
      selectItem(next)
    },
    { signal },
  )

  const context: NaosRadioGroupContext = {
    syncRadio({ disabled, element, value }) {
      if (!value) return () => undefined
      const item: RadioItem = { disabled, element, value }
      radios.set(element, item)
      orderedDirty = true

      // Synchronously initialize this radio in O(1) so immediate assertions
      // after mounting still see valid ARIA/state attributes, then coalesce
      // the full document-order pass across bulk connects into one microtask.
      if (current != null) {
        const effectiveDisabled = current.disabled || item.disabled
        const chosen = current.api.getValue() === item.value
        let isTabStop = false
        if (!effectiveDisabled) {
          if (chosen) {
            if (currentTabStop && currentTabStop !== element) currentTabStop.tabIndex = -1
            currentTabStop = element
            isTabStop = true
          } else if (currentTabStop === null) {
            currentTabStop = element
            isTabStop = true
          }
        }
        syncRadioItem({
          chosen,
          disabled: effectiveDisabled,
          element,
          isTabStop,
          orientation: current.orientation,
        })
      }
      scheduleSync()

      return () => {
        if (radios.get(element) === item) {
          radios.delete(element)
          orderedDirty = true
          if (currentTabStop === element) currentTabStop = null
          scheduleSync()
        }
      }
    },
  }
  const provider: NaosContextProvider<NaosRadioGroupContext> = provideNaosContext({
    context: NAOS_RADIO_GROUP_CONTEXT,
    host,
    value: context,
  })

  return {
    destroy() {
      destroyed = true
      syncPending = false
      abort.abort()
      provider.destroy()
      radios.clear()
      orderedItems = []
      orderedDirty = true
      currentTabStop = null
    },
    update(options) {
      current = options
      syncAll()
    },
  }
}

function syncRadioItem({
  chosen,
  disabled,
  element,
  isTabStop,
  orientation,
}: {
  chosen: boolean
  disabled: boolean
  element: NaosRadioItemElement
  isTabStop: boolean
  orientation: "horizontal" | "vertical"
}) {
  setStringAttribute(element, "role", "radio")
  setStringAttribute(element, "aria-checked", chosen ? "true" : "false")
  setStringAttribute(element, "aria-disabled", disabled ? "true" : null)
  setStringAttribute(element, "data-state", chosen ? "checked" : "unchecked")
  setStringAttribute(element, "data-orientation", orientation)
  setStringAttribute(element, "data-disabled", disabled ? "" : null)
  element.tabIndex = isTabStop ? 0 : -1
}

function compareRadioItems(a: RadioItem, b: RadioItem) {
  if (a.element === b.element) return 0
  const position = a.element.compareDocumentPosition(b.element)
  if (position & documentPositionPreceding) return 1
  if (position & documentPositionFollowing) return -1
  return 0
}
