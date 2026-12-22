import { installLiveProperty } from "../behavior/live-property.js"

type BooleanAccessor = { (): boolean; set(value: boolean): void }
type Service = {
  set(value: boolean, event?: Event): boolean
  destroy(): void
}
type Options = {
  element: HTMLElement
  property: "checked" | "pressed"
  active: BooleanAccessor
  flush(): void
  onChange(value: boolean): void
  create(initial: boolean): Service
}

// The reflected attribute supplies the reset default. Once connected, the host
// property exposes live state independently, as the checkbox binding does.
export function createBinaryControlBinding({
  element,
  property,
  active,
  flush,
  onChange,
  create,
}: Options) {
  let service: Service | null = null
  let dirty = false
  let installed = false
  let lastDefault = element.hasAttribute(property)

  function syncService() {
    service?.set(active())
  }
  function setLive(value: boolean, markDirty: boolean) {
    if (markDirty) dirty = true
    active.set(value)
    syncService()
    flush()
  }
  function syncDefault() {
    const next = element.hasAttribute(property)
    if (next !== lastDefault && !dirty) setLive(next, false)
    lastDefault = next
  }
  function installProperty() {
    if (installed) return
    installed = true
    installLiveProperty(element, property, {
      get: () => active(),
      set(value) {
        setLive(Boolean(value), true)
      },
    })
  }
  return {
    connect() {
      installProperty()
      syncDefault()
      service = create(active())
    },
    syncDefault,
    activate(event?: Event) {
      syncDefault()
      const next = !active()
      if (!service?.set(next, event)) return
      dirty = true
      active.set(next)
      flush()
      onChange(next)
    },
    reset() {
      dirty = false
      lastDefault = element.hasAttribute(property)
      active.set(lastDefault)
      syncService()
    },
    disconnect() {
      service?.destroy()
      service = null
    },
  }
}
