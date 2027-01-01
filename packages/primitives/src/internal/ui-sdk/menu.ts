import {
  createListbox,
  createTypeahead,
  definePrimitive,
  isTypeaheadKey,
  position,
} from "@ui-sdk/core"
import { touchesItems } from "../behavior/item-mutations.js"
import {
  closeDescendantLayers,
  hasFocusInside,
  isInsideClosingAncestor,
  registerOverlayLayer,
} from "../behavior/layer-stack.js"
import { shouldRestoreFocusAfterOutsidePress } from "../behavior/overlay.js"
import {
  clearPointPosition,
  hideTopLayerPopover,
  positionAtPoint,
  showTopLayerPopover,
  supportsCssAnchorPositioning,
  syncTopLayerFallback,
} from "../behavior/top-layer.js"
import { primitiveId } from "./id.js"

const menuNavigation = definePrimitive({
  name: "naos-menu-navigation",
  state: () => ({ highlighted: null as string | null }),
  api: (context) => createListbox(context, { key: "highlighted", focus: "virtual" }),
  slots: () => ({}),
})

type Options = {
  element: HTMLElement
  root: ParentNode
  context: boolean
  initialOpen: boolean
  onOpen(open: boolean): void
  onSelect(value: string): void
}

export function bindMenu({ element, root, context, initialOpen, onOpen, onSelect }: Options) {
  const trigger = root.querySelector<HTMLElement>("[part~='trigger']")!
  const content = root.querySelector<HTMLElement>("[part~='content']")!
  const positioner = root.querySelector<HTMLElement>("[part~='positioner']")!
  const navigation = menuNavigation({ id: primitiveId("menu") })
  const search = createTypeahead()
  const abort = new AbortController()
  const signal = abort.signal
  let items: HTMLElement[] = []
  // Most menus of a page never open, so their items are prepared for the first
  // opening or click.
  let isPrepared = false
  let releases: VoidFunction[] = []
  let open = false
  let stopLayer: VoidFunction | undefined
  let layerAbort: AbortController | undefined
  let insidePress: Event | null = null
  let stopPosition: VoidFunction | undefined
  let focusTimer: ReturnType<typeof setTimeout> | undefined
  syncTopLayerFallback(positioner)
  const disabled = () => element.hasAttribute("disabled")
  const text = (item: HTMLElement) => item.getAttribute("label") || item.textContent?.trim() || ""
  // An item without a `value` is keyed and reported by its label (#348).
  const key = (item: HTMLElement) => item.getAttribute("value") ?? text(item)
  const label = (item: HTMLElement) => text(item) || key(item)
  const type = (item: HTMLElement) => item.getAttribute("type")
  const enabled = () => items.filter((item) => !item.hasAttribute("disabled"))
  // Items whose state was last written for, so a highlight move only touches
  // the items it changes (#348).
  let rendered: HTMLElement[] = []
  let renderedBlocked: boolean | undefined
  let renderedHighlight: string | null = null
  const paint = (item: HTMLElement, highlighted: string | null) => {
    const blocked = disabled() || item.hasAttribute("disabled")
    item.toggleAttribute("data-disabled", blocked)
    if (blocked) item.setAttribute("aria-disabled", "true")
    else item.removeAttribute("aria-disabled")
    const active = highlighted !== null && highlighted === key(item)
    item.toggleAttribute("data-highlighted", active)
    item.setAttribute("data-state", active ? "highlighted" : "idle")
  }
  const render = () => {
    const highlighted = navigation.get().highlighted
    const active = items.find((item) => key(item) === highlighted)
    if (active) content.setAttribute("aria-activedescendant", active.id)
    else content.removeAttribute("aria-activedescendant")
    if ("ariaActiveDescendantElement" in content)
      content.ariaActiveDescendantElement = active ?? null
    if (rendered !== items || renderedBlocked !== disabled()) {
      for (const item of items) paint(item, highlighted)
    } else if (renderedHighlight !== highlighted) {
      for (const item of items) {
        const itemKey = key(item)
        if (itemKey === renderedHighlight || itemKey === highlighted) paint(item, highlighted)
      }
    }
    rendered = items
    renderedBlocked = disabled()
    renderedHighlight = highlighted
  }
  const refresh = (changes: MutationRecord[] = []) => {
    const list = Array.from(
      element.querySelectorAll<HTMLElement>(":scope > naos-menu-item"),
    ).filter((item) => key(item) !== "")
    const itemSet = new Set(list)
    // A newly checked or regrouped radio wins its group; initial markup uses
    // the first checked item in document order.
    const preferred = new Map<string, HTMLElement>()
    for (const change of changes) {
      const candidates =
        change.type === "childList"
          ? Array.from(change.addedNodes).filter(
              (node): node is HTMLElement => node instanceof HTMLElement,
            )
          : change.target instanceof HTMLElement
            ? [change.target]
            : []
      for (const candidate of candidates) {
        if (
          itemSet.has(candidate) &&
          type(candidate) === "radio" &&
          candidate.hasAttribute("checked")
        )
          preferred.set(candidate.getAttribute("name") ?? "", candidate)
      }
    }
    const chosen = new Map(preferred)
    for (const item of list) {
      if (type(item) !== "radio" || !item.hasAttribute("checked")) continue
      const name = item.getAttribute("name") ?? ""
      if (!chosen.has(name)) chosen.set(name, item)
      else if (chosen.get(name) !== item) item.removeAttribute("checked")
    }
    if (!isPrepared) return
    releases.forEach((release) => release())
    items = list
    releases = items.map((item) => {
      item.slot = "item"
      const itemType = type(item)
      item.setAttribute(
        "role",
        itemType === "checkbox" || itemType === "radio" ? `menuitem${itemType}` : "menuitem",
      )
      if (itemType === "checkbox" || itemType === "radio")
        item.setAttribute("aria-checked", String(item.hasAttribute("checked")))
      else item.removeAttribute("aria-checked")
      item.tabIndex = -1
      const option = {
        key: key(item),
        props: { value: key(item), label: label(item), disabled: item.hasAttribute("disabled") },
      }
      if (!item.id) item.id = navigation.api.attrs(navigation.get(), option).id
      return navigation.api.bind(item, option)
    })
    content.setAttribute(
      "aria-label",
      element.getAttribute("label") || (context ? "Context menu" : "Actions"),
    )
    render()
  }
  const prepare = () => {
    if (isPrepared) return
    // A radio checked just before wins its group, so that comes first.
    applyChanges(observer.takeRecords())
    isPrepared = true
    refresh()
  }
  /**
   * `true` returns focus to the trigger; `"unclaimed"` (outside press) only
   * when nothing else took focus once the press settles (#298).
   */
  function setOpen(
    next: boolean,
    restore: boolean | "unclaimed" = false,
    notify = true,
    point?: { x: number; y: number },
  ) {
    if (next === open || (next && disabled())) return
    if (next) {
      if (isInsideClosingAncestor(element)) return
      prepare()
      if (!showTopLayerPopover(positioner, trigger)) return
      open = true
      content.hidden = false
      if (!context) trigger.setAttribute("aria-expanded", "true")
      stopLayer?.()
      layerAbort?.abort()
      stopPosition?.()
      stopLayer = undefined
      stopPosition = undefined
      insidePress = null
      layerAbort = new AbortController()
      element.addEventListener(
        "pointerdown",
        (event) => {
          insidePress = event
        },
        { signal: layerAbort.signal },
      )
      stopLayer = registerOverlayLayer({
        element,
        surface: positioner,
        doc: element.ownerDocument,
        modal: false,
        dismissOnOutsidePress: true,
        containsPress: (event) =>
          event === insidePress ||
          event.composedPath().includes(element) ||
          event.composedPath().includes(trigger),
        onDismiss: (reason) => setOpen(false, reason === "outside-press" ? "unclaimed" : true),
        onAncestorClose: () => setOpen(false, false, true),
      })
      if (point) {
        positionAtPoint(positioner, point)
      } else {
        clearPointPosition(positioner)
        if (!supportsCssAnchorPositioning()) {
          stopPosition = position(trigger, positioner, { side: "bottom", align: "start" })
        }
      }
    } else {
      open = false
      content.hidden = true
      if (!context) trigger.setAttribute("aria-expanded", "false")
      stopLayer?.()
      layerAbort?.abort()
      stopPosition?.()
      stopLayer = undefined
      layerAbort = undefined
      stopPosition = undefined
      insidePress = null
      closeDescendantLayers(element)
      hideTopLayerPopover(positioner)
      clearPointPosition(positioner)
      navigation.api.highlight(null)
      if (restore) {
        if (restore === true) trigger.focus()
        clearTimeout(focusTimer)
        focusTimer = setTimeout(() => {
          if (!trigger.isConnected || open) return
          if (restore === "unclaimed" && !shouldRestoreFocusAfterOutsidePress(element)) return
          trigger.focus()
        }, 0)
      }
    }
    // A close or focus listener may have switched it back by now.
    if (notify && open === next) onOpen(next)
  }
  function choose(item: HTMLElement) {
    if (disabled() || item.hasAttribute("disabled")) return
    const value = key(item)
    const itemType = type(item)
    if (itemType === "checkbox" || itemType === "radio") {
      if (itemType === "radio" && item.hasAttribute("checked")) return
      const checked = itemType === "radio" || !item.hasAttribute("checked")
      if (itemType === "radio") {
        const name = item.getAttribute("name") ?? ""
        for (const peer of items) {
          if (peer !== item && type(peer) === "radio" && (peer.getAttribute("name") ?? "") === name)
            peer.removeAttribute("checked")
        }
      }
      item.toggleAttribute("checked", checked)
      // Update ARIA synchronously, before listeners inspect the new state.
      for (const peer of items) {
        if (type(peer) === "checkbox" || type(peer) === "radio")
          peer.setAttribute("aria-checked", String(peer.hasAttribute("checked")))
      }
      item.dispatchEvent(
        new CustomEvent("naos-checked-change", {
          bubbles: true,
          composed: true,
          detail: { value, checked },
        }),
      )
      return
    }
    setOpen(false, true)
    onSelect(value)
  }
  function keydown(event: KeyboardEvent) {
    if (disabled() || event.defaultPrevented || event.isComposing) return
    const active = items.find((item) => key(item) === navigation.get().highlighted)
    if (context && (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10"))) {
      event.preventDefault()
      setOpen(true)
      content.focus()
      return
    }
    if (context && !open) return
    if (event.key === "Escape" && open) {
      event.preventDefault()
      setOpen(false, true)
      return
    }
    if (event.key === "Tab" && open) {
      setOpen(false)
      return
    }
    if (event.key === "Enter" || (event.key === " " && !search.active())) {
      event.preventDefault()
      if (!open) {
        setOpen(true)
        content.focus()
        navigation.api.move("first", event)
      } else if (active) choose(active)
      return
    }
    if (event.key === "Home" || event.key === "End") {
      event.preventDefault()
      setOpen(true)
      content.focus()
      navigation.api.move(event.key === "Home" ? "first" : "last", event)
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault()
      setOpen(true)
      content.focus()
      navigation.api.move(event.key === "ArrowDown" ? 1 : -1, event)
    } else if (isTypeaheadKey(event) && open) {
      const candidates = enabled()
      const index = search(
        event.key,
        candidates.map(label),
        candidates.findIndex((item) => item === active),
      )
      if (index >= 0) {
        event.preventDefault()
        navigation.api.highlight(key(candidates[index]!), { event })
      }
    }
  }
  content.id = navigation.id + "-content"
  if (context) {
    trigger.setAttribute("data-scope", "menu")
    trigger.setAttribute("data-part", "context-trigger")
    // A context menu's trigger is a plain region, not a button. ARIA doesn't
    // allow popup attributes on a generic element (#347).
  } else {
    trigger.setAttribute("aria-haspopup", "menu")
    trigger.setAttribute("aria-expanded", "false")
    trigger.setAttribute("aria-controls", content.id)
  }
  content.setAttribute("role", "menu")
  content.tabIndex = -1
  content.hidden = true
  trigger.addEventListener("keydown", keydown, { signal })
  content.addEventListener("keydown", keydown, { signal })
  if (context) {
    trigger.addEventListener(
      "pointerdown",
      (event) => {
        if (event.button === 0 && !event.defaultPrevented) setOpen(false)
      },
      { signal },
    )
    trigger.addEventListener(
      "contextmenu",
      (event) => {
        if (!disabled()) {
          event.preventDefault()
          // Native right-clicks commonly have detail=0. The button and coordinates
          // identify the pointer independently of a click count.
          const point =
            event.button === 2 || event.clientX !== 0 || event.clientY !== 0
              ? { x: event.clientX, y: event.clientY }
              : undefined
          if (open && point) {
            stopPosition?.()
            stopPosition = undefined
            positionAtPoint(positioner, point)
          } else {
            setOpen(true, false, true, point)
          }
          content.focus()
        }
      },
      { signal },
    )
  } else
    trigger.addEventListener(
      "click",
      () => {
        setOpen(!open)
        if (open) content.focus()
      },
      { signal },
    )
  element.addEventListener(
    "click",
    (event) => {
      const item = itemFromEvent(event)
      if (item) choose(item)
    },
    { signal },
  )
  element.addEventListener(
    "pointermove",
    (event) => {
      if (!open || disabled()) return
      const item = itemFromEvent(event)
      if (item && !item.hasAttribute("disabled")) navigation.api.highlight(key(item), { event })
    },
    { signal },
  )
  /** The item an event came from. The path is read once, not once per item (#348). */
  function itemFromEvent(event: Event) {
    const path = new Set(event.composedPath())
    if (
      !isPrepared &&
      [...element.children].some((child) => child.localName === "naos-menu-item" && path.has(child))
    ) {
      prepare()
    }
    return items.find((candidate) => path.has(candidate))
  }
  const syncAriaLabel = () => {
    content.setAttribute(
      "aria-label",
      element.getAttribute("label") || (context ? "Context menu" : "Actions"),
    )
  }
  const unsubscribe = navigation.subscribe(render)
  refresh()
  const applyChanges = (changes: MutationRecord[]) => {
    if (touchesItems(changes, "naos-menu-item")) {
      refresh(changes)
      return
    }
    if (
      changes.some(
        (record) =>
          record.type === "attributes" &&
          record.target === element &&
          record.attributeName === "label",
      )
    ) {
      syncAriaLabel()
    }
  }
  const observer = new MutationObserver(applyChanges)
  observer.observe(element, {
    attributes: true,
    attributeFilter: ["value", "disabled", "label", "type", "name", "checked"],
    childList: true,
    subtree: true,
  })
  if (initialOpen) setOpen(true, false, false)
  return {
    /** Current actual open state after initialization or updates. */
    isOpen() {
      return open
    },
    /** Opens or closes without reporting it, for an `.open` write; returns the result. */
    setOpen(next: boolean) {
      const returnFocus = open && !next && hasFocusInside(element, content)
      setOpen(next, false, false)
      if (returnFocus && !open) trigger.focus()
      return open
    },
    syncDisabled(blocked: boolean) {
      if (blocked) setOpen(false)
      render()
    },
    destroy() {
      clearTimeout(focusTimer)
      abort.abort()
      layerAbort?.abort()
      observer.disconnect()
      stopLayer?.()
      stopPosition?.()
      closeDescendantLayers(element)
      hideTopLayerPopover(positioner)
      clearPointPosition(positioner)
      releases.forEach((release) => release())
      unsubscribe()
      search.reset()
      navigation.destroy()
    },
  }
}
