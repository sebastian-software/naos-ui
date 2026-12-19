const installed = new WeakMap<object, Set<string>>()

/**
 * Makes `element[name]` read and write the component's live state instead of
 * its initial-only prop (#301), like checkbox and toggle already do for
 * `checked` and `pressed`. The attribute keeps supplying the initial and reset
 * value. Install it from `onConnected`. Later connections keep the first
 * accessor, so read anything per-connection inside `get` and `set`.
 *
 * Writes behave like a native control's: they update the state without a
 * change event, so the component should not report changes that happen while
 * `set` runs.
 */
export function installLiveProperty(
  element: HTMLElement,
  name: string,
  access: { get(): unknown; set(value: unknown): void },
) {
  let names = installed.get(element)
  if (names?.has(name)) return
  if (!names) installed.set(element, (names = new Set()))
  names.add(name)
  // A value assigned before the element upgraded sits on the instance and
  // would hide the accessor.
  const record = element as unknown as Record<string, unknown>
  const hadOwn = Object.hasOwn(element, name)
  const pending = hadOwn ? record[name] : undefined
  if (hadOwn) delete record[name]
  Object.defineProperty(element, name, {
    configurable: true,
    enumerable: true,
    get: () => access.get(),
    set(value: unknown) {
      access.set(value)
    },
  })
  if (hadOwn) access.set(pending)
}
