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

/** Returned up the whole traversal once it meets a cycle. */
const CYCLE = Symbol("cycle")

/**
 * Returns `value`, which the result takes over from `next` as is, or `CYCLE`
 * when it leads back to an ancestor: the result holds a copy of that ancestor,
 * so the reference would point out of the result.
 */
function takeNext(value: unknown, nextAncestors: readonly object[]): unknown {
  if (value === null || typeof value !== "object") {
    return value
  }
  const seen = new Set<object>([value])
  // Sets iterate over entries added during the loop.
  for (const node of seen) {
    if (nextAncestors.includes(node)) {
      return CYCLE
    }
    if (!isPlainArray(node) && !isPlainObject(node)) {
      continue
    }
    for (const child of Object.values(node)) {
      if (child !== null && typeof child === "object") {
        seen.add(child)
      }
    }
  }
  return value
}

function replaceEqualDeepInner(
  prev: unknown,
  next: unknown,
  prevAncestors: object[],
  nextAncestors: object[],
): unknown {
  if (Object.is(prev, next)) {
    return prev
  }
  const shared =
    prev === null || next === null || typeof prev !== "object" || typeof next !== "object"
      ? next
      : replaceEqualDeepObject(prev, next, prevAncestors, nextAncestors)
  return shared === next ? takeNext(next, nextAncestors) : shared
}

/** Returns `prev`, `next`, a partially shared copy, or `CYCLE`. */
function replaceEqualDeepObject(
  prev: object,
  next: object,
  prevAncestors: object[],
  nextAncestors: object[],
): unknown {
  if (prevAncestors.includes(prev) || nextAncestors.includes(next)) {
    return CYCLE
  }

  const prevIsArray = isPlainArray(prev)
  const nextIsArray = isPlainArray(next)
  if (prevIsArray !== nextIsArray) {
    return next
  }

  if (!prevIsArray) {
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
  const shared = prevIsArray
    ? shareArray(prev as unknown[], next as unknown[], prevAncestors, nextAncestors)
    : shareRecord(
        prev as Record<string, unknown>,
        next as Record<string, unknown>,
        prevAncestors,
        nextAncestors,
      )
  prevAncestors.pop()
  nextAncestors.pop()
  return shared
}

/** What a list item is known by across two versions of its list. */
function itemKey(item: unknown): string | number | bigint | undefined {
  if (item === null || typeof item !== "object") return undefined
  const { id, _id, key } = item as { id?: unknown; _id?: unknown; key?: unknown }
  const known = id ?? _id ?? key
  return typeof known === "string" || typeof known === "number" || typeof known === "bigint"
    ? known
    : undefined
}

function itemsByKey(items: readonly unknown[]): Map<unknown, unknown> {
  const byKey = new Map<unknown, unknown>()
  for (const item of items) {
    const key = itemKey(item)
    if (key !== undefined && !byKey.has(key)) byKey.set(key, item)
  }
  return byKey
}

/**
 * Compares each item with the one at the same place, or with the one that has
 * the same key when the list has moved. The key only picks what to compare
 * with, so a wrong or repeated one costs sharing but never correctness.
 */
function shareArray(
  prev: readonly unknown[],
  next: readonly unknown[],
  prevAncestors: object[],
  nextAncestors: object[],
): unknown {
  // Created at the first item that differs.
  let copy: unknown[] | undefined
  const copyUpTo = (count: number) => {
    const items = prev.slice(0, count)
    items.length = next.length
    return items
  }
  let byKey: Map<unknown, unknown> | undefined

  for (let i = 0; i < next.length; i += 1) {
    const nextItem = next[i]
    const nextHas = nextItem !== undefined || Object.hasOwn(next, i)
    const placeHas = Object.hasOwn(prev, i)
    let prevHas = placeHas
    let prevItem = prev[i]

    const key = itemKey(nextItem)
    if (key !== undefined && key !== itemKey(prevItem)) {
      // Items after the old end are new unless one before them has moved.
      if (i < prev.length) byKey ??= itemsByKey(prev)
      prevHas = byKey?.has(key) === true
      prevItem = byKey?.get(key)
    }

    let shared: unknown
    if (nextHas) {
      shared = prevHas
        ? replaceEqualDeepInner(prevItem, nextItem, prevAncestors, nextAncestors)
        : takeNext(nextItem, nextAncestors)
      if (shared === CYCLE) return CYCLE
    }

    if (!copy) {
      if (nextHas === placeHas && Object.is(shared, prev[i])) continue
      copy = copyUpTo(i)
    }
    if (nextHas) copy[i] = shared
  }

  if (copy) return copy
  return prev.length === next.length ? prev : copyUpTo(next.length)
}

function shareRecord(
  prev: Record<string, unknown>,
  next: Record<string, unknown>,
  prevAncestors: object[],
  nextAncestors: object[],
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
      ? replaceEqualDeepInner(prev[key], next[key], prevAncestors, nextAncestors)
      : takeNext(next[key], nextAncestors)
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
 * refetches and push subscription updates. Array items that have an `id`,
 * `_id` or `key` also keep it when the array gains, loses or moves items.
 *
 * Non-plain objects (`Date`, `RegExp`, `Map`, `Set`, `ArrayBuffer`, typed
 * arrays, class instances, objects with symbol properties) are taken from
 * `next` as is. When the traversal meets a cycle, nothing is shared and the
 * call returns `next` itself, so cyclic references stay intact.
 */
export function replaceEqualDeep<T>(prev: unknown, next: T): T {
  if (Object.is(prev, next)) {
    return prev as T
  }
  if (prev === null || next === null || typeof prev !== "object" || typeof next !== "object") {
    return next
  }
  const shared = replaceEqualDeepObject(prev, next, [], [])
  return shared === CYCLE ? next : (shared as T)
}
