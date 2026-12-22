import {
  bindLayer,
  createListbox,
  createTypeahead,
  definePrimitive,
  isTypeaheadKey,
  position,
  type ListData,
  type ListFilter,
} from "@ui-sdk/core"
import {
  createDataOptionView,
  createPartElement,
  indexCollectionItems,
  setChangedAttribute,
  syncOptionAttrs,
  type NaosCollectionItem,
  type NaosPrimitiveVirtualOptions,
  type NaosRenderItem,
} from "./data-options.js"
import { primitiveId } from "./id.js"
import { selectionArrowStep } from "./selection-key.js"

type Kind = "select" | "combobox" | "listbox"

// Marks a light-DOM option the combobox filter hid, so it can be shown again.
const FILTERED = "data-naos-filtered"
const lowerLabels = new WeakMap<NaosCollectionItem, string>()

export type NaosCollectionFilter<T extends NaosCollectionItem = NaosCollectionItem> =
  "contains" | "startsWith" | false | ((item: T, query: string) => boolean | number)

export type DataCollectionSync = {
  readonly items?: readonly NaosCollectionItem[]
  readonly virtual?: boolean | NaosPrimitiveVirtualOptions
  readonly filter?: NaosCollectionFilter
  readonly loading?: boolean
  readonly hasMore?: boolean
  readonly renderItem?: NaosRenderItem
  readonly selectedLabel?: string
  readonly i18n?: NaosOptionsI18n
}

/** Status text an option list shows (#307). */
export type NaosOptionsI18n = {
  /** Shown while `loading`. Default `"Loading…"`. */
  loading?: string
  /** Shown when a combobox query matches nothing. Default `"No matching options"`. */
  empty?: string
}

type BindOptions = {
  kind: Kind
  freeText?: boolean
  element: HTMLElement
  root: ParentNode
  value: string[]
  items?: readonly NaosCollectionItem[]
  virtual?: boolean | NaosPrimitiveVirtualOptions
  filter?: NaosCollectionFilter
  loading?: boolean
  hasMore?: boolean
  renderItem?: NaosRenderItem
  selectedLabel?: string
  i18n?: NaosOptionsI18n
  onValue(values: string[]): void
  onLabel?(label: string): void
  onInput?(input: string): void
  onDraft?(input: string): void
  onCommit?(input: string): void
  onOpen?(open: boolean): void
  onLoadMore?(detail: { loadedCount: number; query: string }): void
}

export function listFormValue(values: string[], multiple: boolean, name: string) {
  if (!multiple) return values[0] || null
  if (!name || !values.length) return null
  const data = new FormData()
  for (const value of values) data.append(name, value)
  return data
}

export function bindOptions(options: BindOptions) {
  const {
    element,
    root,
    kind,
    freeText = false,
    value,
    onValue,
    onLabel,
    onInput,
    onDraft,
    onCommit,
    onOpen,
    onLoadMore,
  } = options
  const part = (name: string) => root.querySelector<HTMLElement>(`[part~="${name}"]`)!
  const content = part("content")
  const trigger = kind === "listbox" ? content : part("trigger")
  const input = root.querySelector("input")
  const focusTarget = input ?? trigger
  const list = kind === "listbox" ? content : part("list")
  const search = createTypeahead()
  const listeners = new AbortController()
  const signal = listeners.signal
  const disabled = () => groupDisabled || disabledFromHost()

  let selected = value
  let selectedSet = new Set(value)
  let selectedVersion = 0
  let open = false
  let choosing = false
  let textDraft = false
  let stopLayer: VoidFunction | undefined
  let stopPosition: VoidFunction | undefined
  let items: HTMLElement[] = []
  let lightItemsByKey: Map<string, HTMLElement> | undefined
  let renderedLightState = -1
  let renderedLightHighlight: string | null = null
  let currentLabel = ""
  let initialRefresh = true
  let groupDisabled = disabledFromHost()

  let dataItems: readonly NaosCollectionItem[] | undefined
  let dataIndex = new Map<string, number>()
  let typeaheadLabels: string[] | undefined
  const rememberedLabels = new Map<string, string>()
  let dataVirtual: boolean | NaosPrimitiveVirtualOptions | undefined
  let dataFilter: NaosCollectionFilter = kind === "combobox" ? "contains" : false
  let dataLoading = false
  let dataHasMore = false
  let dataRenderItem: NaosRenderItem | undefined
  let externalSelectedLabel = ""
  let i18n: NaosOptionsI18n | undefined
  let activeQuery = ""
  let lastLoadMoreCount = -1
  let observingLightDom = false

  function setSelected(next: string[]) {
    selected = next
    selectedSet = new Set(next)
    selectedVersion += 1
    renderedLightState = -1
  }

  function getDataItem(val: string): NaosCollectionItem | undefined {
    const idx = dataIndex.get(val)
    return idx !== undefined ? dataItems?.[idx] : undefined
  }

  const hasQuery = () => activeQuery.trim() !== ""
  const emptyText = () => i18n?.empty ?? "No matching options"
  const highlighted = () => navigation.get().highlighted

  function disabledFromHost() {
    return element.matches(":disabled,[disabled]")
  }

  function maybeEmitLoadMore(loadedCount = dataItems?.length ?? 0) {
    if (!dataHasMore || dataLoading || loadedCount <= 0 || lastLoadMoreCount === loadedCount) {
      return
    }
    lastLoadMoreCount = loadedCount
    onLoadMore?.({ loadedCount, query: activeQuery })
  }

  const navigation = definePrimitive({
    name: "naos-option-navigation",
    state: () => ({ highlighted: null as string | null }),
    api: (context) =>
      createListbox(context, {
        key: "highlighted",
        focus: "virtual",
        items: () => dataItems as unknown as ListData<string>,
        query: () => (kind === "combobox" ? activeQuery : ""),
        filter: () => (kind === "combobox" ? dataFilter : false) as unknown as ListFilter<string>,
        onHighlight: (_key, { index, event }) => {
          if (dataItems !== undefined && index >= 0 && event?.type !== "pointermove") {
            if (dataView.scrollToIndex(index)) render()
          }
        },
        onEnd: () => {
          if (dataItems !== undefined) {
            maybeEmitLoadMore(dataItems.length)
          }
        },
      }),
    slots: () => ({}),
  })({ id: primitiveId(kind) })
  const { api } = navigation

  function visibleDataItems(): readonly NaosCollectionItem[] {
    if (dataItems === undefined) return []
    if (kind !== "combobox" || dataFilter === false || !hasQuery()) {
      return dataItems
    }
    return api.items() as unknown as readonly NaosCollectionItem[]
  }

  const optionIdFor = (val: string) =>
    api.attrs(navigation.get(), { key: val, props: { value: val } }).id

  const dataView = createDataOptionView({
    list,
    getOptionId: optionIdFor,
    getHighlightedValue: highlighted,
    getState: (item) => {
      const checked = selectedSet.has(item.value)
      const blocked = disabled() || !!item.disabled
      return { blocked, checked, highlighted: !blocked && highlighted() === item.value }
    },
    onNearEnd: (loadedCount) => maybeEmitLoadMore(loadedCount),
    // The highlighted row only exists once the lazy driver rendered it.
    onVirtualReady: () => render(),
  })

  const bindings = new Map<
    HTMLElement,
    {
      option: { key: string; props: { value: string; label: string; disabled: boolean } }
      release: VoidFunction
    }
  >()
  const key = (item: HTMLElement) => item.getAttribute("value") ?? ""
  const label = (item: HTMLElement) =>
    item.getAttribute("label") || item.textContent?.trim() || key(item)

  const selectedLabel = () => {
    const first = selected[0]
    if (!first) return ""
    if (dataItems !== undefined) {
      return getDataItem(first)?.label ?? rememberedLabels.get(first) ?? externalSelectedLabel
    }
    const item = items.find((item) => key(item) === first)
    return item ? label(item) : externalSelectedLabel
  }

  // A combobox item the author hid isn't shown, so it isn't offered either. It
  // stays bound, so a selected one still provides its label.
  const authorHidden = (item: HTMLElement) =>
    kind === "combobox" && item.hidden && !item.hasAttribute(FILTERED)
  // Light-DOM options the combobox query leaves out (#305). The SDK listbox
  // already skips them in keyboard navigation; they are hidden here too.
  const filteredOut = (item: HTMLElement) => {
    if (authorHidden(item)) return true
    const binding = bindings.get(item)
    return binding !== undefined && !api.shows(binding.option)
  }
  const available = () =>
    items.filter((item) => !item.hasAttribute("disabled") && !filteredOut(item))
  // Read the path once, not once per item: this runs on every pointermove (#348).
  const itemFrom = (event: Event) => {
    const path = new Set(event.composedPath())
    return items.find((item) => path.has(item))
  }

  const render = () => {
    const isData = dataItems !== undefined
    const hostBlocked = disabled()
    let active: HTMLElement | undefined
    if (isData) {
      active = dataView.syncStates(selectedVersion * 2 + (hostBlocked ? 1 : 0))
    } else {
      const highlightedKey = highlighted()
      const nextLightState = hostBlocked ? 1 : 0
      if (lightItemsByKey && renderedLightState === nextLightState) {
        if (renderedLightHighlight !== highlightedKey && renderedLightHighlight !== null) {
          lightItemsByKey.get(renderedLightHighlight)?.removeAttribute("data-highlighted")
        }
        renderedLightHighlight = highlightedKey
        const next = highlightedKey !== null ? lightItemsByKey.get(highlightedKey) : undefined
        if (next) {
          const isHighlighted = !filteredOut(next) && !hostBlocked && !next.hasAttribute("disabled")
          next.toggleAttribute("data-highlighted", isHighlighted)
          if (isHighlighted) active = next
        }
      } else {
        let shown = 0
        for (const item of items) {
          const itemKey = key(item)
          const hide = filteredOut(item)
          // Only undo the `hidden` the filter set, never one the author wrote.
          if (hide && !item.hidden) {
            item.hidden = true
            item.setAttribute(FILTERED, "")
          } else if (!hide && item.hasAttribute(FILTERED)) {
            item.hidden = false
            item.removeAttribute(FILTERED)
          }
          if (!hide) shown++
          const checked = selectedSet.has(itemKey)
          const blocked = hostBlocked || item.hasAttribute("disabled")
          const isHighlighted = !hide && !blocked && highlightedKey === itemKey
          if (isHighlighted) active = item
          syncOptionAttrs(item, checked, isHighlighted, blocked)
        }
        syncLightDomStatus(kind === "combobox" && hasQuery() && shown === 0)
        renderedLightState = nextLightState
        renderedLightHighlight = highlightedKey
      }
    }
    // Light-DOM options live outside the shadow root, so prefer the explicit
    // cross-root ARIA reference when available.
    const hasElementRef = Reflect.has(focusTarget, "ariaActiveDescendantElement")
    if (hasElementRef) focusTarget.ariaActiveDescendantElement = isData ? null : (active ?? null)
    if (isData || !hasElementRef) {
      if (active) setChangedAttribute(focusTarget, "aria-activedescendant", active.id)
      else focusTarget.removeAttribute("aria-activedescendant")
    }
  }

  function releaseLightDomBindings() {
    for (const binding of bindings.values()) binding.release()
    bindings.clear()
    for (const item of items) {
      if (!item.hasAttribute(FILTERED)) continue
      item.hidden = false
      item.removeAttribute(FILTERED)
    }
    items = []
    lightItemsByKey = undefined
    renderedLightState = -1
    renderedLightHighlight = null
    lightDomStatus?.remove()
    lightDomStatus = undefined
  }

  // The "no matching options" state for light-DOM options. Data items get
  // theirs from the data view.
  let lightDomStatus: HTMLElement | undefined
  function syncLightDomStatus(empty: boolean) {
    if (!empty && !lightDomStatus) return
    if (!lightDomStatus) {
      lightDomStatus = createPartElement("div", "status", "status")
      list.append(lightDomStatus)
    }
    lightDomStatus.hidden = !empty
    lightDomStatus.textContent = empty ? emptyText() : ""
  }

  function syncLabelsAfterRefresh() {
    const nextLabel = selectedLabel()
    if (input && !freeText && (!open || input.value === currentLabel)) input.value = nextLabel
    if (
      input &&
      freeText &&
      (initialRefresh || (!open && selected.length > 0 && input.value === currentLabel))
    )
      input.value = nextLabel || selected[0] || ""
    initialRefresh = false
    currentLabel = nextLabel
    onLabel?.(nextLabel)
  }

  const refreshLightDom = () => {
    if (dataItems !== undefined) return
    const itemTag = `naos-${kind}-item`
    items = Array.from(element.querySelectorAll<HTMLElement>(`${itemTag}[value]`)).filter(
      (item) => item.closest(`naos-${kind}`) === element && key(item) !== "",
    )
    lightItemsByKey = new Map()
    renderedLightState = -1
    const current = new Set(items)
    for (const [item, binding] of bindings) {
      if (current.has(item) && binding.option.key === key(item)) continue
      binding.release()
      bindings.delete(item)
    }
    for (const item of items) {
      // A slotted wrapper can hold options authored as descendants.
      let slotted = item
      while (slotted.parentElement && slotted.parentElement !== element)
        slotted = slotted.parentElement
      if (!slotted.slot) slotted.slot = "item"
      const itemKey = key(item)
      if (lightItemsByKey) {
        if (lightItemsByKey.has(itemKey)) lightItemsByKey = undefined
        else lightItemsByKey.set(itemKey, item)
      }
      item.setAttribute("role", "option")
      item.setAttribute("data-value", itemKey)
      const props = {
        value: itemKey,
        label: label(item),
        // Read live, so keyboard navigation skips an item the author hides later.
        get disabled() {
          return item.hasAttribute("disabled") || authorHidden(item)
        },
      }
      const existing = bindings.get(item)
      if (existing) {
        existing.option.props = props
      } else {
        const option = { key: itemKey, props }
        if (!item.id) item.id = api.attrs(navigation.get(), option).id
        bindings.set(item, { option, release: api.bind(item, option) })
      }
    }
    const currentHighlight = highlighted()
    if (currentHighlight !== null && !available().some((item) => key(item) === currentHighlight)) {
      api.highlight(null)
    }
    render()
    syncLabelsAfterRefresh()
  }

  const observer = new MutationObserver(refreshLightDom)
  function ensureLightDomObserver(active: boolean) {
    if (active === observingLightDom) return
    observingLightDom = active
    if (active) {
      observer.observe(element, {
        attributes: true,
        attributeFilter: ["value", "disabled", "label"],
        childList: true,
        characterData: true,
        subtree: true,
      })
    } else {
      observer.disconnect()
    }
  }

  function syncVisibleDataView(measure = false) {
    if (dataItems === undefined) return
    const shown = visibleDataItems()
    dataView.update(
      {
        items: shown,
        virtual: dataVirtual,
        indices: shown === dataItems ? dataIndex : undefined,
        loading: dataLoading,
        hasMore: dataHasMore,
        renderItem: dataRenderItem,
        loadingText: i18n?.loading,
        emptyText: kind === "combobox" && hasQuery() ? emptyText() : "",
      },
      measure,
    )
  }

  function applyDataSync(next: DataCollectionSync) {
    const prevItems = dataItems
    const prevLength = prevItems?.length ?? -1
    const prevFilter = dataFilter
    const wasLoading = dataLoading
    dataItems = next.items
    dataVirtual = next.virtual
    dataFilter = next.filter ?? (kind === "combobox" ? "contains" : false)
    dataLoading = !!next.loading
    dataHasMore = !!next.hasMore
    dataRenderItem = next.renderItem
    externalSelectedLabel = next.selectedLabel ?? ""
    i18n = next.i18n

    if (dataItems !== undefined) {
      ensureLightDomObserver(false)
      releaseLightDomBindings()
      const itemsChanged = dataItems !== prevItems
      if (itemsChanged) {
        dataIndex = indexCollectionItems(dataItems)
        typeaheadLabels = undefined
        for (const val of selected) {
          const item = getDataItem(val)
          if (item) rememberedLabels.set(val, item.label)
        }
      }
      if (dataItems.length !== prevLength || (wasLoading && !dataLoading)) {
        lastLoadMoreCount = -1
      }
      if (itemsChanged || dataFilter !== prevFilter) {
        const currentHighlight = highlighted()
        if (currentHighlight !== null) {
          const shown = visibleDataItems()
          const matched =
            shown === dataItems
              ? getDataItem(currentHighlight)
              : shown.find((item) => item.value === currentHighlight)
          if (!matched || matched.disabled) {
            api.highlight(null)
          }
        }
      }
      syncVisibleDataView()
      render()
      syncLabelsAfterRefresh()
      return
    }

    typeaheadLabels = undefined
    dataIndex.clear()
    dataView.update({ items: undefined })
    ensureLightDomObserver(true)
    refreshLightDom()
  }

  list.id = navigation.id + "-list"
  focusTarget.setAttribute("aria-controls", list.id)
  const labelNode = part("label")
  labelNode.id = navigation.id + "-label"
  focusTarget.setAttribute("aria-labelledby", labelNode.id)
  list.setAttribute("aria-labelledby", labelNode.id)
  if (input) {
    labelNode.setAttribute("for", input.id || (input.id = navigation.id + "-input"))
    trigger.tabIndex = -1
    trigger.setAttribute("aria-controls", list.id)
    trigger.setAttribute("aria-haspopup", "listbox")
    trigger.setAttribute("aria-expanded", "false")
  }

  /** The text the input shows for the selection; free text shows the value itself. */
  const shownLabel = () => selectedLabel() || (freeText ? selected[0] || "" : "")

  function writeInput(next: string) {
    if (!input || input.value === next) return
    input.value = next
    onInput?.(next)
  }

  function setOpen(next: boolean, restore = false, skipHighlight = false) {
    if (kind === "listbox" || next === open || (disabled() && next)) return
    open = next
    content.hidden = !next
    focusTarget.setAttribute("aria-expanded", String(next))
    trigger.setAttribute("aria-expanded", String(next))
    stopLayer?.()
    stopPosition?.()
    stopLayer = undefined
    stopPosition = undefined
    const positioner = part("positioner")
    if (next) {
      const control = part("control")
      const anchorWidth = control.getBoundingClientRect().width
      if (anchorWidth > 0) {
        positioner.style.setProperty("--naos-anchor-width", `${anchorWidth}px`)
      }
      if (dataItems !== undefined) syncVisibleDataView(true)
      if (!skipHighlight) {
        const first = selected[0]
        const item = first && dataItems !== undefined ? getDataItem(first) : undefined
        const selectedHighlight = !first
          ? null
          : dataItems !== undefined
            ? item && !item.disabled
              ? item.value
              : null
            : (available()
                .find((el) => selectedSet.has(key(el)))
                ?.getAttribute("value") ?? null)
        if (selectedHighlight !== null || highlighted() !== null) {
          api.highlight(selectedHighlight)
        }
      }
      stopLayer = bindLayer(content, {
        contains: (target) =>
          target === element || element.contains(target) || control.contains(target),
        onDismiss: (reason) => setOpen(false, reason === "escape-key"),
      })
      stopPosition = position(control, positioner, {
        side: "bottom",
        align: "start",
      })
    } else {
      positioner.style.removeProperty("--naos-anchor-width")
      if (activeQuery) {
        activeQuery = ""
        renderedLightState = -1
      }
      api.highlight(null)
      search.reset()
      if (dataItems === undefined) render()
      if (freeText && input) {
        if (!choosing && textDraft) onCommit?.(input.value)
        textDraft = false
      } else writeInput(selectedLabel())
      if (restore) focusTarget.focus()
    }
    onOpen?.(next)
  }

  function chooseEntry(next: string, nextLabel: string, isItemDisabled: boolean) {
    if (disabled() || isItemDisabled) return
    choosing = true
    textDraft = false
    rememberedLabels.set(next, nextLabel)
    if (kind === "select") setOpen(false, true)
    if (kind === "listbox" && element.hasAttribute("multiple")) {
      if (selectedSet.has(next)) {
        selectedSet.delete(next)
        selected = selected.filter((v) => v !== next)
      } else {
        selectedSet.add(next)
        selected = [...selected, next]
      }
      selectedVersion += 1
      renderedLightState = -1
      onValue(selected)
    } else if (selected[0] !== next) {
      setSelected([next])
      onValue(selected)
    }
    // A naos-change listener may have written another value; show its label.
    writeInput(selected[0] === next ? nextLabel : shownLabel())
    onLabel?.(selectedLabel())
    if (kind === "listbox") api.highlight(next)
    setOpen(false, true)
    choosing = false
    render()
  }

  function choose(item: HTMLElement) {
    chooseEntry(key(item), label(item), item.hasAttribute("disabled") || filteredOut(item))
  }

  function chooseData(item: NaosCollectionItem) {
    chooseEntry(item.value, item.label, !!item.disabled)
  }

  function keydown(event: KeyboardEvent) {
    if (disabled() || event.isComposing || event.defaultPrevented) return
    if (kind !== "listbox" && event.key === "Tab") {
      setOpen(false)
      return
    }
    const highlightedKey = highlighted()
    const activeData = highlightedKey !== null ? getDataItem(highlightedKey) : undefined
    const active =
      dataItems === undefined
        ? items.find((item) => key(item) === highlightedKey && !filteredOut(item))
        : undefined
    const hasActive = dataItems !== undefined ? activeData !== undefined : active !== undefined

    if (event.key === "Enter" || (!input && event.key === " " && !search.active())) {
      if (freeText && input && !hasActive) {
        if (open) {
          event.preventDefault()
          setOpen(false)
        }
        return
      }
      event.preventDefault()
      if (!open && kind !== "listbox") setOpen(true)
      else if (activeData) chooseData(activeData)
      else if (active) choose(active)
      return
    }
    if (event.key === "Home" || event.key === "End") {
      if (input && !open) return
      event.preventDefault()
      setOpen(true)
      api.move(event.key === "Home" ? "first" : "last", event)
    } else if (!input && isTypeaheadKey(event)) {
      const currentData = dataItems
      const enabled = currentData ? undefined : available()
      const idx = search(
        event.key,
        currentData
          ? (typeaheadLabels ??= currentData.map((i) => (i.disabled ? "" : i.label)))
          : enabled!.map(label),
        currentData
          ? highlightedKey !== null
            ? (dataIndex.get(highlightedKey) ?? -1)
            : -1
          : active
            ? enabled!.indexOf(active)
            : -1,
      )
      if (idx < 0) return
      event.preventDefault()
      if (currentData) {
        const match = currentData[idx]!
        if (kind === "select" && !open) chooseData(match)
        else api.highlight(match.value, { event })
      } else if (kind === "select" && !open) {
        choose(enabled![idx]!)
      } else {
        api.highlight(key(enabled![idx]!), { event })
      }
    } else if (kind === "listbox") {
      const orientation =
        element.getAttribute("orientation") === "horizontal" ? "horizontal" : "vertical"
      const step = selectionArrowStep(event.key, orientation, focusTarget)
      if (step) {
        event.preventDefault()
        api.move(step, event)
      } else if (event.key === "PageUp" || event.key === "PageDown") {
        api.keydown(event)
      }
    } else if (!open && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
      event.preventDefault()
      setOpen(true)
      if (!event.altKey && highlighted() === null) {
        api.move(event.key === "ArrowDown" ? "first" : "last", event)
      }
    } else if (["ArrowDown", "ArrowUp", "PageUp", "PageDown"].includes(event.key)) {
      setOpen(true)
      api.keydown(event)
    }
  }

  focusTarget.addEventListener("keydown", keydown, { signal })

  const dataItemFrom = (event: Event) => {
    const optionValue = dataView.optionValueFromEvent(event)
    return optionValue !== undefined ? getDataItem(optionValue) : undefined
  }
  list.addEventListener(
    "pointerdown",
    (event) => {
      if (
        dataItems !== undefined &&
        kind !== "listbox" &&
        dataView.optionValueFromEvent(event) !== undefined
      ) {
        event.preventDefault()
      }
    },
    { signal },
  )
  list.addEventListener(
    "click",
    (event) => {
      if (dataItems === undefined || event.defaultPrevented || (kind !== "listbox" && !open)) return
      const item = dataItemFrom(event)
      if (item) chooseData(item)
    },
    { signal },
  )
  list.addEventListener(
    "pointermove",
    (event) => {
      if (dataItems === undefined || disabled() || (kind !== "listbox" && !open)) return
      const item = dataItemFrom(event)
      if (item && !item.disabled && highlighted() !== item.value) {
        api.highlight(item.value, { event })
      }
    },
    { signal },
  )

  element.addEventListener(
    "click",
    (event) => {
      if (dataItems !== undefined) return
      const item = itemFrom(event)
      if (item && !event.defaultPrevented && (kind === "listbox" || open)) choose(item)
    },
    { signal },
  )
  element.addEventListener(
    "pointermove",
    (event) => {
      if (dataItems !== undefined) return
      const item = itemFrom(event)
      if (
        item &&
        (kind === "listbox" || open) &&
        !disabled() &&
        !item.hasAttribute("disabled") &&
        !filteredOut(item)
      )
        api.highlight(key(item), { event })
    },
    { signal },
  )

  if (kind !== "listbox") {
    trigger.addEventListener(
      "click",
      () => {
        // Safari and macOS WebKit don't focus a button on click, so the keys
        // would go to <body> after a mouse open. Move focus to the element
        // that handles them (#308).
        if (!disabled()) focusTarget.focus({ preventScroll: true })
        setOpen(!open)
      },
      { signal },
    )
    focusTarget.setAttribute("aria-expanded", "false")
    content.hidden = true
  }
  if (input) {
    input.addEventListener("click", () => setOpen(true), { signal })
    input.addEventListener(
      "input",
      () => {
        if (disabled()) return
        if (freeText) {
          if (selected.length > 0) setSelected([])
          textDraft = true
          onDraft?.(input.value)
          render()
        }
        onInput?.(input.value)
        const queryLower = input.value.toLocaleLowerCase()
        if (dataItems !== undefined) {
          activeQuery = input.value
          if (!open) setOpen(true, false, true)
          else syncVisibleDataView()
          let match: NaosCollectionItem | undefined
          for (const item of visibleDataItems()) {
            if (item.disabled) continue
            match ??= item
            let lower = lowerLabels.get(item)
            if (lower === undefined) lowerLabels.set(item, (lower = item.label.toLocaleLowerCase()))
            if (lower.startsWith(queryLower)) {
              match = item
              break
            }
          }
          api.highlight(match?.value ?? null)
          return
        }
        setOpen(true)
        if (kind === "combobox") {
          activeQuery = input.value
          renderedLightState = -1
        }
        const enabled = available()
        const match =
          enabled.find((item) => label(item).toLocaleLowerCase().startsWith(queryLower)) ??
          (dataFilter !== false && hasQuery() ? enabled[0] : undefined)
        api.highlight(match ? key(match) : null)
        render()
      },
      { signal },
    )
  }

  const unsubscribe = navigation.subscribe(render)
  applyDataSync(options)

  return {
    reset(values: string[]) {
      const changed =
        values.length !== selected.length ||
        values.some((value, index) => selected[index] !== value)
      if (changed) {
        setSelected(values)
        onValue(values)
      }
      textDraft = false
      writeInput(shownLabel())
      choosing = true
      setOpen(false)
      choosing = false
      api.highlight(null)
      if (dataItems !== undefined) {
        render()
        syncLabelsAfterRefresh()
      } else {
        refreshLightDom()
      }
    },
    syncData(next: DataCollectionSync) {
      applyDataSync(next)
    },
    syncDisabled(blocked: boolean) {
      groupDisabled = blocked
      if (blocked) setOpen(false)
      render()
    },
    destroy() {
      listeners.abort()
      ensureLightDomObserver(false)
      stopLayer?.()
      stopPosition?.()
      unsubscribe()
      dataView.destroy()
      releaseLightDomBindings()
      navigation.destroy()
      search.reset()
    },
  }
}
