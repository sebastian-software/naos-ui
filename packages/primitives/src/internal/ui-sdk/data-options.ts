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
  renderedItem: NaosCollectionItem | undefined
  renderedFn: NaosRenderItem | undefined
  setSize: number
  posInSet: number
  optionId: string
}

const DEFAULT_ROW_SIZE = 36
const DEFAULT_OVERSCAN = 4

function virtualConfigKey(virtual: boolean | NaosPrimitiveVirtualOptions | undefined): string {
  if (!virtual) return "off"
  if (virtual === true) return `fixed:${DEFAULT_ROW_SIZE}:${DEFAULT_OVERSCAN}`
  if (virtual.estimate !== undefined) {
    return `measured:${virtual.estimate}:${virtual.overscan ?? DEFAULT_OVERSCAN}`
  }
  return `fixed:${virtual.size ?? DEFAULT_ROW_SIZE}:${virtual.overscan ?? DEFAULT_OVERSCAN}`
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

function renderDefaultOptionContent(node: HTMLDivElement, item: NaosCollectionItem): void {
  const label = document.createElement("span")
  label.setAttribute("part", "option-label")
  label.textContent = item.label
  if (item.description) {
    const description = document.createElement("span")
    description.setAttribute("part", "option-description")
    description.textContent = item.description
    node.replaceChildren(label, description)
  } else {
    node.replaceChildren(label)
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
  const container = document.createElement("div")
  container.setAttribute("data-naos-data-list", "")
  container.setAttribute("role", "presentation")

  const statusNode = document.createElement("div")
  statusNode.setAttribute("part", "status")
  statusNode.setAttribute("role", "status")
  statusNode.hidden = true

  const slot = list.querySelector<HTMLSlotElement>('slot[name="item"]')

  let items: readonly NaosCollectionItem[] = []
  let virtualIndices: Map<string, number> | undefined
  let renderItem: NaosRenderItem | undefined
  let virtual: boolean | NaosPrimitiveVirtualOptions | undefined
  let currentVirtualKey = "off"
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
  let order: Node[] | undefined = []
  let spacers: HTMLElement[] = []
  let spacerCount = 0
  let flushScheduled = false
  let lastNotifiedEndCount = -1
  // A scroll request made while the virtual driver was still loading.
  let pendingScrollIndex: number | undefined

  function mountDom(): void {
    if (mounted) return
    mounted = true
    if (slot) slot.hidden = true
    list.append(container, statusNode)
  }

  function unmountDom(): void {
    pendingScrollIndex = undefined
    if (!mounted) return
    mounted = false
    destroyDriver()
    records.clear()
    order = []
    spacers = []
    spacerCount = 0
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
    currentVirtualKey = "off"
    spacers = []
    spacerCount = 0
  }

  /** `false` while the virtual driver this list asks for is still loading. */
  function ensureDriver(): boolean {
    list.toggleAttribute("data-virtual", Boolean(virtual))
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
    isMeasured = Boolean(layout.measured)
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

  function applyRowState(record: RowRecord, item: NaosCollectionItem): void {
    const state = getState(item)
    const { node } = record
    node.setAttribute("aria-selected", String(state.checked))
    node.setAttribute("data-state", state.checked ? "checked" : "unchecked")
    node.toggleAttribute("data-highlighted", state.highlighted)
    node.toggleAttribute("data-disabled", state.blocked)
    if (state.blocked) node.setAttribute("aria-disabled", "true")
    else node.removeAttribute("aria-disabled")
  }

  function buildOrUpdateRow(
    item: NaosCollectionItem,
    index: number,
    totalCount: number,
    isVirtual: boolean,
  ): RowRecord {
    let record = records.get(item.value)
    if (!record) {
      const node = document.createElement("div")
      node.setAttribute("part", "option")
      node.setAttribute("role", "option")
      node.setAttribute("data-value", item.value)
      record = {
        node,
        renderedItem: undefined,
        renderedFn: undefined,
        setSize: -1,
        posInSet: -1,
        optionId: "",
      }
    }

    const optionId = getOptionId(item.value)
    if (record.optionId !== optionId) {
      record.optionId = optionId
      record.node.id = optionId
    }

    if (record.renderedItem !== item || record.renderedFn !== renderItem) {
      if (renderItem) {
        record.node.replaceChildren(renderItem(item))
      } else {
        renderDefaultOptionContent(record.node, item)
      }
      record.renderedItem = item
      record.renderedFn = renderItem
    }

    if (isVirtual) {
      if (record.setSize !== totalCount) {
        record.setSize = totalCount
        record.node.setAttribute("aria-setsize", String(totalCount))
      }
      if (record.posInSet !== index) {
        record.posInSet = index
        record.node.setAttribute("aria-posinset", String(index + 1))
      }
    } else if (record.setSize !== -1) {
      record.setSize = -1
      record.posInSet = -1
      record.node.removeAttribute("aria-setsize")
      record.node.removeAttribute("aria-posinset")
    }

    applyRowState(record, item)
    return record
  }

  function syncStatus(): void {
    if (loading) {
      list.setAttribute("aria-busy", "true")
      statusNode.textContent = loadingText ?? "Loading…"
      statusNode.hidden = false
    } else if (items.length === 0 && emptyText) {
      list.removeAttribute("aria-busy")
      statusNode.textContent = emptyText
      statusNode.hidden = false
    } else {
      list.removeAttribute("aria-busy")
      statusNode.textContent = ""
      statusNode.hidden = true
    }
  }

  function renderNow(): void {
    flushScheduled = false
    if (destroyed || !mounted) return

    syncStatus()
    // Rows wait for the virtual driver, so a long list never renders in full.
    if (!ensureDriver()) return

    const totalCount = items.length
    const nextRecords = new Map<string, RowRecord>()
    const nodes: Node[] = []
    let retained = 0
    let retainedSpacers = 0
    let nextSpacerCount = 0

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
        for (let i = segment.start; i < segment.end; i += 1) {
          const item = items[i]
          if (!item) continue
          const existed = records.has(item.value)
          const record = buildOrUpdateRow(item, i, totalCount, true)
          if (existed) retained += 1
          if (isMeasured) driver.observeRow(record.node, i)
          nextRecords.set(item.value, record)
          nodes.push(record.node)
        }
      }
      spacerCount = nextSpacerCount
      if (isMeasured) {
        for (const [key, stale] of records) {
          if (nextRecords.get(key) !== stale) {
            driver.unobserveRow(stale.node)
          }
        }
      }

      if (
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
    } else {
      for (let i = 0; i < totalCount; i += 1) {
        const item = items[i]
        if (!item) continue
        const existed = records.has(item.value)
        const record = buildOrUpdateRow(item, i, totalCount, false)
        if (existed) retained += 1
        nextRecords.set(item.value, record)
        nodes.push(record.node)
      }
    }

    records = nextRecords
    if (nextRecords.size + nextSpacerCount === nodes.length) {
      reconcileKeyedNodes(container, nodes, order, retained + retainedSpacers)
      order = nodes
    } else {
      reconcileKeyedNodes(container, nodes)
      order = undefined
    }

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
    queueMicrotask(renderNow)
  }

  return {
    update(next: {
      items: readonly NaosCollectionItem[] | undefined
      virtual?: boolean | NaosPrimitiveVirtualOptions
      loading?: boolean
      hasMore?: boolean
      renderItem?: NaosRenderItem
      emptyText?: string
      loadingText?: string
    }): void {
      if (destroyed) return
      if (next.items === undefined) {
        items = []
        virtualIndices = undefined
        lastNotifiedEndCount = -1
        unmountDom()
        return
      }
      if (next.items.length !== items.length) {
        lastNotifiedEndCount = -1
      }
      if (!next.virtual) {
        virtualIndices = undefined
      } else if (!virtualIndices || items !== next.items) {
        // First match wins, like the highlight lookup in options.ts.
        virtualIndices = new Map()
        for (const [index, item] of next.items.entries()) {
          if (!virtualIndices.has(item.value)) virtualIndices.set(item.value, index)
        }
      }
      items = next.items
      virtual = next.virtual
      loading = Boolean(next.loading)
      hasMore = Boolean(next.hasMore)
      renderItem = next.renderItem
      emptyText = next.emptyText ?? ""
      loadingText = next.loadingText
      mountDom()
      renderNow()
    },
    measure(): void {
      if (!mounted || destroyed) return
      driver?.measure()
      renderNow()
    },
    syncStates(): HTMLDivElement | undefined {
      if (!mounted) return undefined
      let active: HTMLDivElement | undefined
      for (const record of records.values()) {
        if (!record.renderedItem) continue
        const state = getState(record.renderedItem)
        applyRowState(record, record.renderedItem)
        if (state.highlighted) active = record.node
      }
      return active
    },
    scrollToIndex(index: number): void {
      if (!mounted || index < 0 || index >= items.length) return
      if (driver) {
        driver.scrollToIndex(index, { align: "nearest" })
        renderNow()
      } else if (virtual) {
        pendingScrollIndex = index
      } else {
        const item = items[index]
        const node = item ? records.get(item.value)?.node : undefined
        node?.scrollIntoView?.({ block: "nearest" })
      }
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
