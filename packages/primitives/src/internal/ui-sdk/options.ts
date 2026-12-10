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
  type NaosCollectionItem,
  type NaosPrimitiveVirtualOptions,
  type NaosRenderItem,
} from "./data-options.js"
import { primitiveId } from "./id.js"
import { selectionArrowStep } from "./selection-key.js"

type Kind = "select" | "combobox" | "listbox"

// Marks a light-DOM option the combobox filter hid, so it can be shown again.
const FILTERED = "data-naos-filtered"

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

export function bindOptions({
  element,
  root,
  kind,
  freeText = false,
  value,
  items: initialDataItems,
  virtual: initialVirtual,
  filter: initialFilter,
  loading: initialLoading = false,
  hasMore: initialHasMore = false,
  renderItem: initialRenderItem,
  selectedLabel: initialSelectedLabel = "",
  i18n: initialI18n,
  onValue,
  onLabel,
  onInput,
  onDraft,
  onCommit,
  onOpen,
  onLoadMore,
}: BindOptions) {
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
  let open = false
  let choosing = false
  let textDraft = false
  let stopLayer: VoidFunction | undefined
  let stopPosition: VoidFunction | undefined
  let items: HTMLElement[] = []
  let currentLabel = ""
  let initialRefresh = true
  let groupDisabled = disabledFromHost()

  let dataItems: readonly NaosCollectionItem[] | undefined = initialDataItems
  let dataByValue = new Map<string, NaosCollectionItem>()
  const rememberedLabels = new Map<string, string>()
  let dataVirtual: boolean | NaosPrimitiveVirtualOptions | undefined = initialVirtual
  let dataFilter: NaosCollectionFilter = initialFilter ?? (kind === "combobox" ? "contains" : false)
  let dataLoading = Boolean(initialLoading)
  let dataHasMore = Boolean(initialHasMore)
  let dataRenderItem: NaosRenderItem | undefined = initialRenderItem
  let externalSelectedLabel = initialSelectedLabel
  let i18n = initialI18n
  let activeQuery = ""
  let lastLoadMoreCount = -1
  let observingLightDom = false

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
        onHighlight: (_key, { index }) => {
          if (dataItems !== undefined && index >= 0) {
            dataView.scrollToIndex(index)
            render()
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

  function visibleDataItems(): readonly NaosCollectionItem[] {
    if (dataItems === undefined) return []
    if (kind !== "combobox" || dataFilter === false || activeQuery.trim() === "") {
      return dataItems
    }
    return navigation.api.items() as unknown as readonly NaosCollectionItem[]
  }

  const optionIdFor = (val: string) =>
    navigation.api.attrs(navigation.get(), { key: val, props: { value: val } }).id

  const dataView = createDataOptionView({
    list,
    getOptionId: optionIdFor,
    getHighlightedValue: () => navigation.get().highlighted,
    getState: (item) => {
      const checked = selected.includes(item.value)
      const blocked = disabled() || Boolean(item.disabled)
      const highlighted = !blocked && navigation.get().highlighted === item.value
      return { blocked, checked, highlighted }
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
      return dataByValue.get(first)?.label ?? rememberedLabels.get(first) ?? externalSelectedLabel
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
    return binding !== undefined && !navigation.api.shows(binding.option)
  }
  const available = () =>
    items.filter((item) => !item.hasAttribute("disabled") && !filteredOut(item))
  const availableData = () => visibleDataItems().filter((item) => !item.disabled)
  // Read the path once, not once per item: this runs on every pointermove (#348).
  const itemFrom = (event: Event) => {
    const path = new Set(event.composedPath())
    return items.find((item) => path.has(item))
  }

  const render = () => {
    if (dataItems !== undefined) {
      const active = dataView.syncStates()
      if (Reflect.has(focusTarget, "ariaActiveDescendantElement")) {
        focusTarget.ariaActiveDescendantElement = null
      }
      if (active) {
        focusTarget.setAttribute("aria-activedescendant", active.id)
      } else {
        focusTarget.removeAttribute("aria-activedescendant")
      }
      return
    }

    let active: HTMLElement | undefined
    let shown = 0
    const highlightedKey = navigation.get().highlighted
    for (const item of items) {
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
      const checked = selected.includes(key(item))
      const blocked = disabled() || item.hasAttribute("disabled")
      const highlighted = !hide && !blocked && highlightedKey === key(item)
      if (highlighted) active = item
      // Unchanged attributes aren't rewritten, so a highlight move only
      // mutates the two options it touches (#348).
      setChangedAttribute(item, "aria-selected", String(checked))
      setChangedAttribute(item, "data-state", checked ? "checked" : "unchecked")
      item.toggleAttribute("data-highlighted", highlighted)
      item.toggleAttribute("data-disabled", blocked)
      if (blocked) setChangedAttribute(item, "aria-disabled", "true")
      else item.removeAttribute("aria-disabled")
    }
    syncLightDomStatus(kind === "combobox" && activeQuery.trim() !== "" && shown === 0)
    // The option is authored in light DOM. An ID reference from the shadow root
    // cannot reach it, so prefer the explicit cross-root ARIA reference.
    if (Reflect.has(focusTarget, "ariaActiveDescendantElement")) {
      focusTarget.ariaActiveDescendantElement = active ?? null
    } else if (active) {
      focusTarget.setAttribute("aria-activedescendant", active.id)
    } else {
      focusTarget.removeAttribute("aria-activedescendant")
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
    lightDomStatus?.remove()
    lightDomStatus = undefined
  }

  // The "no matching options" state for light-DOM options. Data items get
  // theirs from the data view.
  let lightDomStatus: HTMLElement | undefined
  function syncLightDomStatus(empty: boolean) {
    if (!empty && !lightDomStatus) return
    if (!lightDomStatus) {
      lightDomStatus = document.createElement("div")
      lightDomStatus.setAttribute("part", "status")
      lightDomStatus.setAttribute("role", "status")
      list.append(lightDomStatus)
    }
    lightDomStatus.hidden = !empty
    lightDomStatus.textContent = empty ? (i18n?.empty ?? "No matching options") : ""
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
      item.setAttribute("role", "option")
      item.setAttribute("data-value", key(item))
      const props = {
        value: key(item),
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
        const option = { key: key(item), props }
        if (!item.id) item.id = navigation.api.attrs(navigation.get(), option).id
        bindings.set(item, { option, release: navigation.api.bind(item, option) })
      }
    }
    const highlighted = navigation.get().highlighted
    if (highlighted !== null && !available().some((item) => key(item) === highlighted)) {
      navigation.api.highlight(null)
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

  function syncVisibleDataView() {
    if (dataItems === undefined) return
    const shown = visibleDataItems()
    dataView.update({
      items: shown,
      virtual: dataVirtual,
      loading: dataLoading,
      hasMore: dataHasMore,
      renderItem: dataRenderItem,
      loadingText: i18n?.loading,
      emptyText:
        kind === "combobox" && activeQuery.trim() !== ""
          ? (i18n?.empty ?? "No matching options")
          : "",
    })
  }

  function applyDataSync(next: DataCollectionSync) {
    const prevLength = dataItems?.length ?? -1
    const wasLoading = dataLoading
    dataItems = next.items
    dataVirtual = next.virtual
    dataFilter = next.filter ?? (kind === "combobox" ? "contains" : false)
    dataLoading = Boolean(next.loading)
    dataHasMore = Boolean(next.hasMore)
    dataRenderItem = next.renderItem
    externalSelectedLabel = next.selectedLabel ?? ""
    i18n = next.i18n

    if (dataItems !== undefined) {
      ensureLightDomObserver(false)
      releaseLightDomBindings()
      dataByValue = new Map()
      for (const item of dataItems) {
        dataByValue.set(item.value, item)
        if (selected.includes(item.value)) {
          rememberedLabels.set(item.value, item.label)
        }
      }
      if (dataItems.length !== prevLength || (wasLoading && !dataLoading)) {
        lastLoadMoreCount = -1
      }
      const highlighted = navigation.get().highlighted
      if (highlighted !== null) {
        const matched = visibleDataItems().find((item) => item.value === highlighted)
        if (!matched || matched.disabled) {
          navigation.api.highlight(null)
        }
      }
      syncVisibleDataView()
      render()
      syncLabelsAfterRefresh()
      return
    }

    dataByValue.clear()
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

  function setOpen(next: boolean, restore = false) {
    if (kind === "listbox" || next === open || (disabled() && next)) return
    open = next
    content.hidden = !next
    focusTarget.setAttribute("aria-expanded", String(next))
    trigger.setAttribute("aria-expanded", String(next))
    stopLayer?.()
    stopPosition?.()
    stopLayer = undefined
    stopPosition = undefined
    if (next) {
      const control = part("control")
      const positioner = part("positioner")
      const anchorWidth = control.getBoundingClientRect().width
      if (anchorWidth > 0) {
        positioner.style.setProperty("--naos-anchor-width", `${anchorWidth}px`)
      }
      if (dataItems !== undefined) {
        syncVisibleDataView()
        dataView.measure()
      }
      const selectedHighlight =
        dataItems !== undefined
          ? (availableData().find((item) => selected.includes(item.value))?.value ?? null)
          : (available()
              .find((item) => selected.includes(key(item)))
              ?.getAttribute("value") ?? null)
      navigation.api.highlight(selectedHighlight)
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
      part("positioner").style.removeProperty("--naos-anchor-width")
      activeQuery = ""
      navigation.api.highlight(null)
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
      selected = selected.includes(next) ? selected.filter((v) => v !== next) : [...selected, next]
      onValue(selected)
    } else if (selected[0] !== next) {
      selected = [next]
      onValue(selected)
    }
    // A naos-change listener may have written another value; show its label.
    writeInput(selected[0] === next ? nextLabel : shownLabel())
    onLabel?.(selectedLabel())
    if (kind === "listbox") navigation.api.highlight(next)
    setOpen(false, true)
    choosing = false
    render()
  }

  function choose(item: HTMLElement) {
    chooseEntry(key(item), label(item), item.hasAttribute("disabled") || filteredOut(item))
  }

  function chooseData(item: NaosCollectionItem) {
    chooseEntry(item.value, item.label, Boolean(item.disabled))
  }

  function keydown(event: KeyboardEvent) {
    if (disabled() || event.isComposing || event.defaultPrevented) return
    if (kind !== "listbox" && event.key === "Tab") {
      setOpen(false)
      return
    }
    const highlightedKey = navigation.get().highlighted
    const activeData = highlightedKey !== null ? dataByValue.get(highlightedKey) : undefined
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
      navigation.api.move(event.key === "Home" ? "first" : "last", event)
    } else if (!input && isTypeaheadKey(event)) {
      if (dataItems !== undefined) {
        const enabled = availableData()
        const idx = search(
          event.key,
          enabled.map((item) => item.label),
          enabled.findIndex((item) => item.value === highlightedKey),
        )
        if (idx < 0) return
        event.preventDefault()
        const match = enabled[idx]!
        if (kind === "select" && !open) chooseData(match)
        else navigation.api.highlight(match.value, { event })
        return
      }
      const enabled = available()
      const idx = search(
        event.key,
        enabled.map(label),
        enabled.findIndex((item) => item === active),
      )
      if (idx < 0) return
      event.preventDefault()
      if (kind === "select" && !open) choose(enabled[idx]!)
      else navigation.api.highlight(key(enabled[idx]!), { event })
    } else if (kind === "listbox") {
      const orientation =
        element.getAttribute("orientation") === "horizontal" ? "horizontal" : "vertical"
      const step = selectionArrowStep(event.key, orientation, focusTarget)
      if (step) {
        event.preventDefault()
        navigation.api.move(step, event)
      } else if (event.key === "PageUp" || event.key === "PageDown") {
        navigation.api.keydown(event)
      }
    } else if (!open && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
      event.preventDefault()
      setOpen(true)
      if (!event.altKey && navigation.get().highlighted === null) {
        navigation.api.move(event.key === "ArrowDown" ? "first" : "last", event)
      }
    } else if (["ArrowDown", "ArrowUp", "PageUp", "PageDown"].includes(event.key)) {
      setOpen(true)
      navigation.api.keydown(event)
    }
  }

  focusTarget.addEventListener("keydown", keydown, { signal })

  list.addEventListener(
    "pointerdown",
    (event) => {
      if (dataItems === undefined || kind === "listbox") return
      if (dataView.optionValueFromEvent(event) !== undefined) {
        event.preventDefault()
      }
    },
    { signal },
  )
  list.addEventListener(
    "click",
    (event) => {
      if (dataItems === undefined || event.defaultPrevented) return
      if (kind !== "listbox" && !open) return
      const optionValue = dataView.optionValueFromEvent(event)
      if (optionValue === undefined) return
      const item = dataByValue.get(optionValue)
      if (item) chooseData(item)
    },
    { signal },
  )
  list.addEventListener(
    "pointermove",
    (event) => {
      if (dataItems === undefined || disabled()) return
      if (kind !== "listbox" && !open) return
      const optionValue = dataView.optionValueFromEvent(event)
      if (optionValue === undefined) return
      const item = dataByValue.get(optionValue)
      if (item && !item.disabled && navigation.get().highlighted !== item.value) {
        navigation.api.highlight(item.value, { event })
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
        navigation.api.highlight(key(item), { event })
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
          selected = []
          textDraft = true
          onDraft?.(input.value)
          render()
        }
        onInput?.(input.value)
        setOpen(true)
        if (dataItems !== undefined) {
          activeQuery = input.value
          syncVisibleDataView()
          const enabled = availableData()
          const match =
            enabled.find((item) =>
              item.label.toLocaleLowerCase().startsWith(input.value.toLocaleLowerCase()),
            ) ?? enabled[0]
          navigation.api.highlight(match ? match.value : null)
          return
        }
        if (kind === "combobox") activeQuery = input.value
        const enabled = available()
        const match =
          enabled.find((item) =>
            label(item).toLocaleLowerCase().startsWith(input.value.toLocaleLowerCase()),
          ) ?? (dataFilter !== false && activeQuery.trim() !== "" ? enabled[0] : undefined)
        navigation.api.highlight(match ? key(match) : null)
        render()
      },
      { signal },
    )
  }

  const unsubscribe = navigation.subscribe(render)
  applyDataSync({
    items: dataItems,
    virtual: dataVirtual,
    loading: dataLoading,
    hasMore: dataHasMore,
    renderItem: dataRenderItem,
    i18n,
  })

  return {
    reset(values: string[]) {
      const changed =
        values.length !== selected.length ||
        values.some((value, index) => selected[index] !== value)
      selected = values
      textDraft = false
      if (changed) onValue(values)
      writeInput(shownLabel())
      choosing = true
      setOpen(false)
      choosing = false
      navigation.api.highlight(null)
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

function setChangedAttribute(element: Element, name: string, value: string) {
  if (element.getAttribute(name) !== value) element.setAttribute(name, value)
}
