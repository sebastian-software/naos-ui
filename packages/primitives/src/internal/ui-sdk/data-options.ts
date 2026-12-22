import { reconcileKeyedNodes } from "@naos-ui/runtime/internal"
import type { NaosVirtualDriver, NaosVirtualLayout } from "@naos-ui/virtual"

type NaosVirtualModule = typeof import("@naos-ui/virtual")

// `@naos-ui/virtual` is only needed once a list sets `virtual`, so it loads on
// demand and stays out of the element's own bundle (#455).
let virtualModule: NaosVirtualModule | undefined
let virtualModuleLoad: Promise<NaosVirtualModule> | undefined

/** Loads (once) the virtual driver; exported so tests can warm it up. */
export function loadVirtualModule(): Promise<NaosVirtualModule> {
  virtualModuleLoad ??= import("@naos-ui/virtual").then(
    (loaded) => (virtualModule = loaded),
    (error: unknown) => {
      // A failed chunk load can succeed later, so the next render tries again.
      virtualModuleLoad = undefined
      throw error
    },
  )
  return virtualModuleLoad
}

export type NaosCollectionItem = {
  readonly value: string
  readonly label: string
  readonly description?: string
  readonly disabled?: boolean
  readonly keywords?: readonly string[]
  readonly group?: string
}

export type NaosPrimitiveVirtualOptions = {
  readonly size?: number
  readonly estimate?: number
  readonly overscan?: number
}

export type NaosRenderItem<T extends NaosCollectionItem = NaosCollectionItem> = {
  /** Bivariant so narrower item subtypes (`(item: MyItem) => Node`) assign to element `renderItem` props. */
  bivarianceHack(item: T): Node | string
}["bivarianceHack"]

export type DataOptionState = {
  readonly blocked: boolean
  readonly checked: boolean
  readonly highlighted: boolean
}

export type DataOptionViewConfig = {
  readonly list: HTMLElement
  readonly getOptionId: (value: string) => string
  readonly getHighlightedValue: () => string | null
  readonly getState: (item: NaosCollectionItem) => DataOptionState
  readonly onNearEnd: (loadedCount: number) => void
  /** Called once rows render after the virtual driver finished loading. */
  readonly onVirtualReady?: () => void
}

type RowRecord = {
  node: HTMLDivElement
  item?: NaosCollectionItem
  fn?: NaosRenderItem
  size: number
  pos: number
  id: string
  state: number
  label?: HTMLSpanElement
  description?: HTMLSpanElement
}

const DEFAULT_ROW_SIZE = 36
const DEFAULT_OVERSCAN = 4
const MAX_RECYCLED_ROWS = 64

export function setChangedAttribute(element: Element, name: string, value: string): void {
  if (element.getAttribute(name) !== value) element.setAttribute(name, value)
}

export function syncOptionAttrs(
  node: Element,
  checked: boolean,
  highlighted: boolean,
  blocked: boolean,
  diff = 7,
): void {
  if (diff & 1) {
    setChangedAttribute(node, "aria-selected", String(checked))
    setChangedAttribute(node, "data-state", checked ? "checked" : "unchecked")
  }
  if (diff & 2) node.toggleAttribute("data-highlighted", highlighted)
  if (diff & 4) {
    node.toggleAttribute("data-disabled", blocked)
    if (blocked) setChangedAttribute(node, "aria-disabled", "true")
    else node.removeAttribute("aria-disabled")
  }
}

export function indexCollectionItems(items: readonly NaosCollectionItem[]): Map<string, number> {
  const map = new Map<string, number>()
  for (let i = 0; i < items.length; i += 1) {
    const val = items[i]!.value
    if (!map.has(val)) map.set(val, i)
  }
  return map
}

function virtualConfigKey(virtual: boolean | NaosPrimitiveVirtualOptions | undefined): string {
  if (!virtual) return ""
  const overscan = resolveOverscan(virtual)
  return virtual !== true && virtual.estimate !== undefined
    ? `m:${virtual.estimate}:${overscan}`
    : `f:${virtual === true ? DEFAULT_ROW_SIZE : (virtual.size ?? DEFAULT_ROW_SIZE)}:${overscan}`
}

function createVirtualLayout(
  { fixedLayout, measuredLayout }: NaosVirtualModule,
  virtual: true | NaosPrimitiveVirtualOptions,
): NaosVirtualLayout {
  if (virtual === true) return fixedLayout(DEFAULT_ROW_SIZE)
  if (virtual.estimate !== undefined) return measuredLayout(virtual.estimate)
  return fixedLayout(virtual.size ?? DEFAULT_ROW_SIZE)
}

function resolveOverscan(virtual: boolean | NaosPrimitiveVirtualOptions | undefined): number {
  if (!virtual || virtual === true) return DEFAULT_OVERSCAN
  return virtual.overscan ?? DEFAULT_OVERSCAN
}

function reportLoadError(error: unknown): void {
  if (typeof reportError === "function") reportError(error)
  else console.error(error)
}

export function createPartElement<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  part?: string,
  role?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  if (part) node.setAttribute("part", part)
  if (role) node.setAttribute("role", role)
  return node
}

function updateDefaultOptionContent(record: RowRecord, item: NaosCollectionItem): void {
  let { label, description } = record
  if (!label) {
    label = record.label = createPartElement("span", "option-label")
    record.description = description = undefined
    record.node.replaceChildren(label)
  }
  label.textContent = item.label
  if (item.description) {
    description ??= record.description = createPartElement("span", "option-description")
    description.textContent = item.description
    if (description.parentNode !== record.node) record.node.append(description)
  } else if (description?.parentNode === record.node) {
    description.remove()
  }
}

export function createDataOptionView({
  list,
  getOptionId,
  getHighlightedValue,
  getState,
  onNearEnd,
  onVirtualReady,
}: DataOptionViewConfig) {
  const container = createPartElement("div", "", "presentation")
  container.setAttribute("data-naos-data-list", "")

  const statusNode = createPartElement("div", "status", "status")
  statusNode.hidden = true

  const slot = list.querySelector<HTMLSlotElement>('slot[name="item"]')

  let items: readonly NaosCollectionItem[] = []
  let virtualIndices: Map<string, number> | undefined
  let renderItem: NaosRenderItem | undefined
  let virtual: boolean | NaosPrimitiveVirtualOptions | undefined
  let currentVirtualKey = ""
  let loading = false
  let hasMore = false
  let emptyText = ""
  let loadingText: string | undefined
  let mounted = false
  let destroyed = false

  let driver: NaosVirtualDriver | undefined
  let driverAbort: AbortController | undefined
  let isMeasured = false
  let records = new Map<string, RowRecord>()
  const recycledRows: RowRecord[] = []
  let order: Node[] | undefined = []
  let spacers: HTMLElement[] = []
  let spacerCount = 0
  let flushScheduled = false
  let lastNotifiedEndCount = -1
  // A scroll request made while the virtual driver was still loading.
  let pendingScrollIndex: number | undefined
  let lastHighlighted: string | null | undefined
  let lastStateKey: number | undefined

  function mountDom(): void {
    if (mounted) return
    mounted = true
    if (slot) slot.hidden = true
    list.append(container, statusNode)
  }

  function unmountDom(): void {
    pendingScrollIndex = lastHighlighted = lastStateKey = undefined
    if (!mounted) return
    mounted = false
    destroyDriver()
    records.clear()
    recycledRows.length = 0
    order = []
    container.replaceChildren()
    container.remove()
    statusNode.remove()
    list.removeAttribute("data-virtual")
    list.removeAttribute("aria-busy")
    if (slot) slot.hidden = false
  }

  function destroyDriver(): void {
    driverAbort?.abort()
    driverAbort = undefined
    driver?.destroy()
    driver = undefined
    isMeasured = false
    currentVirtualKey = ""
    spacers = []
    spacerCount = 0
  }

  /** `false` while the virtual driver this list asks for is still loading. */
  function ensureDriver(): boolean {
    list.toggleAttribute("data-virtual", !!virtual)
    const nextKey = virtualConfigKey(virtual)
    if (nextKey === currentVirtualKey) return true
    destroyDriver()
    if (!virtual) return true
    const loaded = virtualModule
    if (!loaded) {
      loadVirtualModule().then(() => {
        if (destroyed || !mounted) return
        renderNow()
        onVirtualReady?.()
      }, reportLoadError)
      return false
    }
    currentVirtualKey = nextKey

    const layout = createVirtualLayout(loaded, virtual)
    isMeasured = !!layout.measured
    driverAbort = new AbortController()
    driver = loaded.containerDriver(container, {
      layout,
      scroller: "parent",
      overscan: resolveOverscan(virtual),
      signal: driverAbort.signal,
      onRange: scheduleRender,
    })
    return true
  }

  function applyRowState(record: RowRecord, item: NaosCollectionItem): boolean {
    const { checked, highlighted, blocked } = getState(item)
    const next = (checked ? 1 : 0) | (highlighted ? 2 : 0) | (blocked ? 4 : 0)
    const diff = record.state < 0 ? 7 : record.state ^ next
    if (diff) {
      syncOptionAttrs(record.node, checked, highlighted, blocked, diff)
      record.state = next
    }
    return highlighted
  }

  function buildOrUpdateRow(
    item: NaosCollectionItem,
    index: number,
    totalCount: number,
  ): RowRecord {
    let record = records.get(item.value)
    if (!record) {
      record = !renderItem ? recycledRows.pop() : undefined
      if (!record) {
        const node = createPartElement("div", "option", "option")
        node.setAttribute("data-value", item.value)
        record = { node, size: -1, pos: -1, id: "", state: -1 }
      }
    }

    if (record.item && record.item.value !== item.value) {
      record.node.setAttribute("data-value", item.value)
    }

    const optionId = getOptionId(item.value)
    if (record.id !== optionId) record.node.id = record.id = optionId

    if (record.item !== item || record.fn !== renderItem) {
      if (renderItem) {
        record.label = record.description = undefined
        record.node.replaceChildren(renderItem(item))
      } else {
        updateDefaultOptionContent(record, item)
      }
      record.item = item
      record.fn = renderItem
    }

    if (driver) {
      if (record.size !== totalCount) {
        record.node.setAttribute("aria-setsize", String((record.size = totalCount)))
      }
      if (record.pos !== index) {
        record.node.setAttribute("aria-posinset", String((record.pos = index) + 1))
      }
    } else if (record.size !== -1) {
      record.size = record.pos = -1
      record.node.removeAttribute("aria-setsize")
      record.node.removeAttribute("aria-posinset")
    }

    applyRowState(record, item)
    return record
  }

  function syncStatus(): void {
    const text = loading ? (loadingText ?? "Loading…") : items.length === 0 ? emptyText : ""
    if (loading) list.setAttribute("aria-busy", "true")
    else list.removeAttribute("aria-busy")
    statusNode.textContent = text
    statusNode.hidden = !loading && !text
  }

  function maybeNotifyNearEnd(totalCount: number): void {
    if (
      driver &&
      hasMore &&
      !loading &&
      totalCount > 0 &&
      driver.end >= totalCount - resolveOverscan(virtual) &&
      lastNotifiedEndCount !== totalCount
    ) {
      lastNotifiedEndCount = totalCount
      queueMicrotask(() => {
        if (!destroyed && hasMore && !loading) onNearEnd(totalCount)
      })
    }
  }

  function renderNow(): void {
    flushScheduled = false
    if (destroyed || !mounted) return

    syncStatus()
    // Rows wait for the virtual driver, so a long list never renders in full.
    if (!ensureDriver()) return

    const totalCount = items.length
    const prevRecords = records
    const nextRecords = new Map<string, RowRecord>()
    const nodes: Node[] = []
    let retained = 0
    let retainedSpacers = 0
    let nextSpacerCount = 0

    const addRow = (i: number) => {
      const item = items[i]
      if (!item) return
      if (prevRecords.has(item.value)) retained += 1
      const record = buildOrUpdateRow(item, i, totalCount)
      if (isMeasured) driver!.observeRow(record.node, i)
      nextRecords.set(item.value, record)
      nodes.push(record.node)
    }

    if (driver) {
      driver.setLength(totalCount)
      const highlighted = getHighlightedValue()
      const index = highlighted === null ? undefined : virtualIndices?.get(highlighted)
      // Keep the highlighted option in the DOM without widening the visible
      // window. It stays while the list is disabled too, so re-enabling finds
      // it for aria-activedescendant without waiting for another render.
      const segments = driver.segments(
        index !== undefined && items[index]?.value === highlighted ? [index] : undefined,
      )
      const prevSpacerCount = spacerCount
      for (const segment of segments) {
        if (segment.kind === "spacer") {
          const prev = spacers[nextSpacerCount]
          const spacer = virtualModule!.syncSpacer(container, prev, segment.size)
          spacers[nextSpacerCount] = spacer
          if (nextSpacerCount < prevSpacerCount && spacer === prev) {
            retainedSpacers += 1
          }
          nextSpacerCount += 1
          nodes.push(spacer)
          continue
        }
        for (let i = segment.start; i < segment.end; i += 1) addRow(i)
      }
      spacerCount = nextSpacerCount
      maybeNotifyNearEnd(totalCount)
    } else {
      for (let i = 0; i < totalCount; i += 1) addRow(i)
    }

    records = nextRecords
    if (nextRecords.size + nextSpacerCount === nodes.length) {
      reconcileKeyedNodes(container, nodes, order, retained + retainedSpacers)
      order = nodes
    } else {
      reconcileKeyedNodes(container, nodes)
      order = undefined
    }

    // Reclaim leaving default rows only after reconciliation detaches them,
    // so retained/pinned rows keep their DOM identity and focus.
    for (const [key, stale] of prevRecords) {
      if (nextRecords.get(key) !== stale) {
        if (isMeasured) driver?.unobserveRow(stale.node)
        if (!renderItem && stale.label && recycledRows.length < MAX_RECYCLED_ROWS) {
          recycledRows.push(stale)
        }
      }
    }

    lastHighlighted = getHighlightedValue()

    // A scroll requested while the driver loaded needs its length and
    // spacers in place first, so it runs after this first render.
    const pending = pendingScrollIndex
    pendingScrollIndex = undefined
    if (driver && pending !== undefined && pending < totalCount) {
      driver.scrollToIndex(pending, { align: "nearest" })
      renderNow()
    }
  }

  function scheduleRender(): void {
    if (flushScheduled || destroyed || !mounted) return
    flushScheduled = true
    queueMicrotask(() => {
      if (flushScheduled) renderNow()
    })
  }

  return {
    update(
      next: {
        items: readonly NaosCollectionItem[] | undefined
        virtual?: boolean | NaosPrimitiveVirtualOptions
        indices?: Map<string, number>
        loading?: boolean
        hasMore?: boolean
        renderItem?: NaosRenderItem
        emptyText?: string
        loadingText?: string
      },
      measure = false,
    ): void {
      if (destroyed) return
      if (next.items === undefined) {
        items = []
        virtualIndices = undefined
        lastNotifiedEndCount = -1
        unmountDom()
        return
      }
      const itemsChanged = next.items !== items
      const virtualChanged = virtualConfigKey(next.virtual) !== currentVirtualKey
      const needsRender =
        !mounted ||
        itemsChanged ||
        next.renderItem !== renderItem ||
        virtualChanged ||
        !!(next.virtual && !driver)
      if (next.items.length !== items.length) {
        lastNotifiedEndCount = -1
      }
      if (!next.virtual) {
        virtualIndices = undefined
      } else if (next.indices) {
        virtualIndices = next.indices
      } else if (!virtualIndices || itemsChanged) {
        // First match wins, like the highlight lookup in options.ts.
        virtualIndices = indexCollectionItems(next.items)
      }
      if (next.renderItem && next.renderItem !== renderItem) recycledRows.length = 0
      items = next.items
      virtual = next.virtual
      loading = !!next.loading
      hasMore = !!next.hasMore
      renderItem = next.renderItem
      emptyText = next.emptyText ?? ""
      loadingText = next.loadingText
      mountDom()
      let shouldRender = needsRender
      if (measure && driver && !virtualChanged) {
        const { start, end } = driver
        driver.measure()
        if (driver.start !== start || driver.end !== end) shouldRender = true
      }
      if (shouldRender) renderNow()
      else {
        syncStatus()
        maybeNotifyNearEnd(items.length)
      }
    },
    syncStates(stateKey?: number): HTMLDivElement | undefined {
      if (!mounted) return undefined
      const nextHighlighted = getHighlightedValue()
      if (stateKey === undefined || stateKey !== lastStateKey) {
        let active: HTMLDivElement | undefined
        for (const record of records.values()) {
          if (record.item && applyRowState(record, record.item)) active = record.node
        }
        lastHighlighted = nextHighlighted
        lastStateKey = stateKey
        return active
      }
      if (lastHighlighted !== nextHighlighted) {
        const prev = lastHighlighted != null ? records.get(lastHighlighted) : undefined
        if (prev?.item) applyRowState(prev, prev.item)
        lastHighlighted = nextHighlighted
      }
      const next = nextHighlighted !== null ? records.get(nextHighlighted) : undefined
      return next?.item && applyRowState(next, next.item) ? next.node : undefined
    },
    scrollToIndex(index: number): boolean {
      if (!mounted || index < 0 || index >= items.length) return false
      const item = items[index]
      if (driver) {
        const wasMounted = item !== undefined && records.has(item.value)
        const { start, end } = driver
        driver.scrollToIndex(index, { align: "nearest" })
        if (!wasMounted) {
          renderNow()
          return true
        }
        if (driver.start !== start || driver.end !== end) scheduleRender()
      } else if (virtual) {
        pendingScrollIndex = index
      } else {
        records.get(item?.value ?? "")?.node.scrollIntoView?.({ block: "nearest" })
      }
      return false
    },
    optionValueFromEvent(event: Event): string | undefined {
      if (!mounted) return undefined
      for (const target of event.composedPath()) {
        if (
          target instanceof HTMLElement &&
          target.getAttribute("role") === "option" &&
          container.contains(target)
        ) {
          return target.getAttribute("data-value") ?? undefined
        }
      }
      return undefined
    },
    destroy(): void {
      if (destroyed) return
      destroyed = true
      unmountDom()
    },
  }
}
