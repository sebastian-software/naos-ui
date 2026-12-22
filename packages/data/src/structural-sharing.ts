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

function replaceEqualDeepInner(
  prev: unknown,
  next: unknown,
  prevAncestors: Set<object>,
  nextAncestors: Set<object>,
): unknown {
  if (Object.is(prev, next)) {
    return prev
  }
  if (prev === null || next === null || typeof prev !== "object" || typeof next !== "object") {
    return next
  }
  return replaceEqualDeepObject(prev, next, prevAncestors, nextAncestors)
}

function replaceEqualDeepObject(
  prev: object,
  next: object,
  prevAncestors: Set<object>,
  nextAncestors: Set<object>,
): unknown {
  if (prevAncestors.has(prev) || nextAncestors.has(next)) {
    return next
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

  prevAncestors.add(prev)
  nextAncestors.add(next)
  try {
    if (prevIsArray) {
      const prevArray = prev as readonly unknown[]
      const nextArray = next as readonly unknown[]
      const nextLength = nextArray.length
      const copy: unknown[] = []
      copy.length = nextLength
      let equalItems = 0

      for (let i = 0; i < nextLength; i += 1) {
        const prevHas = Object.prototype.hasOwnProperty.call(prevArray, i)
        const nextHas = Object.prototype.hasOwnProperty.call(nextArray, i)
        if (prevHas && nextHas) {
          const prevItem = prevArray[i]
          const shared = replaceEqualDeepInner(prevItem, nextArray[i], prevAncestors, nextAncestors)
          copy[i] = shared
          if (Object.is(shared, prevItem)) {
            equalItems += 1
          }
        } else if (!prevHas && !nextHas) {
          equalItems += 1
        } else if (nextHas) {
          copy[i] = nextArray[i]
        }
      }

      return prevArray.length === nextLength && equalItems === nextLength ? prev : copy
    }

    const prevRecord = prev as Record<string, unknown>
    const nextRecord = next as Record<string, unknown>
    const prevKeys = Object.keys(prevRecord)
    const nextKeys = Object.keys(nextRecord)
    const copy: Record<string, unknown> =
      Object.getPrototypeOf(next) === null ? Object.create(null) : {}
    let equalItems = 0

    for (let i = 0; i < nextKeys.length; i += 1) {
      const key = nextKeys[i]!
      if (Object.prototype.hasOwnProperty.call(prevRecord, key)) {
        const prevValue = prevRecord[key]
        const shared = replaceEqualDeepInner(
          prevValue,
          nextRecord[key],
          prevAncestors,
          nextAncestors,
        )
        setOwnProperty(copy, key, shared)
        if (Object.is(shared, prevValue)) {
          equalItems += 1
        }
      } else {
        setOwnProperty(copy, key, nextRecord[key])
      }
    }

    return prevKeys.length === nextKeys.length && equalItems === prevKeys.length ? prev : copy
  } finally {
    prevAncestors.delete(prev)
    nextAncestors.delete(next)
  }
}

/**
 * Structurally shares unchanged subtrees between `prev` and `next` so deeply
 * equal plain objects and arrays preserve referential identity across
 * refetches and push subscription updates.
 *
 * Non-plain objects (`Date`, `RegExp`, `Map`, `Set`, `ArrayBuffer`, typed
 * arrays, class instances, objects with symbol properties) and cyclic
 * references bail out cleanly and return `next`.
 */
export function replaceEqualDeep<T>(prev: unknown, next: T): T {
  if (Object.is(prev, next)) {
    return prev as T
  }
  if (prev === null || next === null || typeof prev !== "object" || typeof next !== "object") {
    return next
  }
  return replaceEqualDeepObject(prev, next, new Set(), new Set()) as T
}
