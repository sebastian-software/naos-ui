/**
 * Returns true when `value` is a plain object (`Object.prototype`, `null`, or
 * another realm's `Object.prototype`), excluding class instances and built-ins
 * such as `Date`, `RegExp`, `Map`, `Set`, `ArrayBuffer`, and typed arrays.
 */
export function isPlainObject(value: object): boolean {
  const prototype = Object.getPrototypeOf(value) as object | null
  if (prototype === null || prototype === Object.prototype) {
    return true
  }
  // Plain objects from another realm have that realm's Object.prototype.
  return (
    Object.getPrototypeOf(prototype) === null &&
    Object.prototype.hasOwnProperty.call(prototype, "hasOwnProperty")
  )
}

function isPlainArray(value: object): value is readonly unknown[] {
  if (!Array.isArray(value)) {
    return false
  }
  const prototype = Object.getPrototypeOf(value) as object | null
  if (prototype === Array.prototype) {
    return true
  }
  if (prototype === null) {
    return false
  }
  const protoProto = Object.getPrototypeOf(prototype) as object | null
  return (
    protoProto !== null &&
    Object.getPrototypeOf(protoProto) === null &&
    Object.prototype.hasOwnProperty.call(protoProto, "hasOwnProperty")
  )
}

function setOwnProperty(target: Record<string, unknown>, key: string, value: unknown): void {
  if (key === "__proto__") {
    Object.defineProperty(target, key, {
      configurable: true,
      enumerable: true,
      value,
      writable: true,
    })
  } else {
    target[key] = value
  }
}

/** Whether an array has properties besides its items, such as a RegExp match. */
function hasNamedProperties(items: readonly unknown[]): boolean {
  // Names come after the indexes.
  const last = Object.keys(items).at(-1)
  if (last === undefined) return false
  const index = Number(last) >>> 0
  return index >= items.length || String(index) !== last
}

/** Returned up the whole traversal once it meets a cycle. */
const CYCLE = Symbol("cycle")

type Traversal = {
  prevAncestors: object[]
  nextAncestors: object[]
  /** Objects that don't lead to any of these ancestors, and all they lead to. */
  taken: Set<object>
  /** Inside a list item that was found at another place. */
  hasMoved: boolean
}

/**
 * Returns `value`, which the result takes over from `next` as is, or `CYCLE`
 * when it leads back to an ancestor: the result holds a copy or the old version
 * of that ancestor, so the reference would point to the wrong one.
 */
function takeNext(value: unknown, traversal: Traversal): unknown {
  const { prevAncestors, nextAncestors, taken } = traversal
  const nodes: object[] = []
  /** Queues an object, unless it was before. Returns `false` for an ancestor. */
  const visit = (node: unknown): boolean => {
    if (node === null || typeof node !== "object" || taken.has(node)) return true
    if (nextAncestors.includes(node) || prevAncestors.includes(node)) return false
    taken.add(node)
    nodes.push(node)
    return true
  }
  if (!visit(value)) return CYCLE
  // The loop also gets to the ones added meanwhile.
  for (const node of nodes) {
    if (!isPlainArray(node) && !isPlainObject(node)) continue
    for (const child of Object.values(node)) {
      if (!visit(child)) return CYCLE
    }
  }
  return value
}

function replaceEqualDeepInner(prev: unknown, next: unknown, traversal: Traversal): unknown {
  if (Object.is(prev, next)) {
    // Items that moved are new in that place, so what they lead to is checked.
    return traversal.hasMoved ? takeNext(next, traversal) : next
  }
  const shared =
    prev === null || next === null || typeof prev !== "object" || typeof next !== "object"
      ? next
      : replaceEqualDeepObject(prev, next, traversal)
  return shared === next ? takeNext(next, traversal) : shared
}

/** Returns `prev`, `next`, a partially shared copy, or `CYCLE`. */
function replaceEqualDeepObject(prev: object, next: object, traversal: Traversal): unknown {
  const { prevAncestors, nextAncestors, taken } = traversal
  if (prevAncestors.includes(prev) || nextAncestors.includes(next)) {
    return CYCLE
  }

  const prevIsArray = isPlainArray(prev)
  const nextIsArray = isPlainArray(next)
  if (prevIsArray !== nextIsArray) {
    return next
  }

  if (prevIsArray) {
    if (hasNamedProperties(next as unknown[])) {
      return next
    }
  } else {
    if (!isPlainObject(prev) || !isPlainObject(next)) {
      return next
    }
    // Preserve null-prototype vs Object.prototype distinction.
    if (Object.getPrototypeOf(prev) !== Object.getPrototypeOf(next)) {
      return next
    }
  }

  if (
    Object.getOwnPropertySymbols(prev).length > 0 ||
    Object.getOwnPropertySymbols(next).length > 0
  ) {
    return next
  }

  prevAncestors.push(prev)
  nextAncestors.push(next)
  // Taken over somewhere else before, so other taken objects may lead to it.
  if (taken.has(next) || taken.has(prev)) traversal.taken = new Set()
  const shared = prevIsArray
    ? shareArray(prev, next as unknown[], traversal)
    : shareRecord(prev as Record<string, unknown>, next as Record<string, unknown>, traversal)
  prevAncestors.pop()
  nextAncestors.pop()
  traversal.taken = taken
  return shared
}

type ItemKey = string | number | bigint

/** What a list item is known by across two versions of its list. */
function itemKey(item: unknown): ItemKey | undefined {
  if (item === null || typeof item !== "object" || !isPlainObject(item)) return undefined
  const { id } = item as { id?: unknown }
  if (isItemKey(id)) return id
  const { _id } = item as { _id?: unknown }
  if (isItemKey(_id)) return _id
  const { key } = item as { key?: unknown }
  return isItemKey(key) ? key : undefined
}

function isItemKey(value: unknown): value is ItemKey {
  const type = typeof value
  return type === "string" || type === "bigint" || (type === "number" && !Number.isNaN(value))
}

/**
 * Compares each item with the one at the same place if both have the same key
 * or none, and otherwise with the one that has its key somewhere else in the
 * old list. The key only picks what to compare with, so a wrong or repeated one
 * costs sharing but never correctness. No old item is compared twice, so long
 * lists take linear time.
 */
function shareArray(
  prev: readonly unknown[],
  next: readonly unknown[],
  traversal: Traversal,
): unknown {
  // Created at the first item that differs.
  let copy: unknown[] | undefined
  const copyUpTo = (count: number) => {
    // Not with `prev.slice()`, which asks `prev` for the class of the new array.
    const items: unknown[] = []
    items.length = next.length
    for (let i = 0; i < count; i += 1) {
      const item = prev[i]
      if (item !== undefined || Object.hasOwn(prev, i)) items[i] = item
    }
    return items
  }

  // The old items that aren't at their place in the new list, by key. Created
  // at the first one: appending to a list leaves everything in place.
  let isInPlace = true
  let places: Map<ItemKey, number> | undefined
  const findPlace = (item: unknown, index: number): number | undefined => {
    const key = itemKey(item)
    if (!places || key === undefined) {
      if (index >= prev.length) {
        if (isInPlace) return undefined
      } else if (itemKey(prev[index]) === key) {
        return index
      }
      isInPlace = false
      if (key === undefined) return undefined
      places = new Map()
      for (let i = 0; i < prev.length; i += 1) {
        if (Object.is(prev[i], next[i])) continue
        const prevKey = itemKey(prev[i])
        if (prevKey === undefined || places.has(prevKey)) continue
        if (i < index && prevKey === itemKey(next[i])) continue
        places.set(prevKey, i)
      }
    }
    const place = places.get(key)
    if (place !== undefined) places.delete(key)
    return place
  }

  const { hasMoved } = traversal
  for (let i = 0; i < next.length; i += 1) {
    const nextItem = next[i]
    const nextHas = nextItem !== undefined || Object.hasOwn(next, i)
    const prevHas = Object.hasOwn(prev, i)
    let shared: unknown = nextItem

    if (nextHas && prevHas && Object.is(nextItem, prev[i])) {
      shared = replaceEqualDeepInner(prev[i], nextItem, traversal)
    } else if (nextHas) {
      const place = findPlace(nextItem, i)
      traversal.hasMoved = hasMoved || place !== i
      shared =
        place === undefined
          ? takeNext(nextItem, traversal)
          : replaceEqualDeepInner(prev[place], nextItem, traversal)
      traversal.hasMoved = hasMoved
    } else if (prevHas) {
      isInPlace = false
    }
    if (shared === CYCLE) return CYCLE

    if (!copy) {
      if (nextHas === prevHas && Object.is(shared, prev[i])) continue
      copy = copyUpTo(i)
    }
    if (nextHas) copy[i] = shared
  }

  if (copy) return copy
  return prev.length === next.length && !hasNamedProperties(prev) ? prev : copyUpTo(next.length)
}

function shareRecord(
  prev: Record<string, unknown>,
  next: Record<string, unknown>,
  traversal: Traversal,
): unknown {
  const keys = Object.keys(next)
  // Created at the first value that differs.
  let copy: Record<string, unknown> | undefined
  const copyUpTo = (count: number) => {
    const record: Record<string, unknown> =
      Object.getPrototypeOf(next) === null ? Object.create(null) : {}
    for (let i = 0; i < count; i += 1) setOwnProperty(record, keys[i]!, prev[keys[i]!])
    return record
  }

  for (let i = 0; i < keys.length; i += 1) {
    const key = keys[i]!
    const prevHas = Object.hasOwn(prev, key)
    const shared = prevHas
      ? replaceEqualDeepInner(prev[key], next[key], traversal)
      : takeNext(next[key], traversal)
    if (shared === CYCLE) return CYCLE
    if (!copy) {
      if (prevHas && Object.is(shared, prev[key])) continue
      copy = copyUpTo(i)
    }
    setOwnProperty(copy, key, shared)
  }

  if (copy) return copy
  return Object.keys(prev).length === keys.length ? prev : copyUpTo(keys.length)
}

/**
 * Structurally shares unchanged subtrees between `prev` and `next` so deeply
 * equal plain objects and arrays preserve referential identity across
 * refetches and push subscription updates. Objects in an array
 * that have an `id`, `_id` or `key` (a string, number or bigint) also keep it
 * when the array gains, loses or moves items, as long as no other object in
 * the array has the same one.
 *
 * Non-plain objects (`Date`, `RegExp`, `Map`, `Set`, `ArrayBuffer`, typed
 * arrays, class instances, objects with symbol properties, arrays with named
 * properties) are taken from `next` as is. A value that refers back to an object
 * around it can't be shared: the call then returns `next` itself. Objects that
 * are the same one at the same place in both are kept without looking inside.
 */
export function replaceEqualDeep<T>(prev: unknown, next: T): T {
  if (Object.is(prev, next)) {
    return prev as T
  }
  if (prev === null || next === null || typeof prev !== "object" || typeof next !== "object") {
    return next
  }
  const shared = replaceEqualDeepObject(prev, next, {
    nextAncestors: [],
    prevAncestors: [],
    taken: new Set(),
    hasMoved: false,
  })
  return shared === CYCLE ? next : (shared as T)
}
