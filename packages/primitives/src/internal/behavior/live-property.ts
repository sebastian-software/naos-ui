export type LivePropertyAccess = {
  get(): unknown
  set(value: unknown): void
}

/** The runtime reads the live names of a class here, on its prototype. */
const LIVE = /* @__PURE__ */ Symbol.for("naos.live")

const protoMaps = new WeakMap<object, Map<string, WeakMap<object, LivePropertyAccess>>>()

function getInstanceMap(proto: object, name: string): WeakMap<object, LivePropertyAccess> {
  let byName = protoMaps.get(proto)
  if (!byName) protoMaps.set(proto, (byName = new Map()))
  let instances = byName.get(name)
  if (instances) return instances

  instances = new WeakMap()
  byName.set(name, instances)

  let origDesc: PropertyDescriptor | undefined
  for (let current: object | null = proto; current && !origDesc;) {
    origDesc = Object.getOwnPropertyDescriptor(current, name)
    current = Object.getPrototypeOf(current) as object | null
  }

  // An own set: a subclass must not add its names to the one it inherits.
  if (!Object.hasOwn(proto, LIVE)) {
    Object.defineProperty(proto, LIVE, { value: new Set<string>() })
  }
  ;(proto as { [LIVE]: Set<string> })[LIVE].add(name)

  Object.defineProperty(proto, name, {
    configurable: true,
    enumerable: origDesc?.enumerable ?? true,
    get(this: object) {
      const live = instances.get(this)
      return live ? live.get() : origDesc?.get?.call(this)
    },
    set(this: object, value: unknown) {
      const live = instances.get(this)
      if (live) live.set(value)
      else origDesc?.set?.call(this, value)
    },
  })

  return instances
}

/**
 * Makes `element[name]` read and write the component's live state instead of
 * its initial-only prop (#301). The attribute keeps supplying the initial
 * value. Install it from `onConnected`. Later connections keep the first
 * accessor, so read anything per-connection inside `get` and `set`.
 *
 * The accessor is installed once on `Object.getPrototypeOf(element)` and
 * dispatches per instance through a `WeakMap` so host instances stay
 * monomorphic (#542). Unregistered instances delegate to the original
 * prototype descriptor.
 *
 * Writes behave like a native control's: they update the state without a
 * change event, so the component should not report changes that happen while
 * `set` runs.
 */
export function installLiveProperty(
  element: HTMLElement,
  name: string,
  access: LivePropertyAccess,
) {
  const proto = Object.getPrototypeOf(element) as object | null
  if (!proto) return
  const instances = getInstanceMap(proto, name)
  if (instances.has(element)) return
  // A value assigned before the element upgraded sits on the instance and
  // would hide the prototype accessor.
  const record = element as unknown as Record<string, unknown>
  const hadOwn = Object.hasOwn(element, name)
  const pending = hadOwn ? record[name] : undefined
  if (hadOwn) delete record[name]
  instances.set(element, access)
  if (hadOwn) access.set(pending)
}
