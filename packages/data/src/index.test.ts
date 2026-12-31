import { runInNewContext } from "node:vm"

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import {
  NaosResourceCache,
  bindResource,
  fetchResource,
  normalizeResourceKey,
  replaceEqualDeep,
  subscriptionResource,
  type NaosResource,
  type NaosResourceMutateOptions,
  type NaosResourceSubscriber,
  type NaosResourceSubscriptionNext,
  type NaosResourceSubscriptionOptions,
} from "./index.js"

describe("resource keys", () => {
  it("treats nullish and false keys as disabled", () => {
    expect(normalizeResourceKey(null)).toEqual({ argument: null, disabled: true, key: undefined })
    expect(normalizeResourceKey(undefined)).toEqual({
      argument: undefined,
      disabled: true,
      key: undefined,
    })
    expect(normalizeResourceKey(false)).toEqual({ argument: false, disabled: true, key: undefined })
  })

  it("normalizes object keys with stable property order", () => {
    expect(normalizeResourceKey({ b: 1, a: ["x", { c: true }] }).key).toBe(
      normalizeResourceKey({ a: ["x", { c: true }], b: 1 }).key,
    )
  })

  it("distinguishes nested dates, strings and structured-key lookalikes", () => {
    const first = new Date("2026-06-18T00:00:00.000Z")
    const equivalent = new Date(first)
    const second = new Date("2026-06-19T00:00:00.000Z")
    const key = normalizeResourceKey(["day", { at: first, other: 1 }]).key!
    expect(key).toBe(normalizeResourceKey(["day", { other: 1, at: equivalent }]).key)
    expect(key).not.toBe(normalizeResourceKey(["day", { at: second, other: 1 }]).key)
    expect(key).not.toBe(normalizeResourceKey(["day", { at: first.toISOString(), other: 1 }]).key)
    expect(normalizeResourceKey([first]).key).not.toBe(normalizeResourceKey([{}]).key)
  })

  it("keys bigints by value, apart from numbers and strings", () => {
    const key = normalizeResourceKey(["tasks", { since: 5n }]).key
    expect(key).toBe(normalizeResourceKey(["tasks", { since: BigInt(5) }]).key)
    expect(key).not.toBe(normalizeResourceKey(["tasks", { since: 6n }]).key)
    expect(key).not.toBe(normalizeResourceKey(["tasks", { since: 5 }]).key)
    expect(key).not.toBe(normalizeResourceKey(["tasks", { since: "5" }]).key)
    expect(key).not.toBe(normalizeResourceKey(["tasks", { since: "5n" }]).key)
    expect(normalizeResourceKey([-1n]).key).not.toBe(normalizeResourceKey([-1]).key)
  })

  it("rejects invalid dates before cache lookup", () => {
    expect(() => normalizeResourceKey([new Date(NaN)])).toThrow(TypeError)
  })

  it("keeps NaN and the infinities apart from null and from each other", () => {
    const keys = [[NaN], [Infinity], [-Infinity], [null]].map(
      (key) => normalizeResourceKey(key).key,
    )
    expect(new Set(keys).size).toBe(4)
    expect(normalizeResourceKey([NaN]).key).toBe(normalizeResourceKey([Number.NaN]).key)
    expect(normalizeResourceKey([null]).key).toBe("~[null]")
  })

  it("keys binary data by its type and contents", () => {
    const key = (value: unknown) => normalizeResourceKey(["u", value]).key
    expect(key(new Uint8Array([1, 2]).buffer)).toBe(key(new Uint8Array([1, 2]).buffer))
    expect(key(new Uint8Array([1, 2]).buffer)).not.toBe(key(new Uint8Array([1, 3]).buffer))
    expect(key(new Uint8Array([1, 2]))).not.toBe(key(new Uint8Array([1, 2]).buffer))
    expect(key(new Uint8Array([1, 2]))).not.toBe(key(new Int8Array([1, 2])))
    // Binary data from another realm (an iframe) keys like local data.
    const foreign = runInNewContext(
      "({ u8: new Uint8Array([255]), i8: new Int8Array([-1]), buffer: new Uint8Array([1, 2]).buffer, view: new DataView(new Uint8Array([1, 2]).buffer) })",
    ) as { u8: Uint8Array; i8: Int8Array; buffer: ArrayBuffer; view: DataView }
    expect(key(foreign.u8)).not.toBe(key(foreign.i8))
    expect(key(foreign.u8)).toBe(key(new Uint8Array([255])))
    expect(key(foreign.i8)).toBe(key(new Int8Array([-1])))
    expect(key(foreign.buffer)).toBe(key(new Uint8Array([1, 2]).buffer))
    expect(key(foreign.view)).toBe(key(new DataView(new Uint8Array([1, 2]).buffer)))
    expect(key(new Uint8Array([9, 1, 2]).subarray(1))).toBe(key(new Uint8Array([1, 2])))
    expect(key(new ArrayBuffer(0))).not.toBe(key({}))
    // A changed prototype doesn't make it a plain object.
    const bare = (byte: number) => Object.setPrototypeOf(new Uint8Array([byte]).buffer, null)
    expect(key(bare(1))).toBe(key(new Uint8Array([1]).buffer))
    expect(key(bare(1))).not.toBe(key(bare(2)))
    // Neither do properties of its own.
    const tagged = (byte: number, extra: object) => Object.assign(bare(byte) as object, extra)
    expect(key(tagged(1, { tag: 1 }))).not.toBe(key(tagged(2, { tag: 1 })))
  })

  it("reads nothing but the keys of an object", () => {
    const strict = new Proxy({ page: 1 } as Record<PropertyKey, unknown>, {
      get(target, name) {
        if (!(name in target)) throw new Error(`Unknown property ${String(name)}`)
        return target[name]
      },
      has() {
        throw new Error("Not expected")
      },
    })
    expect(normalizeResourceKey([strict]).key).toBe('~[{"page":1}]')
  })

  it.each([
    ["Map", new Map([[1, 2]])],
    ["Set", new Set([1])],
    ["URL", new URL("https://example.com/")],
    ["class instance", new (class Point {})()],
  ])("rejects a %s instead of treating it as an empty object", (_name, value) => {
    expect(() => normalizeResourceKey(["u", value])).toThrow(TypeError)
  })

  it("accepts plain objects with a null prototype", () => {
    const record = Object.assign(Object.create(null) as Record<string, unknown>, { a: 1 })
    expect(normalizeResourceKey([record]).key).toBe(normalizeResourceKey([{ a: 1 }]).key)
  })

  it("keeps string keys apart from structured keys that serialize to them", () => {
    expect(normalizeResourceKey("todos").key).toBe("todos")
    expect(normalizeResourceKey('["a"]').key).not.toBe(normalizeResourceKey(["a"]).key)
    expect(normalizeResourceKey('{"a":1}').key).not.toBe(normalizeResourceKey({ a: 1 }).key)
    const date = new Date("2026-06-18T00:00:00.000Z")
    expect(normalizeResourceKey(date as never).key).not.toBe(
      normalizeResourceKey(`Date("${date.toISOString()}")`).key,
    )
  })

  it("passes a normalized structured key through unchanged", () => {
    const key = normalizeResourceKey(["todos", { page: 2 }]).key!
    expect(normalizeResourceKey(key).key).toBe(key)
  })

  it("keeps -0 and array holes apart from 0 and empty arrays", () => {
    expect(normalizeResourceKey([-0]).key).not.toBe(normalizeResourceKey([0]).key)
    expect(normalizeResourceKey({ x: -0 }).key).not.toBe(normalizeResourceKey({ x: 0 }).key)
    expect(normalizeResourceKey(Array.from({ length: 1 }) as unknown[]).key).not.toBe(
      normalizeResourceKey([]).key,
    )
    // oxlint-disable-next-line no-sparse-arrays
    expect(normalizeResourceKey([, 1]).key).toBe(normalizeResourceKey([undefined, 1]).key)
  })

  it("keys binary data by its real type, not a spoofed tag, and checks its symbols", () => {
    const spoofed = new Uint8Array([255])
    Object.defineProperty(spoofed, Symbol.toStringTag, { value: "Int8Array" })
    expect(normalizeResourceKey([spoofed]).key).not.toBe(
      normalizeResourceKey([new Int8Array([-1])]).key,
    )
    const tenant = Symbol("tenant")
    expect(() =>
      normalizeResourceKey([Object.assign(new Uint8Array([1]), { [tenant]: 1 })]),
    ).toThrow(TypeError)
  })

  it("rejects objects and arrays with enumerable symbol-keyed properties", () => {
    const tenant = Symbol("tenant")
    expect(() => normalizeResourceKey([{ [tenant]: 1 }])).toThrow(TypeError)
    expect(() => normalizeResourceKey(Object.assign(["q"], { [tenant]: 1 }))).toThrow(TypeError)
  })

  it("rejects cyclic keys with a TypeError but accepts shared references", () => {
    const cyclic: Record<string, unknown> = { a: 1 }
    cyclic.self = cyclic
    expect(() => normalizeResourceKey([cyclic])).toThrow(TypeError)
    const list: unknown[] = []
    list.push(list)
    expect(() => normalizeResourceKey(list)).toThrow(TypeError)
    const shared = { a: 1 }
    expect(normalizeResourceKey([shared, shared]).key).toBe('~[{"a":1},{"a":1}]')
  })

  it("fetches different dates separately and shares equivalent instances", async () => {
    const cache = new NaosResourceCache()
    const fetcher = vi.fn(([date]: readonly [Date]) => date.toISOString())
    const first = fetchResource([new Date("2026-06-18T00:00:00Z")] as const, fetcher, {
      cache,
      lazy: false,
    })
    const equivalent = fetchResource([new Date("2026-06-18T00:00:00Z")] as const, fetcher, {
      cache,
      lazy: false,
    })
    const second = fetchResource([new Date("2026-06-19T00:00:00Z")] as const, fetcher, {
      cache,
      lazy: false,
    })
    await waitForSnapshot(first, { status: "success", data: "2026-06-18T00:00:00.000Z" })
    await waitForSnapshot(second, { status: "success", data: "2026-06-19T00:00:00.000Z" })
    expect(equivalent.snapshot()).toEqual(first.snapshot())
    expect(fetcher).toHaveBeenCalledTimes(2)
    first.dispose()
    equivalent.dispose()
    second.dispose()
  })
})

describe("optimistic mutation ordering", () => {
  it("returns a rejected promise for a synchronous throw and honors rollback options", async () => {
    const cache = new NaosResourceCache()
    cache.set("key", { status: "success", data: 1 })
    const failure = new Error("synchronous")
    const run = () => {
      throw failure
    }
    const result = cache.mutate<number>("key", run, { optimisticData: 2 })
    expect(cache.snapshot("key")).toEqual({ status: "success", data: 2 })
    await expect(result).rejects.toBe(failure)
    expect(cache.snapshot("key")).toEqual({ status: "success", data: 1 })
    await expect(
      cache.mutate<number>("key", run, { optimisticData: 3, rollbackOnError: false }),
    ).rejects.toBe(failure)
    expect(cache.snapshot("key")).toEqual({ status: "success", data: 3 })
    const decide = vi.fn(() => false)
    await expect(
      cache.mutate<number>("key", run, { optimisticData: 4, rollbackOnError: decide }),
    ).rejects.toBe(failure)
    expect(decide).toHaveBeenCalledWith(failure)
    expect(cache.snapshot("key")).toEqual({ status: "success", data: 4 })
  })

  it("keeps a later committed mutation when an older optimistic mutation rejects", async () => {
    const cache = new NaosResourceCache()
    cache.set("key", { status: "success", data: 1 })
    const listener = vi.fn()
    cache.subscribe("key", listener)
    let reject!: (error: Error) => void
    const older = cache.mutate<number>(
      "key",
      new Promise<number>((_, fail) => {
        reject = fail
      }),
      { optimisticData: 2 },
    )
    await cache.mutate<number>("key", 3)
    listener.mockClear()
    reject(new Error("older failed"))
    await expect(older).rejects.toThrow("older failed")
    expect(cache.snapshot("key")).toEqual({ status: "success", data: 3 })
    expect(listener).not.toHaveBeenCalled()
  })

  it("keeps a later successful optimistic write without cache population", async () => {
    const cache = new NaosResourceCache()
    cache.set("key", { status: "success", data: 1 })
    let reject!: (error: Error) => void
    const older = cache.mutate<number>(
      "key",
      new Promise<number>((_, fail) => {
        reject = fail
      }),
      { optimisticData: 2, populateCache: false },
    )
    await cache.mutate<number>("key", 99, { optimisticData: 3, populateCache: false })
    reject(new Error("older failed"))
    await expect(older).rejects.toThrow("older failed")
    expect(cache.snapshot("key")).toEqual({ status: "success", data: 3 })
  })

  it("retains an older successful result beneath a newer failing optimistic mutation", async () => {
    const cache = new NaosResourceCache()
    cache.set("key", { status: "success", data: 1 })
    let resolveA!: (value: number) => void
    let rejectB!: (error: Error) => void
    const a = cache.mutate<number>(
      "key",
      new Promise<number>((resolve) => {
        resolveA = resolve
      }),
      { optimisticData: 2 },
    )
    const b = cache.mutate<number>(
      "key",
      new Promise<number>((_, reject) => {
        rejectB = reject
      }),
      { optimisticData: 3 },
    )
    resolveA(20)
    await expect(a).resolves.toBe(20)
    expect(cache.snapshot("key")).toEqual({ status: "success", data: 3 })
    rejectB(new Error("b"))
    await expect(b).rejects.toThrow("b")
    expect(cache.snapshot("key")).toEqual({ status: "success", data: 20 })
  })

  it.each(["older-first", "newer-first"])(
    "unwinds overlapping rejected optimistic writes: %s",
    async (order) => {
      const cache = new NaosResourceCache()
      cache.set("key", { status: "success", data: 1 })
      let rejectA!: (error: Error) => void
      let rejectB!: (error: Error) => void
      const a = cache.mutate<number>(
        "key",
        new Promise<number>((_, fail) => {
          rejectA = fail
        }),
        { optimisticData: 2 },
      )
      const b = cache.mutate<number>(
        "key",
        new Promise<number>((_, fail) => {
          rejectB = fail
        }),
        { optimisticData: 3 },
      )
      const doneA = expect(a).rejects.toThrow("a")
      const doneB = expect(b).rejects.toThrow("b")
      if (order === "older-first") {
        rejectA(new Error("a"))
        await doneA
        expect(cache.snapshot("key")).toEqual({ status: "success", data: 3 })
        rejectB(new Error("b"))
        await doneB
      } else {
        rejectB(new Error("b"))
        await doneB
        expect(cache.snapshot("key")).toEqual({ status: "success", data: 2 })
        rejectA(new Error("a"))
        await doneA
      }
      expect(cache.snapshot("key")).toEqual({ status: "success", data: 1 })
    },
  )

  it("preserves an authoritative live subscription update after a rejected mutation", async () => {
    const cache = new NaosResourceCache()
    let update!: (value: number) => void
    const resource = subscriptionResource<number, string>(
      "live",
      (_key, { next }) => {
        update = (value) => next(null, value)
        next(null, 1)
        return () => {}
      },
      { cache },
    )
    let reject!: (error: Error) => void
    const pending = cache.mutate<number>(
      "live",
      new Promise<number>((_, fail) => {
        reject = fail
      }),
      { optimisticData: 2, populateCache: false },
    )
    update(5)
    reject(new Error("failed"))
    await expect(pending).rejects.toThrow("failed")
    expect(resource.snapshot()).toEqual({ status: "success", data: 5 })
    resource.dispose()
  })

  it("rolls back after an in-flight revalidation is aborted", async () => {
    const cache = new NaosResourceCache()
    cache.set("key", { status: "success", data: 1 })
    let reject!: (error: Error) => void
    const mutation = cache.mutate<number>(
      "key",
      new Promise<number>((_, fail) => {
        reject = fail
      }),
      { optimisticData: 2 },
    )
    const fetch = cache.startFetch<number, Error, string>("key", "key", () => new Promise(() => {}))
    expect(cache.snapshot("key")).toMatchObject({ data: 2, fetching: true })
    fetch.release()
    reject(new Error("failed"))
    await expect(mutation).rejects.toThrow("failed")
    expect(cache.snapshot("key")).toEqual({ status: "success", data: 1 })
  })

  it("rolls back after a subscription error without discarding later real updates", async () => {
    const cache = new NaosResourceCache()
    let report!: (error: Error | null, value?: number) => void
    const resource = subscriptionResource<number, string, Error>(
      "key",
      (_key, { next }) => {
        report = next
        next(null, 1)
        return () => {}
      },
      { cache },
    )
    let reject!: (error: Error) => void
    const mutation = cache.mutate<number>(
      "key",
      new Promise<number>((_, fail) => {
        reject = fail
      }),
      { optimisticData: 2 },
    )
    report(new Error("offline"))
    reject(new Error("failed"))
    await expect(mutation).rejects.toThrow("failed")
    expect(resource.snapshot()).toEqual({ status: "success", data: 1 })
    resource.dispose()
  })

  it("cleans up a mutation when its rollback predicate throws", async () => {
    const cache = new NaosResourceCache()
    cache.set("key", { status: "success", data: 1 })
    const predicateError = new Error("rollback predicate failed")
    await expect(
      cache.mutate<number>("key", Promise.reject(new Error("mutation failed")), {
        optimisticData: 2,
        rollbackOnError: () => {
          throw predicateError
        },
      }),
    ).rejects.toBe(predicateError)
    await expect(
      cache.mutate<number>("key", Promise.reject(new Error("later failed")), {
        optimisticData: 3,
      }),
    ).rejects.toThrow("later failed")
    expect(cache.snapshot("key")).toEqual({ status: "success", data: 2 })
  })

  it("keeps the optimistic data and the result when a revalidation started before the mutation", async () => {
    const cache = new NaosResourceCache()
    const responses: Array<(value: string[]) => void> = []
    const todos = fetchResource<string[], string>(
      "todos",
      () =>
        new Promise<string[]>((resolve) => {
          responses.push(resolve)
        }),
      { cache },
    )
    const stop = todos.subscribe(() => {})
    responses.shift()!(["a"])
    await waitForSnapshot(todos, { data: ["a"], status: "success" })

    const revalidation = todos.refetch!()
    let commit!: (value: string[]) => void
    const mutation = todos.mutate!(
      new Promise<string[]>((resolve) => {
        commit = resolve
      }),
      { optimisticData: ["a", "b"] },
    )
    responses.shift()!(["a"])
    await expect(revalidation).resolves.toEqual(["a"])
    expect(todos.snapshot()).toEqual({ data: ["a", "b"], status: "success" })

    commit(["a", "b"])
    await expect(mutation).resolves.toEqual(["a", "b"])
    expect(todos.snapshot()).toEqual({ data: ["a", "b"], status: "success" })
    stop()
    todos.dispose()
  })

  it("ignores a revalidation started before a mutation that has already committed", async () => {
    const cache = new NaosResourceCache()
    cache.set("key", { status: "success", data: 1 })
    let respond!: (value: number) => void
    const fetch = cache.startFetch<number, Error, string>(
      "key",
      "key",
      () =>
        new Promise<number>((resolve) => {
          respond = resolve
        }),
      { staleTime: 0 },
    )
    await expect(cache.mutate<number>("key", Promise.resolve(2))).resolves.toBe(2)
    respond(1)
    await fetch.promise
    expect(cache.snapshot("key")).toEqual({ status: "success", data: 2 })
    fetch.release()
  })

  it("rolls back to the data of a revalidation started before the mutation", async () => {
    const cache = new NaosResourceCache()
    cache.set("key", { status: "success", data: 1 })
    let respond!: (value: number) => void
    const fetch = cache.startFetch<number, Error, string>(
      "key",
      "key",
      () =>
        new Promise<number>((resolve) => {
          respond = resolve
        }),
      { staleTime: 0 },
    )
    let reject!: (error: Error) => void
    const mutation = cache.mutate<number>(
      "key",
      new Promise<number>((_, fail) => {
        reject = fail
      }),
      { optimisticData: 2 },
    )
    respond(5)
    await fetch.promise
    expect(cache.snapshot("key")).toEqual({ status: "success", data: 2 })
    reject(new Error("failed"))
    await expect(mutation).rejects.toThrow("failed")
    expect(cache.snapshot("key")).toEqual({ status: "success", data: 5 })
    fetch.release()
  })

  it("starts a fresh fetch instead of joining one that predates a mutation", async () => {
    const cache = new NaosResourceCache()
    cache.set("key", { status: "success", data: 1 })
    const signals: AbortSignal[] = []
    const responses: Array<(value: number) => void> = []
    const fetcher = (_key: string, { signal }: { signal: AbortSignal }) =>
      new Promise<number>((resolve) => {
        signals.push(signal)
        responses.push(resolve)
      })
    const first = cache.startFetch<number, Error, string>("key", "key", fetcher, {
      staleTime: 0,
    })
    await cache.mutate<number>("key", Promise.resolve(2))
    const second = cache.startFetch<number, Error, string>("key", "key", fetcher, {
      staleTime: 0,
    })
    expect(signals).toHaveLength(2)
    responses[1]!(3)
    await second.promise
    expect(cache.snapshot("key")).toEqual({ status: "success", data: 3 })
    responses[0]!(1)
    await first.promise
    expect(cache.snapshot("key")).toEqual({ status: "success", data: 3 })

    const third = cache.startFetch<number, Error, string>("key", "key", fetcher, {
      staleTime: 0,
    })
    await cache.mutate<number>("key", Promise.resolve(4))
    const fourth = cache.startFetch<number, Error, string>("key", "key", fetcher, {
      staleTime: 0,
    })
    third.release()
    expect(signals[2]!.aborted).toBe(true)
    expect(signals[3]!.aborted).toBe(false)
    fourth.release()
  })

  it("aborts a replaced fetch that still has holders when the key is deleted", async () => {
    const cache = new NaosResourceCache()
    cache.set("key", { status: "success", data: 1 })
    const signals: AbortSignal[] = []
    const fetcher = (_key: string, { signal }: { signal: AbortSignal }) =>
      new Promise<number>(() => {
        signals.push(signal)
      })
    const first = cache.startFetch<number, Error, string>("key", "key", fetcher, {
      staleTime: 0,
    })
    await cache.mutate<number>("key", Promise.resolve(2))
    const second = cache.startFetch<number, Error, string>("key", "key", fetcher, {
      staleTime: 0,
    })
    expect(signals).toHaveLength(2)
    cache.delete("key")
    expect(signals.map((signal) => signal.aborted)).toEqual([true, true])
    first.release()
    second.release()
  })

  it("keeps a later mutation that committed before an earlier one", async () => {
    const cache = new NaosResourceCache()
    cache.set("key", { status: "success", data: 1 })
    let commitA!: (value: number) => void
    let commitB!: (value: number) => void
    const a = cache.mutate<number>(
      "key",
      new Promise<number>((resolve) => {
        commitA = resolve
      }),
      { optimisticData: 10 },
    )
    const b = cache.mutate<number>(
      "key",
      new Promise<number>((resolve) => {
        commitB = resolve
      }),
      { optimisticData: 20 },
    )
    commitB(22)
    await expect(b).resolves.toBe(22)
    commitA(11)
    await expect(a).resolves.toBe(11)
    expect(cache.snapshot("key")).toEqual({ status: "success", data: 22 })
  })

  it("keeps the newest committed result when an older mutation commits last", async () => {
    const cache = new NaosResourceCache()
    cache.set("key", { status: "success", data: 1 })
    const controls: Array<{ resolve: (value: number) => void; reject: (error: Error) => void }> = []
    const start = (optimisticData: number) =>
      cache.mutate<number>(
        "key",
        new Promise<number>((resolve, reject) => {
          controls.push({ resolve, reject })
        }),
        { optimisticData },
      )
    const a = start(10)
    const b = start(20)
    const c = start(30)
    controls[1]!.resolve(22)
    await b
    controls[0]!.resolve(11)
    await a
    controls[2]!.reject(new Error("failed"))
    await expect(c).rejects.toThrow("failed")
    expect(cache.snapshot("key")).toEqual({ status: "success", data: 22 })
  })

  it("writes an older result once the later optimistic mutation rolled back", async () => {
    const cache = new NaosResourceCache()
    cache.set("key", { status: "success", data: 1 })
    let commitA!: (value: number) => void
    let rejectB!: (error: Error) => void
    const a = cache.mutate<number>(
      "key",
      new Promise<number>((resolve) => {
        commitA = resolve
      }),
      { optimisticData: 10 },
    )
    const fetch = cache.startFetch<number, Error, string>("key", "key", async () => 5, {
      staleTime: 0,
    })
    const b = cache.mutate<number>(
      "key",
      new Promise<number>((_, fail) => {
        rejectB = fail
      }),
      { optimisticData: 20 },
    )
    await fetch.promise
    rejectB(new Error("failed"))
    await expect(b).rejects.toThrow("failed")
    expect(cache.snapshot("key").fetching).toBeUndefined()
    commitA(11)
    await a
    expect(cache.snapshot("key")).toEqual({ status: "success", data: 11 })
    fetch.release()
  })

  it("lets revalidation write again after a key with a pending mutation was deleted", async () => {
    const cache = new NaosResourceCache()
    const release = cache.retain("key")
    cache.set("key", { status: "success", data: 0 })
    void cache.mutate<number>("key", new Promise<number>(() => {}), { optimisticData: 5 })
    cache.delete("key")
    let value = 0
    const fetcher = async () => ++value
    const first = cache.startFetch<number, Error, string>("key", "key", fetcher)
    await first.promise
    first.release()
    const second = cache.startFetch<number, Error, string>("key", "key", fetcher, {
      staleTime: 0,
    })
    await second.promise
    second.release()
    expect(cache.snapshot("key")).toEqual({ status: "success", data: 2 })
    release()
  })

  it("keeps a revalidation that a listener starts when the mutation result lands", async () => {
    const cache = new NaosResourceCache()
    cache.set("key", { status: "success", data: 1 })
    let revalidation: Promise<number> | undefined
    const stop = cache.subscribe("key", () => {
      if (revalidation || cache.snapshot<number>("key").data !== 10) return
      revalidation = cache.startFetch<number, Error, string>("key", "key", async () => 11, {
        staleTime: 0,
      }).promise
    })
    await cache.mutate<number>("key", Promise.resolve(10))
    await revalidation
    expect(cache.snapshot("key")).toEqual({ status: "success", data: 11 })
    stop()
  })

  it("treats null optimistic data as data while revalidating", async () => {
    const cache = new NaosResourceCache()
    cache.set<number | null>("key", { status: "success", data: 1 })
    let commit!: (value: number | null) => void
    const mutation = cache.mutate<number | null>(
      "key",
      new Promise<number | null>((resolve) => {
        commit = resolve
      }),
      { optimisticData: null },
    )
    const fetch = cache.startFetch<number | null, Error, string>("key", "key", async () => 1, {
      staleTime: 0,
    })
    expect(cache.snapshot("key")).toMatchObject({ status: "success", data: null })
    await fetch.promise
    expect(cache.snapshot("key")).toEqual({ status: "success", data: null, stale: true })
    commit(null)
    await mutation
    expect(cache.snapshot("key")).toEqual({ status: "success", data: null })
    fetch.release()
  })

  it("aborts a replaced fetch on delete after its replacement finished", async () => {
    const cache = new NaosResourceCache()
    cache.set("key", { status: "success", data: 1 })
    const signals: AbortSignal[] = []
    const first = cache.startFetch<number, Error, string>(
      "key",
      "key",
      (_key, { signal }) =>
        new Promise<number>(() => {
          signals.push(signal)
        }),
      { staleTime: 0 },
    )
    await cache.mutate<number>("key", Promise.resolve(2))
    const second = cache.startFetch<number, Error, string>("key", "key", async () => 3, {
      staleTime: 0,
    })
    await second.promise
    second.release()
    cache.delete("key")
    expect(signals[0]!.aborted).toBe(true)
    first.release()
  })

  it("reschedules the eviction a mutation cancelled", async () => {
    vi.useFakeTimers()
    try {
      const cache = new NaosResourceCache({ keepAlive: 5 })
      cache.hydrate([["key", 1]])
      await expect(
        cache.mutate<number>("key", Promise.reject(new Error("failed"))),
      ).rejects.toThrow("failed")
      vi.advanceTimersByTime(10)
      expect(cache.dehydrate()).toEqual([])
    } finally {
      vi.useRealTimers()
    }
  })

  it("rolls back to a committed mutation through every pending optimistic one", async () => {
    const cache = new NaosResourceCache()
    cache.set("key", { status: "success", data: 1 })
    let rejectA!: (error: Error) => void
    let commitB!: (value: number) => void
    let rejectC!: (error: Error) => void
    const a = cache.mutate<number>(
      "key",
      new Promise<number>((_, fail) => {
        rejectA = fail
      }),
      { optimisticData: 10 },
    )
    const b = cache.mutate<number>(
      "key",
      new Promise<number>((resolve) => {
        commitB = resolve
      }),
    )
    const c = cache.mutate<number>(
      "key",
      new Promise<number>((_, fail) => {
        rejectC = fail
      }),
      { optimisticData: 30 },
    )
    commitB(22)
    await b
    rejectA(new Error("a"))
    await expect(a).rejects.toThrow("a")
    rejectC(new Error("c"))
    await expect(c).rejects.toThrow("c")
    expect(cache.snapshot("key")).toEqual({ status: "success", data: 22 })
  })

  it("keeps a later optimistic value beneath a pending mutation when an earlier one commits", async () => {
    const cache = new NaosResourceCache()
    cache.set("key", { status: "success", data: 1 })
    let commitA!: (value: number) => void
    let commitB!: (value: number) => void
    let rejectC!: (error: Error) => void
    const a = cache.mutate<number>(
      "key",
      new Promise<number>((resolve) => {
        commitA = resolve
      }),
      { optimisticData: 10 },
    )
    const b = cache.mutate<number>(
      "key",
      new Promise<number>((resolve) => {
        commitB = resolve
      }),
      { optimisticData: 20, populateCache: false },
    )
    const c = cache.mutate<number>(
      "key",
      new Promise<number>((_, fail) => {
        rejectC = fail
      }),
      { optimisticData: 30 },
    )
    commitA(11)
    await a
    commitB(0)
    await b
    rejectC(new Error("failed"))
    await expect(c).rejects.toThrow("failed")
    expect(cache.snapshot("key")).toEqual({ status: "success", data: 20 })
  })

  it("leaves a replacement entry alone when an orphaned mutation settles", async () => {
    const cache = new NaosResourceCache({ keepAlive: 0 })
    const release = cache.retain("key")
    let commit!: (value: number) => void
    const mutation = cache.mutate<number>(
      "key",
      new Promise<number>((resolve) => {
        commit = resolve
      }),
    )
    release()
    cache.set("key", { status: "success", data: 42 })
    commit(1)
    await mutation
    expect(cache.snapshot("key")).toEqual({ status: "success", data: 42 })
  })

  it("does not let a failed mutation whose optimistic value a push replaced supersede others", async () => {
    const cache = new NaosResourceCache()
    cache.set("key", { status: "success", data: 1 })
    let commitA!: (value: number) => void
    let rejectB!: (error: Error) => void
    const a = cache.mutate<number>(
      "key",
      new Promise<number>((resolve) => {
        commitA = resolve
      }),
    )
    const b = cache.mutate<number>(
      "key",
      new Promise<number>((_, fail) => {
        rejectB = fail
      }),
      { optimisticData: 2, rollbackOnError: false },
    )
    cache.set("key", { status: "success", data: 3 })
    rejectB(new Error("failed"))
    await expect(b).rejects.toThrow("failed")
    commitA(11)
    await a
    expect(cache.snapshot("key")).toEqual({ status: "success", data: 11 })
  })

  it("does not count a mutation whose populateCache threw as committed", async () => {
    const cache = new NaosResourceCache()
    cache.set("key", { status: "success", data: 1 })
    let commitA!: (value: number) => void
    const a = cache.mutate<number>(
      "key",
      new Promise<number>((resolve) => {
        commitA = resolve
      }),
    )
    const populateError = new Error("populate failed")
    await expect(
      cache.mutate<number>("key", Promise.resolve(2), {
        optimisticData: 2,
        populateCache: () => {
          throw populateError
        },
      }),
    ).rejects.toBe(populateError)
    expect(cache.snapshot("key")).toEqual({ status: "success", data: 1 })
    commitA(11)
    await a
    expect(cache.snapshot("key")).toEqual({ status: "success", data: 11 })
  })

  it("evicts an entry released while its mutation was pending", async () => {
    vi.useFakeTimers()
    try {
      const cache = new NaosResourceCache({ keepAlive: 5 })
      const release = cache.retain("key")
      cache.set("key", { status: "success", data: 1 })
      let commit!: (value: number) => void
      const mutation = cache.mutate<number>(
        "key",
        new Promise<number>((resolve) => {
          commit = resolve
        }),
      )
      release()
      commit(2)
      await mutation
      vi.advanceTimersByTime(10)
      expect(cache.dehydrate()).toEqual([])
    } finally {
      vi.useRealTimers()
    }
  })

  it("does not resurrect a deleted key after a push cleared the optimistic entry", async () => {
    const cache = new NaosResourceCache()
    let push!: (value: number) => void
    const resource = subscriptionResource<number, string>(
      "live",
      (_key, { next }) => {
        push = (value) => next(null, value)
        next(null, 1)
        return () => {}
      },
      { cache },
    )
    let commit!: (value: number) => void
    const mutation = cache.mutate<number>(
      "live",
      new Promise<number>((resolve) => {
        commit = resolve
      }),
      { optimisticData: 2 },
    )
    push(3)
    cache.delete("live")
    commit(4)
    await expect(mutation).resolves.toBe(4)
    expect(cache.snapshot("live")).toEqual({ status: "pending" })
    resource.dispose()
  })

  it("does not let a fetch started during a pending mutation overwrite its result", async () => {
    const cache = new NaosResourceCache()
    cache.set("key", { status: "success", data: 1 })
    const responses: Array<(value: number) => void> = []
    const fetcher = () =>
      new Promise<number>((resolve) => {
        responses.push(resolve)
      })
    let commit!: (value: number) => void
    const mutation = cache.mutate<number>(
      "key",
      new Promise<number>((resolve) => {
        commit = resolve
      }),
      { optimisticData: 2 },
    )
    const fetch = cache.startFetch<number, Error, string>("key", "key", fetcher, {
      staleTime: 0,
    })
    commit(3)
    await mutation
    responses[0]!(1)
    await fetch.promise
    expect(cache.snapshot("key")).toEqual({ status: "success", data: 3 })
    fetch.release()
  })

  it("does not roll back past a committed mutation to an older revalidation", async () => {
    const cache = new NaosResourceCache()
    cache.set("key", { status: "success", data: 1 })
    let respond!: (value: number) => void
    const fetch = cache.startFetch<number, Error, string>(
      "key",
      "key",
      () =>
        new Promise<number>((resolve) => {
          respond = resolve
        }),
      { staleTime: 0 },
    )
    let commitA!: (value: number) => void
    let rejectB!: (error: Error) => void
    const a = cache.mutate<number>(
      "key",
      new Promise<number>((resolve) => {
        commitA = resolve
      }),
      { optimisticData: 10 },
    )
    const b = cache.mutate<number>(
      "key",
      new Promise<number>((_, fail) => {
        rejectB = fail
      }),
      { optimisticData: 20 },
    )
    commitA(11)
    await a
    respond(99)
    await fetch.promise
    rejectB(new Error("failed"))
    await expect(b).rejects.toThrow("failed")
    expect(cache.snapshot("key")).toEqual({ status: "success", data: 11 })
    fetch.release()
  })

  it("writes a revalidation once the overlapping mutation rolled back", async () => {
    const cache = new NaosResourceCache()
    cache.set("key", { status: "success", data: 0 })
    let respond!: (value: number) => void
    const fetch = cache.startFetch<number, Error, string>(
      "key",
      "key",
      () =>
        new Promise<number>((resolve) => {
          respond = resolve
        }),
      { staleTime: 0 },
    )
    await expect(
      cache.mutate<number>("key", Promise.reject(new Error("failed")), { optimisticData: 1 }),
    ).rejects.toThrow("failed")
    respond(99)
    await fetch.promise
    expect(cache.snapshot("key")).toEqual({ status: "success", data: 99 })
    fetch.release()
  })

  it("rolls back to the error of an initial fetch that failed during the mutation", async () => {
    const cache = new NaosResourceCache()
    let fail!: (error: Error) => void
    const fetch = cache.startFetch<number, Error, string>(
      "key",
      "key",
      () =>
        new Promise<number>((_, reject) => {
          fail = reject
        }),
    )
    let reject!: (error: Error) => void
    const mutation = cache.mutate<number>(
      "key",
      new Promise<number>((_, failMutation) => {
        reject = failMutation
      }),
      { optimisticData: 2 },
    )
    const fetchError = new Error("offline")
    fail(fetchError)
    await expect(fetch.promise).rejects.toBe(fetchError)
    expect(cache.snapshot("key")).toEqual({ status: "success", data: 2 })
    reject(new Error("failed"))
    await expect(mutation).rejects.toThrow("failed")
    expect(cache.snapshot("key")).toEqual({ status: "error", error: fetchError })
    fetch.release()
  })

  it("does not restore a fetching flag after the revalidation was aborted", async () => {
    const cache = new NaosResourceCache()
    cache.set("key", { status: "success", data: 1 })
    const fetch = cache.startFetch<number, Error, string>(
      "key",
      "key",
      () => new Promise<number>(() => {}),
      { staleTime: 0 },
    )
    let reject!: (error: Error) => void
    const mutation = cache.mutate<number>(
      "key",
      new Promise<number>((_, fail) => {
        reject = fail
      }),
      { optimisticData: 2 },
    )
    fetch.release()
    reject(new Error("failed"))
    await expect(mutation).rejects.toThrow("failed")
    expect(cache.snapshot("key")).toEqual({ status: "success", data: 1, stale: true })
  })

  it("still writes a mutation result after a subscription push cleared its optimistic entry", async () => {
    const cache = new NaosResourceCache()
    let push!: (value: number) => void
    const resource = subscriptionResource<number, string>(
      "live",
      (_key, { next }) => {
        push = (value) => next(null, value)
        next(null, 1)
        return () => {}
      },
      { cache },
    )
    let commit!: (value: number) => void
    const mutation = cache.mutate<number>(
      "live",
      new Promise<number>((resolve) => {
        commit = resolve
      }),
      { optimisticData: 2 },
    )
    push(3)
    commit(4)
    await expect(mutation).resolves.toBe(4)
    expect(resource.snapshot()).toEqual({ status: "success", data: 4 })
    resource.dispose()
  })

  it("hands an older result to a newer mutation after a push cleared the stack", async () => {
    const cache = new NaosResourceCache()
    cache.set("key", { status: "success", data: 1 })
    let commitA!: (value: number) => void
    const a = cache.mutate<number>(
      "key",
      new Promise<number>((resolve) => {
        commitA = resolve
      }),
      { optimisticData: 2 },
    )
    cache.set("key", { status: "success", data: 3 })
    let rejectB!: (error: Error) => void
    const b = cache.mutate<number>(
      "key",
      new Promise<number>((_, fail) => {
        rejectB = fail
      }),
      { optimisticData: 4 },
    )
    commitA(5)
    await expect(a).resolves.toBe(5)
    expect(cache.snapshot("key")).toEqual({ status: "success", data: 4 })
    rejectB(new Error("failed"))
    await expect(b).rejects.toThrow("failed")
    expect(cache.snapshot("key")).toEqual({ status: "success", data: 5 })
  })

  it.each(["reject", "resolve"])(
    "does not resurrect a deleted entry when a pending mutation settles: %s",
    async (outcome) => {
      const cache = new NaosResourceCache()
      cache.set("key", { status: "success", data: 1 })
      let resolve!: (value: number) => void
      let reject!: (error: Error) => void
      const pending = cache.mutate<number>(
        "key",
        new Promise<number>((ok, fail) => {
          resolve = ok
          reject = fail
        }),
        { optimisticData: 2 },
      )
      cache.delete("key")
      if (outcome === "resolve") {
        resolve(3)
        await expect(pending).resolves.toBe(3)
      } else {
        reject(new Error("failed"))
        await expect(pending).rejects.toThrow("failed")
      }
      expect(cache.snapshot("key")).toEqual({ status: "pending" })
    },
  )
})

describe("fetchResource", () => {
  it("does not call the fetcher for disabled keys", async () => {
    const fetcher = vi.fn()
    const resource = fetchResource(null, fetcher)

    await Promise.resolve()

    expect(fetcher).not.toHaveBeenCalled()
    expect(resource.snapshot()).toEqual({ status: "pending" })
  })

  it("loads data and notifies subscribers", async () => {
    const cache = new NaosResourceCache()
    const listener = vi.fn()
    const resource = fetchResource("task-list", async () => ["a", "b"], { cache, lazy: false })
    resource.subscribe(listener)

    await waitForSnapshot(resource, { data: ["a", "b"], status: "success" })

    expect(resource.snapshot()).toEqual({ data: ["a", "b"], status: "success" })
    expect(listener).toHaveBeenCalled()
  })

  it("dedupes in-flight fetches by normalized key", async () => {
    const cache = new NaosResourceCache()
    const fetcher = vi.fn(async () => ({ name: "Ada" }))

    const left = fetchResource(["profile", 1], fetcher, { cache, lazy: false })
    const right = fetchResource(["profile", 1], fetcher, { cache, lazy: false })

    await waitForSnapshot(left, { data: { name: "Ada" }, status: "success" })

    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(left.snapshot()).toEqual({ data: { name: "Ada" }, status: "success" })
    expect(right.snapshot()).toEqual({ data: { name: "Ada" }, status: "success" })
  })

  it("aborts an in-flight fetch when the last resource is disposed", async () => {
    const cache = new NaosResourceCache()
    let signal: AbortSignal | undefined
    const resource = fetchResource(
      "slow",
      (_key, context) =>
        new Promise<string>(() => {
          signal = context.signal
        }),
      { cache, lazy: false },
    )

    await Promise.resolve()
    resource.dispose()

    expect(signal?.aborted).toBe(true)
  })

  it("keeps cached data as stale while refetching", async () => {
    const cache = new NaosResourceCache()
    const fetcher = vi.fn(async () => (fetcher.mock.calls.length === 1 ? "first" : "second"))

    const first = fetchResource("cache-key", fetcher, { cache, lazy: false })
    await waitForSnapshot(first, { data: "first", status: "success" })
    await Promise.resolve()
    expect(first.snapshot()).toEqual({ data: "first", status: "success" })

    const second = fetchResource("cache-key", fetcher, { cache, lazy: false })
    expect(second.snapshot()).toEqual({
      data: "first",
      fetching: true,
      stale: true,
      status: "success",
    })

    await waitForSnapshot(second, { data: "second", status: "success" })
    expect(second.snapshot()).toEqual({ data: "second", status: "success" })
  })

  it("can reuse cached data without stale revalidation", async () => {
    const cache = new NaosResourceCache()
    const fetcher = vi.fn(async () => "cached")

    const first = fetchResource("cache-key", fetcher, { cache, lazy: false })
    await waitForSnapshot(first, { data: "cached", status: "success" })
    await Promise.resolve()

    const second = fetchResource("cache-key", fetcher, {
      cache,
      lazy: false,
      staleTime: Number.POSITIVE_INFINITY,
    })

    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(second.snapshot()).toEqual({ data: "cached", status: "success" })
  })

  it("still refetches explicitly when stale revalidation is disabled", async () => {
    const cache = new NaosResourceCache()
    const fetcher = vi.fn(async () => (fetcher.mock.calls.length === 1 ? "cached" : "fresh"))

    const resource = fetchResource("cache-key", fetcher, {
      cache,
      lazy: false,
      staleTime: Number.POSITIVE_INFINITY,
    })
    await waitForSnapshot(resource, { data: "cached", status: "success" })

    await resource.refetch?.()

    expect(fetcher).toHaveBeenCalledTimes(2)
    expect(resource.snapshot()).toEqual({ data: "fresh", status: "success" })
  })

  it("supports optimistic mutation rollback", async () => {
    const cache = new NaosResourceCache()
    const resource = fetchResource("count", async () => 1, { cache, lazy: false })
    await waitForSnapshot(resource, { data: 1, status: "success" })

    await expect(
      resource.mutate?.(Promise.reject(new Error("nope")), {
        optimisticData: 2,
        rollbackOnError: true,
      }),
    ).rejects.toThrow("nope")

    expect(resource.snapshot()).toEqual({ data: 1, status: "success" })
  })

  it("can revalidate after a cache mutation", async () => {
    const cache = new NaosResourceCache()
    const fetcher = vi.fn(async (): Promise<number> => (fetcher.mock.calls.length === 1 ? 1 : 3))
    const resource = fetchResource("count", fetcher, { cache, lazy: false })
    await waitForSnapshot(resource, { data: 1, status: "success" })

    await resource.mutate?.(2, { revalidate: true })

    expect(resource.snapshot()).toEqual({ data: 3, status: "success" })
  })
})

describe("staleTime", () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  function setup(options: { staleTime?: number } = {}) {
    const cache = new NaosResourceCache(options)
    let count = 0
    const fetcher = vi.fn(async () => (count += 1))
    const open = (staleTime?: number, initialData?: number) =>
      fetchResource("key", fetcher, { cache, initialData, lazy: false, staleTime })
    const settle = () => vi.advanceTimersByTimeAsync(0)
    return { cache, fetcher, open, settle }
  }

  it("fetches again only once the loaded data is old enough", async () => {
    const { fetcher, open, settle } = setup()
    const first = open()
    await settle()

    vi.advanceTimersByTime(999)
    const listener = vi.fn()
    const second = open(1000)
    second.subscribe(listener)
    await settle()
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(listener).not.toHaveBeenCalled()
    expect(second.snapshot()).toEqual({ data: 1, status: "success" })

    vi.advanceTimersByTime(1)
    open(1000)
    expect(first.snapshot()).toMatchObject({ fetching: true, stale: true })
    await settle()
    expect(fetcher).toHaveBeenCalledTimes(2)

    // The refetch starts the time over.
    vi.advanceTimersByTime(999)
    open(1000)
    expect(fetcher).toHaveBeenCalledTimes(2)
  })

  it("comes from the cache unless the resource sets its own", async () => {
    const { fetcher, open, settle } = setup({ staleTime: 1000 })
    open()
    await settle()
    open()
    expect(fetcher).toHaveBeenCalledTimes(1)
    open(0)
    expect(fetcher).toHaveBeenCalledTimes(2)
    await settle()
    vi.advanceTimersByTime(5000)
    open(10_000)
    expect(fetcher).toHaveBeenCalledTimes(2)
    open()
    expect(fetcher).toHaveBeenCalledTimes(3)
  })

  it("doesn't hold back refetch(), even when the clock was set back", async () => {
    const { fetcher, open, settle } = setup()
    const resource = open(Number.POSITIVE_INFINITY)
    await settle()
    await resource.refetch?.()
    expect(fetcher).toHaveBeenCalledTimes(2)
    vi.setSystemTime(Date.now() - 60_000)
    await resource.refetch?.()
    expect(fetcher).toHaveBeenCalledTimes(3)
  })

  it("doesn't take initial or optimistic data for loaded data", async () => {
    const { cache, fetcher, open } = setup()
    const first = open(Number.POSITIVE_INFINITY, 100)
    expect(first.snapshot()).toMatchObject({ data: 100, stale: true })
    first.dispose()
    expect(cache.snapshot("key")).toMatchObject({ data: 100, stale: true })
    open(Number.POSITIVE_INFINITY).dispose()
    expect(fetcher).toHaveBeenCalledTimes(2)

    const mutation = cache.mutate("other", new Promise<number>(() => {}), { optimisticData: 1 })
    void mutation
    const fetchOther = vi.fn(async () => 2)
    fetchResource("other", fetchOther, {
      cache,
      lazy: false,
      staleTime: Number.POSITIVE_INFINITY,
    })
    expect(fetchOther).toHaveBeenCalledTimes(1)
  })

  it("takes a mutation result for loaded data, but not data the mutation left as it was", async () => {
    const { fetcher, open, settle } = setup()
    const resource = open()
    await settle()
    vi.advanceTimersByTime(5000)
    await resource.mutate?.(10)
    open(1000)
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(resource.snapshot()).toEqual({ data: 10, status: "success" })

    await resource.mutate?.(Promise.resolve("created"), { populateCache: false })
    open(1000)
    expect(fetcher).toHaveBeenCalledTimes(2)
    await settle()

    // The data is what it was before a mutation that failed.
    await expect(
      resource.mutate?.(Promise.reject(new Error("nope")), { optimisticData: 20 }),
    ).rejects.toThrow("nope")
    open(1000)
    expect(fetcher).toHaveBeenCalledTimes(2)
  })

  it("doesn't take the initialData of a subscription for loaded data", async () => {
    const { cache, fetcher, open, settle } = setup()
    let push: NaosResourceSubscriptionNext<number> | undefined
    const connect = () =>
      subscriptionResource(
        "key",
        (_key, { next }) => {
          push = next as NaosResourceSubscriptionNext<number>
          return () => {}
        },
        { cache, initialData: 32, subscriptionKeepAlive: 0 },
      )
    const seeded = connect()
    expect(seeded.snapshot()).toEqual({ data: 32, status: "success" })
    seeded.dispose()
    open(Number.POSITIVE_INFINITY)
    expect(fetcher).toHaveBeenCalledTimes(1)
    await settle()

    connect()
    push!(null, 50)
    const resource = open(1000)
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(resource.snapshot()).toEqual({ data: 50, status: "success" })
  })

  it("doesn't take optimistic data for loaded data when both are equal", async () => {
    const { cache, fetcher, open } = setup()
    cache.set("key", { data: 1, status: "success" })
    const listener = vi.fn()
    cache.subscribe("key", listener)
    const first = cache.mutate<number>("key", Promise.resolve(2))
    const second = cache.mutate<number>("key", Promise.reject(new Error("nope")), {
      optimisticData: 1,
      rollbackOnError: false,
    })
    await expect(second).rejects.toThrow("nope")
    await first
    expect(listener).not.toHaveBeenCalled()
    open(Number.POSITIVE_INFINITY)
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it("fetches while an optimistic mutation hides the loaded data", async () => {
    const { cache, fetcher, open, settle } = setup()
    open()
    await settle()
    let fail!: (error: Error) => void
    const pending = new Promise<number>((_resolve, reject) => (fail = reject))
    const mutation = cache.mutate("key", pending, { optimisticData: 32 })
    open(Number.POSITIVE_INFINITY).dispose()
    expect(fetcher).toHaveBeenCalledTimes(2)

    // The rollback brings the loaded data back, and its age.
    fail(new Error("nope"))
    await expect(mutation).rejects.toThrow("nope")
    vi.advanceTimersByTime(500)
    open(501).dispose()
    expect(fetcher).toHaveBeenCalledTimes(2)
    open(500)
    expect(fetcher).toHaveBeenCalledTimes(3)
  })

  it("keeps a newer result fresh when an older mutation settles", async () => {
    const { cache, fetcher, open, settle } = setup()
    open()
    await settle()
    for (const populateCache of [undefined, false] as const) {
      let finish!: (value: number) => void
      const older = cache.mutate<number, number>(
        "key",
        new Promise<number>((resolve) => (finish = resolve)),
        { populateCache } as NaosResourceMutateOptions<number>,
      )
      await cache.mutate<number>("key", 4)
      finish(3)
      await older
      const resource = open(Number.POSITIVE_INFINITY)
      expect(resource.snapshot()).toEqual({ data: 4, status: "success" })
      expect(fetcher).toHaveBeenCalledTimes(1)
    }
  })

  it("rolls back to a result that arrived meanwhile, and to its age", async () => {
    const { cache, fetcher, open, settle } = setup()
    const mutate = (optimisticData: number) => {
      let settlers!: { resolve: (value: number) => void; reject: (error: Error) => void }
      const next = new Promise<number>((resolve, reject) => (settlers = { reject, resolve }))
      return { ...settlers, done: cache.mutate<number>("key", next, { optimisticData }) }
    }
    // A mutation result under a later mutation that fails.
    const first = mutate(10)
    const second = mutate(20)
    first.resolve(3)
    await first.done
    vi.advanceTimersByTime(500)
    second.reject(new Error("nope"))
    await expect(second.done).rejects.toThrow("nope")
    expect(open(501).snapshot()).toEqual({ data: 3, status: "success" })
    expect(fetcher).not.toHaveBeenCalled()
    open(500)
    expect(fetcher).toHaveBeenCalledTimes(1)

    // A fetch result under a mutation that fails.
    cache.delete("key")
    open()
    const third = mutate(30)
    await settle()
    vi.advanceTimersByTime(500)
    third.reject(new Error("nope"))
    await expect(third.done).rejects.toThrow("nope")
    expect(open(501).snapshot()).toEqual({ data: 2, status: "success" })
    expect(fetcher).toHaveBeenCalledTimes(2)
    open(500)
    expect(fetcher).toHaveBeenCalledTimes(3)
  })

  it("fetches when a mutation without a result overlapped the last fetch", async () => {
    const { cache, fetcher, open, settle } = setup()
    // Nothing to show yet, so the older fetch still fills the cache.
    const resource = open()
    await cache.mutate("key", "created", { populateCache: false })
    await settle()
    expect(resource.snapshot()).toEqual({ data: 1, status: "success" })
    open(Number.POSITIVE_INFINITY)
    expect(fetcher).toHaveBeenCalledTimes(2)
    await settle()

    // What a later mutation rolls back to is outdated as well.
    let finish!: (value: string) => void
    const created = cache.mutate("key", new Promise<string>((resolve) => (finish = resolve)), {
      populateCache: false,
    })
    let fail!: (error: Error) => void
    const failing = cache.mutate("key", new Promise<number>((_, reject) => (fail = reject)), {
      optimisticData: 9,
    })
    finish("created")
    await created
    fail(new Error("nope"))
    await expect(failing).rejects.toThrow("nope")
    expect(resource.snapshot()).toEqual({ data: 2, status: "success" })
    open(Number.POSITIVE_INFINITY)
    expect(fetcher).toHaveBeenCalledTimes(3)
  })

  it("fetches after a retry of a failed fetch was aborted", async () => {
    const { cache, fetcher, open, settle } = setup()
    const resource = open()
    await settle()
    fetcher.mockRejectedValueOnce(new Error("offline"))
    await expect(resource.refetch?.()).rejects.toThrow("offline")
    open().dispose()
    resource.dispose()
    expect(cache.snapshot("key")).toEqual({ data: 1, stale: true, status: "success" })
    open(Number.POSITIVE_INFINITY)
    expect(fetcher).toHaveBeenCalledTimes(4)
  })

  it("keeps the age of data that is also set for another key", async () => {
    const { cache, fetcher, open, settle } = setup()
    open()
    await settle()
    vi.advanceTimersByTime(1000)
    cache.set("other", cache.snapshot("key"))
    open(1000)
    expect(fetcher).toHaveBeenCalledTimes(2)
    await settle()

    await cache.mutate("key", "created", { populateCache: false })
    cache.set("other", cache.snapshot("key"))
    open(Number.POSITIVE_INFINITY)
    expect(fetcher).toHaveBeenCalledTimes(3)

    // The cache takes the state as it is, whatever it was made of.
    class Loaded {
      get data() {
        return 42
      }
      get status() {
        return "success" as const
      }
    }
    const loaded = new Loaded()
    for (const key of ["one", "two"]) {
      cache.set(key, loaded)
      expect(cache.snapshot(key).data).toBe(42)
    }
  })

  it("joins a running fetch even with fresh data", async () => {
    const { cache, open, settle } = setup()
    const first = open()
    await settle()
    void first.refetch?.()
    const second = open(1000)
    first.dispose()
    expect(second.snapshot()).toMatchObject({ data: 1, fetching: true })
    await settle()
    expect(cache.snapshot("key")).toEqual({ data: 2, status: "success" })
  })

  it("fetches after a failed refetch, a delete() and data set as stale", async () => {
    const { cache, fetcher, open, settle } = setup()
    const resource = open()
    await settle()

    fetcher.mockRejectedValueOnce(new Error("offline"))
    await expect(resource.refetch?.()).rejects.toThrow("offline")
    expect(resource.snapshot()).toMatchObject({ data: 1, status: "error" })
    open(1000)
    expect(fetcher).toHaveBeenCalledTimes(3)
    await settle()

    cache.set("key", { data: 50, stale: true, status: "success" })
    open(1000)
    expect(fetcher).toHaveBeenCalledTimes(4)
    await settle()

    cache.delete("key")
    void cache.mutate("key", new Promise<number>(() => {}), { optimisticData: 1 })
    open(1000)
    expect(fetcher).toHaveBeenCalledTimes(5)
  })

  it("counts restored data from hydrate() on, or keeps it without a staleTime", async () => {
    const { cache, fetcher, open } = setup()
    cache.hydrate([["key", 7]])
    vi.advanceTimersByTime(60_000)
    const resource = open()
    expect(resource.snapshot()).toEqual({ data: 7, status: "success" })
    open(60_001)
    expect(fetcher).not.toHaveBeenCalled()
    open(60_000).dispose()
    expect(fetcher).toHaveBeenCalledTimes(1)

    cache.hydrate([["key", 8]])
    await cache.mutate("key", "created", { populateCache: false })
    open()
    expect(fetcher).toHaveBeenCalledTimes(2)
  })
})

describe("lazy start", () => {
  it("does not fetch until the first subscribe", async () => {
    const cache = new NaosResourceCache()
    const fetcher = vi.fn(async () => "value")

    const resource = fetchResource("lazy-key", fetcher, { cache })
    await Promise.resolve()
    expect(fetcher).not.toHaveBeenCalled()
    expect(resource.snapshot()).toEqual({ status: "pending" })

    resource.subscribe(() => {})
    await waitForSnapshot(resource, { data: "value", status: "success" })
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it("starts only one fetch across multiple subscribers", async () => {
    const cache = new NaosResourceCache()
    const fetcher = vi.fn(async () => "value")

    const resource = fetchResource("lazy-multi", fetcher, { cache })
    resource.subscribe(() => {})
    resource.subscribe(() => {})

    await waitForSnapshot(resource, { data: "value", status: "success" })
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it("refetch starts a lazy resource explicitly", async () => {
    const cache = new NaosResourceCache()
    const fetcher = vi.fn(async () => "forced")

    const resource = fetchResource("lazy-refetch", fetcher, { cache })
    await expect(resource.refetch?.()).resolves.toBe("forced")
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it("rejects refetch on a disposed resource without restarting work", async () => {
    const cache = new NaosResourceCache()
    const fetcher = vi.fn(async () => "value")

    const resource = fetchResource("refetch-disposed", fetcher, { cache })
    resource.dispose()

    await expect(resource.refetch?.()).rejects.toThrow("disposed resource")
    expect(fetcher).not.toHaveBeenCalled()
    expect(cache.snapshot("refetch-disposed")).toEqual({ status: "pending" })
  })

  it("does not fetch when a lazy resource is disposed before use", async () => {
    const cache = new NaosResourceCache()
    const fetcher = vi.fn(async () => "value")

    const resource = fetchResource("lazy-disposed", fetcher, { cache })
    resource.dispose()
    resource.subscribe(() => {})
    await Promise.resolve()

    expect(fetcher).not.toHaveBeenCalled()
  })
})

describe("fetching flag and retry", () => {
  it("marks the state as fetching while a request is in flight", async () => {
    const cache = new NaosResourceCache()
    let resolveFetch: (value: string) => void = () => {}
    const resource = fetchResource(
      "flagged",
      () =>
        new Promise<string>((resolve) => {
          resolveFetch = resolve
        }),
      { cache, lazy: false },
    )

    await Promise.resolve()
    expect(resource.snapshot()).toEqual({ fetching: true, status: "pending" })

    resolveFetch("done")
    await waitForSnapshot(resource, { data: "done", status: "success" })
    expect(resource.snapshot().fetching).toBeUndefined()
  })

  it("clears the fetching flag when an in-flight fetch is aborted", async () => {
    const cache = new NaosResourceCache()
    const resource = fetchResource("aborted-flag", () => new Promise<string>(() => {}), {
      cache,
      lazy: false,
    })
    resource.subscribe(() => {})
    await Promise.resolve()
    expect(resource.snapshot()).toEqual({ fetching: true, status: "pending" })

    resource.dispose()

    expect(resource.snapshot()).toEqual({ status: "pending" })
  })

  it("retries failed fetches up to the configured attempts", async () => {
    const cache = new NaosResourceCache()
    const fetcher = vi.fn(async () => {
      if (fetcher.mock.calls.length < 3) {
        throw new Error("flaky")
      }
      return "recovered"
    })

    const resource = fetchResource("retried", fetcher, {
      cache,
      lazy: false,
      retry: { attempts: 2 },
    })

    await waitForSnapshot(resource, { data: "recovered", status: "success" })
    expect(fetcher).toHaveBeenCalledTimes(3)
  })

  it("reports the error after retries are exhausted", async () => {
    const cache = new NaosResourceCache()
    const error = new Error("still failing")
    const fetcher = vi.fn(async () => {
      throw error
    })

    const resource = fetchResource("exhausted", fetcher, {
      cache,
      lazy: false,
      retry: { attempts: 1 },
    })

    await waitForSnapshot(resource, { error, status: "error" })
    expect(fetcher).toHaveBeenCalledTimes(2)
  })

  it("waits the configured delay between retries", async () => {
    vi.useFakeTimers()
    try {
      const cache = new NaosResourceCache()
      const fetcher = vi.fn(async () => {
        if (fetcher.mock.calls.length === 1) {
          throw new Error("flaky")
        }
        return "recovered"
      })

      const resource = fetchResource("delayed-retry", fetcher, {
        cache,
        lazy: false,
        retry: { attempts: 1, delay: 40 },
      })

      await vi.advanceTimersByTimeAsync(39)
      expect(fetcher).toHaveBeenCalledTimes(1)

      await vi.advanceTimersByTimeAsync(1)
      await waitForSnapshot(resource, { data: "recovered", status: "success" })
      expect(fetcher).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it("treats NaN or negative retry attempts as no retries", async () => {
    for (const attempts of [Number.NaN, -1]) {
      const error = new Error("failing")
      const fetcher = vi.fn(async () => {
        throw error
      })
      const resource = fetchResource(`invalid-attempts-${attempts}`, fetcher, {
        cache: new NaosResourceCache(),
        lazy: false,
        retry: { attempts },
      })
      await waitForSnapshot(resource, { error, status: "error" })
      expect(fetcher).toHaveBeenCalledTimes(1)
      resource.dispose()
    }
  })

  it("treats non-numeric retry attempts and delays as none", async () => {
    vi.useFakeTimers()
    try {
      const error = new Error("failing")
      const fetcher = vi.fn(async () => {
        throw error
      })
      const resource = fetchResource("non-numeric-attempts", fetcher, {
        cache: new NaosResourceCache(),
        lazy: false,
        retry: { attempts: "3" as unknown as number },
      })
      await vi.advanceTimersByTimeAsync(0)
      expect(resource.snapshot()).toEqual({ error, status: "error" })
      expect(fetcher).toHaveBeenCalledTimes(1)

      const delayed = vi.fn(async () => {
        if (delayed.mock.calls.length === 1) throw error
        return "recovered"
      })
      const retried = fetchResource("non-numeric-delay", delayed, {
        cache: new NaosResourceCache(),
        lazy: false,
        retry: { attempts: 1, delay: () => "100ms" as unknown as number },
      })
      await vi.advanceTimersByTimeAsync(0)
      expect(retried.snapshot()).toEqual({ data: "recovered", status: "success" })
    } finally {
      vi.useRealTimers()
    }
  })

  it("stops retrying when the delay function releases the resource", async () => {
    vi.useFakeTimers()
    try {
      const error = new Error("failing")
      const fetcher = vi.fn(async () => {
        throw error
      })
      const resource: NaosResource<string> = fetchResource<string, string>(
        "dispose-in-delay",
        fetcher,
        {
          cache: new NaosResourceCache(),
          retry: {
            attempts: 3,
            delay: () => {
              resource.dispose()
              return 60_000
            },
          },
        },
      )
      const refetched = resource.refetch!()
      await vi.advanceTimersByTimeAsync(0)
      await expect(refetched).rejects.toMatchObject({ name: "AbortError" })
      expect(fetcher).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it("backs off between unbounded retries without a delay", async () => {
    vi.useFakeTimers()
    try {
      const fetcher = vi.fn(async () => {
        throw new Error("down")
      })
      const resource = fetchResource("unbounded-retry", fetcher, {
        cache: new NaosResourceCache(),
        lazy: false,
        retry: { attempts: Number.POSITIVE_INFINITY },
      })

      await vi.advanceTimersByTimeAsync(999)
      expect(fetcher).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(1)
      expect(fetcher).toHaveBeenCalledTimes(2)
      await vi.advanceTimersByTimeAsync(2000)
      expect(fetcher).toHaveBeenCalledTimes(3)

      resource.dispose()
      await vi.advanceTimersByTimeAsync(60_000)
      expect(fetcher).toHaveBeenCalledTimes(3)
    } finally {
      vi.useRealTimers()
    }
  })

  it("yields to the event loop between unbounded retries with a zero delay", async () => {
    vi.useFakeTimers()
    try {
      const fetcher = vi.fn(async () => {
        throw new Error("down")
      })
      const resource = fetchResource("unbounded-zero-delay", fetcher, {
        cache: new NaosResourceCache(),
        lazy: false,
        retry: { attempts: Number.POSITIVE_INFINITY, delay: 0 },
      })

      // Only microtasks run here: a retry loop that never yields would call
      // the fetcher again and again without the timers advancing.
      for (let index = 0; index < 20; index += 1) await Promise.resolve()
      expect(fetcher).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(0)
      expect(fetcher).toHaveBeenCalledTimes(2)

      resource.dispose()
      await vi.advanceTimersByTimeAsync(100)
      expect(fetcher).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe("bindResource", () => {
  it("delivers the current snapshot immediately and on every change", async () => {
    const cache = new NaosResourceCache()
    const resource = fetchResource("bound", async () => "loaded", { cache })
    const states: string[] = []

    bindResource(resource, (state) => {
      states.push(state.status)
    })

    expect(states[0]).toBe("pending")
    await waitForSnapshot(resource, { data: "loaded", status: "success" })
    expect(states.at(-1)).toBe("success")
  })

  it("starts a lazy resource through its subscription", async () => {
    const cache = new NaosResourceCache()
    const fetcher = vi.fn(async () => "value")
    const resource = fetchResource("bound-lazy", fetcher, { cache })

    bindResource(resource, () => {})
    await waitForSnapshot(resource, { data: "value", status: "success" })
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it("stops delivering changes after the cleanup runs", async () => {
    const cache = new NaosResourceCache()
    const resource = fetchResource("bound-cleanup", async () => "loaded", { cache })
    const onChange = vi.fn()

    const cleanup = bindResource(resource, onChange)
    await waitForSnapshot(resource, { data: "loaded", status: "success" })
    const callsAfterLoad = onChange.mock.calls.length

    cleanup()
    cache.set("bound-cleanup", { data: "changed", status: "success" })

    expect(onChange.mock.calls.length).toBe(callsAfterLoad)
  })
})

describe("cache eviction", () => {
  it("evicts unused restored entries and retains those in use", () => {
    vi.useFakeTimers()
    try {
      const cache = new NaosResourceCache({ keepAlive: 50 })
      cache.hydrate([
        ["unused", 1],
        ["used", 2],
      ])
      const resource = fetchResource("used", async () => 3, { cache })
      vi.advanceTimersByTime(50)
      expect(cache.snapshot("unused")).toEqual({ status: "pending" })
      expect(resource.snapshot()).toEqual({ status: "success", data: 2 })
      resource.dispose()
      vi.advanceTimersByTime(50)
      expect(cache.snapshot("used")).toEqual({ status: "pending" })
    } finally {
      vi.useRealTimers()
    }
  })

  it("keeps restored entries until first use with keepAlive 0", async () => {
    const cache = new NaosResourceCache({ keepAlive: 0 })
    cache.hydrate([["restored", 1]])
    expect(cache.snapshot("restored")).toEqual({ data: 1, status: "success" })

    const fetcher = vi.fn(async () => 2)
    const resource = fetchResource("restored", fetcher, { cache })
    const unsubscribe = resource.subscribe(() => {})
    await Promise.resolve()
    expect(fetcher).not.toHaveBeenCalled()
    expect(resource.snapshot()).toEqual({ data: 1, status: "success" })

    // Once used, the entry follows keepAlive 0 again.
    unsubscribe()
    resource.dispose()
    expect(cache.snapshot("restored")).toEqual({ status: "pending" })
  })

  it("evicts an idle entry immediately with keepAlive 0", async () => {
    const cache = new NaosResourceCache({ keepAlive: 0 })
    const fetcher = vi.fn(async () => "value")

    const resource = fetchResource("evict-now", fetcher, { cache, lazy: false })
    await waitForSnapshot(resource, { data: "value", status: "success" })
    resource.dispose()

    expect(cache.snapshot("evict-now")).toEqual({ status: "pending" })
  })

  it("does not grow unboundedly across many disposed keys", async () => {
    const cache = new NaosResourceCache({ keepAlive: 0 })

    for (let index = 0; index < 25; index += 1) {
      const resource = fetchResource(["item", index], async () => index, { cache, lazy: false })
      await waitForSnapshot(resource, { data: index, status: "success" })
      resource.dispose()
    }

    for (let index = 0; index < 25; index += 1) {
      expect(cache.snapshot(normalizeResourceKey(["item", index]).key)).toEqual({
        status: "pending",
      })
    }
  })

  it("keeps an idle entry cached for the keepAlive window", async () => {
    vi.useFakeTimers()
    try {
      const cache = new NaosResourceCache({ keepAlive: 50 })
      const resource = fetchResource("keep-alive", async () => "kept", { cache, lazy: false })
      await waitForSnapshot(resource, { data: "kept", status: "success" })
      resource.dispose()

      expect(cache.snapshot("keep-alive")).toEqual({ data: "kept", status: "success" })

      vi.advanceTimersByTime(49)
      expect(cache.snapshot("keep-alive")).toEqual({ data: "kept", status: "success" })

      vi.advanceTimersByTime(1)
      expect(cache.snapshot("keep-alive")).toEqual({ status: "pending" })
    } finally {
      vi.useRealTimers()
    }
  })

  it("starts the window over when an idle entry is written", async () => {
    vi.useFakeTimers()
    try {
      const cache = new NaosResourceCache({ keepAlive: 50 })
      cache.retain("idle")()
      vi.advanceTimersByTime(30)
      cache.set("idle", { data: "written", status: "success" })

      vi.advanceTimersByTime(49)
      expect(cache.snapshot("idle")).toEqual({ data: "written", status: "success" })
      vi.advanceTimersByTime(1)
      expect(cache.snapshot("idle")).toEqual({ status: "pending" })
    } finally {
      vi.useRealTimers()
    }
  })

  it("evicts an idle entry whose mutations overlapped", async () => {
    vi.useFakeTimers()
    try {
      const cache = new NaosResourceCache({ keepAlive: 50 })
      cache.hydrate([["idle", 1]])
      let resolveFirst!: (value: number) => void
      let rejectSecond!: (error: Error) => void
      const firstDone = cache.mutate(
        "idle",
        new Promise<number>((resolve) => {
          resolveFirst = resolve
        }),
      )
      const secondDone = cache.mutate<number>(
        "idle",
        new Promise<number>((_resolve, reject) => {
          rejectSecond = reject
        }),
        { optimisticData: 3 },
      )

      resolveFirst(2)
      await firstDone
      // The rollback writes to the entry that the first mutation released.
      rejectSecond(new Error("offline"))
      await expect(secondDone).rejects.toThrow("offline")
      expect(cache.snapshot("idle")).toEqual({ data: 2, status: "success" })

      vi.advanceTimersByTime(50)
      expect(cache.snapshot("idle")).toEqual({ status: "pending" })
    } finally {
      vi.useRealTimers()
    }
  })

  it("evicts an idle entry after a write that failed, but not one that replaced it", () => {
    vi.useFakeTimers()
    try {
      const cache = new NaosResourceCache({ keepAlive: 50 })
      cache.hydrate([["idle", { value: 1 }]])
      const write = (read: () => number) =>
        cache.set("idle", {
          data: Object.defineProperty({}, "value", { enumerable: true, get: read }),
          status: "success",
        })
      expect(() =>
        write(() => {
          throw new Error("unreadable")
        }),
      ).toThrow("unreadable")
      vi.advanceTimersByTime(50)
      expect(cache.snapshot("idle")).toEqual({ status: "pending" })

      cache.hydrate([["idle", { value: 1 }]])
      write(() => {
        cache.delete("idle")
        cache.set("idle", { data: "new", status: "success" })
        return 2
      })
      vi.advanceTimersByTime(50)
      expect(cache.snapshot("idle")).toEqual({ data: "new", status: "success" })
    } finally {
      vi.useRealTimers()
    }
  })

  it("evicts what a subscription pushed before it failed to start", () => {
    vi.useFakeTimers()
    try {
      const cache = new NaosResourceCache({ keepAlive: 50 })
      expect(() =>
        cache.attachSubscription<number, string, string>("live", "live", (_key, { next }) => {
          next(null, 1)
          throw new Error("no socket")
        }),
      ).toThrow("no socket")
      expect(cache.snapshot("live")).toEqual({ data: 1, status: "success" })
      vi.advanceTimersByTime(50)
      expect(cache.snapshot("live")).toEqual({ status: "pending" })
    } finally {
      vi.useRealTimers()
    }
  })

  it("drops a subscription's update when its updater deletes the key", () => {
    const cache = new NaosResourceCache({ keepAlive: 0 })
    let push: NaosResourceSubscriptionNext<string, string> | undefined
    cache.attachSubscription<string, string, string>("live", "live", (_key, { next }) => {
      push = next
      return () => {}
    })
    push!(null, () => {
      cache.delete("live")
      return "late"
    })
    expect(cache.snapshot("live")).toEqual({ status: "pending" })
  })

  it.each([0, 50])(
    "keeps what replaced the entry of a failed subscription (keepAlive %i)",
    async (keepAlive) => {
      vi.useFakeTimers()
      try {
        const cache = new NaosResourceCache({ keepAlive })
        const replace = (): void => {
          cache.delete("live")
          cache.set("live", { data: "new", status: "success" })
        }
        const attach = (fail: (attempt: number, signal: AbortSignal) => void): void => {
          let attempt = 0
          expect(() =>
            cache.attachSubscription<string, string, string>(
              "live",
              "live",
              (_key, { next, signal }) => {
                next(null, "pushed")
                fail(++attempt, signal)
                throw new Error("no socket")
              },
            ),
          ).toThrow("no socket")
          vi.advanceTimersByTime(100)
          expect(cache.snapshot("live")).toEqual({ data: "new", status: "success" })
          cache.delete("live")
        }

        // Replaced by an abort handler, or by the subscriber itself.
        attach((_attempt, signal) => signal.addEventListener("abort", replace))
        attach(replace)
        // The same when a consumer joined, so the cache connects a second time.
        const report = vi.fn()
        vi.stubGlobal("reportError", report)
        const join = (): void => {
          cache.attachSubscription<string, string, string>("live", "live", () => () => {})
        }
        attach((attempt, signal) => {
          if (attempt === 1) join()
          else signal.addEventListener("abort", replace)
        })
        attach((attempt) => (attempt === 1 ? join() : replace()))
        await flush()
        expect(report).toHaveBeenCalledTimes(2)
      } finally {
        vi.unstubAllGlobals()
        vi.useRealTimers()
      }
    },
  )

  it("keeps an entry while a fetch handle that was answered from the cache is held", async () => {
    vi.useFakeTimers()
    try {
      const cache = new NaosResourceCache({ keepAlive: 50 })
      cache.hydrate([["idle", 1]])
      vi.advanceTimersByTime(40)
      const handle = cache.startFetch("idle", "idle", async () => 2)
      expect(await handle.promise).toBe(1)

      vi.advanceTimersByTime(100)
      expect(cache.snapshot("idle")).toEqual({ data: 1, status: "success" })
      handle.release()
      vi.advanceTimersByTime(50)
      expect(cache.snapshot("idle")).toEqual({ status: "pending" })
    } finally {
      vi.useRealTimers()
    }
  })

  it("cancels a pending eviction when the key is used again", async () => {
    vi.useFakeTimers()
    try {
      const cache = new NaosResourceCache({ keepAlive: 50 })
      const first = fetchResource("revisited", async () => "kept", { cache, lazy: false })
      await waitForSnapshot(first, { data: "kept", status: "success" })
      first.dispose()

      vi.advanceTimersByTime(30)
      const unsubscribe = cache.subscribe("revisited", () => {})
      vi.advanceTimersByTime(100)

      expect(cache.snapshot("revisited")).toEqual({ data: "kept", status: "success" })
      unsubscribe()
      vi.advanceTimersByTime(50)
      expect(cache.snapshot("revisited")).toEqual({ status: "pending" })
    } finally {
      vi.useRealTimers()
    }
  })

  it("does not evict while listeners remain subscribed", async () => {
    const cache = new NaosResourceCache({ keepAlive: 0 })
    const resource = fetchResource("watched", async () => "kept", { cache, lazy: false })
    const unsubscribe = resource.subscribe(() => {})
    await waitForSnapshot(resource, { data: "kept", status: "success" })

    resource.dispose()
    expect(cache.snapshot("watched")).toEqual({ data: "kept", status: "success" })

    unsubscribe()
    expect(cache.snapshot("watched")).toEqual({ status: "pending" })
  })

  it("keeps a shared key alive until every resource is disposed", async () => {
    const cache = new NaosResourceCache({ keepAlive: 0 })
    const fetcher = vi.fn(async () => "shared")

    const left = fetchResource("shared-key", fetcher, { cache, lazy: false })
    const right = fetchResource("shared-key", fetcher, { cache, lazy: false })
    await waitForSnapshot(left, { data: "shared", status: "success" })
    await Promise.resolve()

    left.dispose()
    expect(right.snapshot()).toEqual({ data: "shared", status: "success" })

    right.dispose()
    expect(cache.snapshot("shared-key")).toEqual({ status: "pending" })
  })

  it("keeps cached data across refetch with keepAlive 0", async () => {
    const cache = new NaosResourceCache({ keepAlive: 0 })
    const fetcher = vi.fn(async () => (fetcher.mock.calls.length === 1 ? "first" : "second"))

    const resource = fetchResource("refetched", fetcher, { cache, lazy: false })
    await waitForSnapshot(resource, { data: "first", status: "success" })
    await Promise.resolve()

    await resource.refetch?.()

    expect(resource.snapshot()).toEqual({ data: "second", status: "success" })
  })

  it("treats a NaN keepAlive as the default window", async () => {
    vi.useFakeTimers()
    try {
      const cache = new NaosResourceCache({ keepAlive: Number.NaN })
      const resource = fetchResource("nan-window", async () => "kept", { cache, lazy: false })
      await waitForSnapshot(resource, { data: "kept", status: "success" })
      resource.dispose()

      expect(cache.snapshot("nan-window")).toEqual({ data: "kept", status: "success" })
      vi.advanceTimersByTime(300_000)
      expect(cache.snapshot("nan-window")).toEqual({ status: "pending" })
    } finally {
      vi.useRealTimers()
    }
  })

  it("deletes a key and aborts its in-flight fetch", async () => {
    const cache = new NaosResourceCache()
    let signal: AbortSignal | undefined
    fetchResource(
      "doomed",
      (_key, context) =>
        new Promise<string>(() => {
          signal = context.signal
        }),
      { cache, lazy: false },
    )
    await Promise.resolve()

    cache.delete("doomed")

    expect(signal?.aborted).toBe(true)
    expect(cache.snapshot("doomed")).toEqual({ status: "pending" })
  })

  it("resets a deleted key to pending and notifies remaining listeners", async () => {
    const cache = new NaosResourceCache()
    const listener = vi.fn()
    const resource = fetchResource("reset", async () => "cached", { cache, lazy: false })
    resource.subscribe(listener)
    await waitForSnapshot(resource, { data: "cached", status: "success" })
    listener.mockClear()

    cache.delete("reset")

    expect(listener).toHaveBeenCalledTimes(1)
    expect(resource.snapshot()).toEqual({ status: "pending" })
  })

  it("clears all entries and disposes active subscriptions", async () => {
    const cache = new NaosResourceCache()
    const dispose = vi.fn()
    const fetched = fetchResource("clear-fetch", async () => "cached", { cache, lazy: false })
    subscriptionResource(
      "clear-feed",
      (_key, { next }) => {
        next(null, "live")
        return dispose
      },
      { cache },
    )
    await waitForSnapshot(fetched, { data: "cached", status: "success" })

    cache.clear()

    expect(dispose).toHaveBeenCalledTimes(1)
    expect(cache.snapshot("clear-fetch")).toEqual({ status: "pending" })
    expect(cache.snapshot("clear-feed")).toEqual({ status: "pending" })
  })
})

describe("subscriptionResource", () => {
  it("accepts options without a data type next to a typed subscriber", () => {
    const cache = new NaosResourceCache()
    const options: NaosResourceSubscriptionOptions = { subscriptionKeepAlive: 0 }
    const subscriber: NaosResourceSubscriber<number, string> = (_key, { next }) => {
      next(null, 1)
      return () => {}
    }
    cache.attachSubscription("typed", "typed", subscriber, options)
    expect(cache.snapshot("typed")).toEqual({ data: 1, status: "success" })
    // @ts-expect-error -- the initial data has to fit the subscriber
    cache.attachSubscription("typed", "typed", subscriber, { initialData: "one" })
  })

  it("shares one subscription for equivalent keys", () => {
    const cache = new NaosResourceCache({ subscriptionKeepAlive: 0 })
    const dispose = vi.fn()
    const subscribe = vi.fn(() => dispose)

    const left = subscriptionResource(["messages", "general"], subscribe, { cache })
    const right = subscriptionResource(["messages", "general"], subscribe, { cache })

    expect(subscribe).toHaveBeenCalledTimes(1)

    left.dispose()
    expect(dispose).not.toHaveBeenCalled()

    right.dispose()
    expect(dispose).toHaveBeenCalledTimes(1)
  })

  it("updates resource state from subscription events", () => {
    const cache = new NaosResourceCache()
    const resource = subscriptionResource<string, string>(
      "feed",
      (_key, { next }) => {
        next(null, "ready")
        next(null, (current) => `${current}:again`)
        return () => {}
      },
      { cache },
    )

    expect(resource.snapshot()).toEqual({ data: "ready:again", status: "success" })
  })

  it("does not reset a running shared subscription to its initialData", () => {
    const cache = new NaosResourceCache()
    let push!: (value: string[]) => void
    const subscriber = (_key: string, { next }: { next: (e: null, v: string[]) => void }) => {
      push = (value) => next(null, value)
      return () => {}
    }
    const a = subscriptionResource<string[], string>("list", subscriber, {
      cache,
      initialData: [],
    })
    expect(a.snapshot()).toEqual({ status: "success", data: [] })
    push(["live-1", "live-2"])
    const b = subscriptionResource<string[], string>("list", subscriber, {
      cache,
      initialData: [],
    })
    expect(a.snapshot()).toEqual({ status: "success", data: ["live-1", "live-2"] })
    expect(b.snapshot()).toEqual({ status: "success", data: ["live-1", "live-2"] })
    a.dispose()
    b.dispose()
  })

  it("keeps optimistic data when another handle with initialData joins", () => {
    const cache = new NaosResourceCache()
    const subscriber = () => () => {}
    const a = subscriptionResource<number, string>("count", subscriber, {
      cache,
      initialData: 1,
    })
    void cache.mutate<number>("count", new Promise<number>(() => {}), { optimisticData: 2 })
    const b = subscriptionResource<number, string>("count", subscriber, {
      cache,
      initialData: 1,
    })
    expect(b.snapshot()).toEqual({ status: "success", data: 2 })
    a.dispose()
    b.dispose()
  })

  it("retains stale data when a subscription reports an error", () => {
    const cache = new NaosResourceCache()
    const error = new Error("offline")
    const resource = subscriptionResource<string, string, Error>(
      "feed",
      (_key, { next }) => {
        next(null, "ready")
        next(error)
        return () => {}
      },
      { cache },
    )

    expect(resource.snapshot()).toEqual({ data: "ready", error, status: "error" })
  })
})

describe("handle ownership", () => {
  function controlledFetcher() {
    const calls: Array<{
      resolve: (value: string) => void
      reject: (error: unknown) => void
      signal: AbortSignal
    }> = []
    const fetcher = vi.fn(
      (_key: string, context: { signal: AbortSignal }) =>
        new Promise<string>((resolve, reject) => {
          calls.push({ resolve, reject, signal: context.signal })
        }),
    )
    return { calls, fetcher }
  }

  it("does not abort a newer consumer's revalidation when an old handle is disposed late", async () => {
    const cache = new NaosResourceCache()
    const { calls, fetcher } = controlledFetcher()

    const a = fetchResource("user", fetcher, { cache })
    a.subscribe(() => {})
    calls[0]!.resolve("v1")
    await flush()
    expect(a.snapshot()).toEqual({ data: "v1", status: "success" })

    const b = fetchResource("user", fetcher, { cache })
    b.subscribe(() => {})
    expect(calls).toHaveLength(2)

    a.dispose()
    expect(calls[1]!.signal.aborted).toBe(false)

    calls[1]!.resolve("v2")
    await waitForSnapshot(b, { data: "v2", status: "success" })
  })

  it("releases a fetch handle at most once", async () => {
    const cache = new NaosResourceCache()
    const { calls, fetcher } = controlledFetcher()

    const first = cache.startFetch("once", "once", fetcher)
    cache.startFetch("once", "once", fetcher)
    first.release()
    first.release()

    expect(calls).toHaveLength(1)
    expect(calls[0]!.signal.aborted).toBe(false)
  })

  it("does not tear down a newer subscription when an old handle is disposed after clear", () => {
    const cache = new NaosResourceCache({ subscriptionKeepAlive: 0 })
    let active = 0
    const subscriber = vi.fn(() => {
      active += 1
      return () => {
        active -= 1
      }
    })

    const a = subscriptionResource("feed", subscriber, { cache })
    cache.clear()
    expect(active).toBe(0)

    const b = subscriptionResource("feed", subscriber, { cache })
    expect(active).toBe(1)

    a.dispose()
    expect(active).toBe(1)

    b.dispose()
    expect(active).toBe(0)
  })

  it("releases a cache-hit fetch handle at most once", () => {
    const cache = new NaosResourceCache({ keepAlive: 0 })
    cache.set("hit", { data: "cached", status: "success" })

    const handle = cache.startFetch("hit", "hit", async () => "fresh", {
      staleTime: Number.POSITIVE_INFINITY,
    })
    handle.release()
    cache.set("hit", { data: "newer", status: "success" })
    handle.release()

    expect(cache.snapshot("hit")).toEqual({ data: "newer", status: "success" })
  })

  it("keeps a live resource's entry when a stale resource is disposed after clear", async () => {
    const cache = new NaosResourceCache({ keepAlive: 0 })
    let active = 0
    const subscriber = () => {
      active += 1
      return () => {
        active -= 1
      }
    }

    const staleFetch = fetchResource("cleared", async () => "old", { cache })
    staleFetch.subscribe(() => {})
    const staleFeed = subscriptionResource("cleared-feed", subscriber, { cache })
    await flush()
    cache.clear()

    const liveFetch = fetchResource("cleared", async () => "new", { cache })
    liveFetch.subscribe(() => {})
    const liveFeed = subscriptionResource<string, string>(
      "cleared-feed",
      (_key, { next }) => {
        next(null, "live")
        return subscriber()
      },
      { cache },
    )
    await flush()

    staleFetch.dispose()
    staleFeed.dispose()

    expect(liveFetch.snapshot()).toEqual({ data: "new", status: "success" })
    expect(liveFeed.snapshot()).toEqual({ data: "live", status: "success" })
    expect(active).toBe(1)
  })

  it("lets a listener that starts another consumer join the in-flight fetch", async () => {
    const cache = new NaosResourceCache()
    const { calls, fetcher } = controlledFetcher()
    let joined: ReturnType<typeof fetchResource<string, string>> | undefined
    cache.subscribe("reentrant", () => {
      if (!joined) {
        joined = fetchResource("reentrant", fetcher, { cache })
        joined.subscribe(() => {})
      }
    })

    const first = fetchResource("reentrant", fetcher, { cache })
    first.subscribe(() => {})
    expect(calls).toHaveLength(1)

    first.dispose()
    expect(calls[0]!.signal.aborted).toBe(false)

    calls[0]!.resolve("shared")
    await flush()
    expect(joined!.snapshot()).toEqual({ data: "shared", status: "success" })
  })

  it("keeps cache writes the fetcher makes synchronously", async () => {
    const cache = new NaosResourceCache()
    const offline = new Error("offline")
    const resource = fetchResource(
      "disk-seeded",
      () => {
        cache.set("disk-seeded", { data: "from disk", status: "success" })
        return Promise.reject(offline)
      },
      { cache, initialData: "initial" },
    )
    resource.subscribe(() => {})
    await flush()

    expect(resource.snapshot()).toEqual({ data: "from disk", error: offline, status: "error" })
  })

  it("aborts the fetch when a listener refetched re-entrantly and the resource is disposed", async () => {
    const cache = new NaosResourceCache()
    const { calls, fetcher } = controlledFetcher()
    const resource = fetchResource("reentrant-refetch", fetcher, { cache })
    let refetched = false
    cache.subscribe("reentrant-refetch", () => {
      if (!refetched && resource.snapshot().fetching) {
        refetched = true
        void resource.refetch?.().catch(() => {})
      }
    })
    resource.subscribe(() => {})
    expect(refetched).toBe(true)

    resource.dispose()

    expect(calls.every((call) => call.signal.aborted)).toBe(true)
  })

  it("releases a fetch started while the resource is disposed re-entrantly", () => {
    const cache = new NaosResourceCache()
    const { calls, fetcher } = controlledFetcher()
    const resource = fetchResource("reentrant-dispose", fetcher, { cache })
    cache.subscribe("reentrant-dispose", () => {
      if (resource.snapshot().fetching) resource.dispose()
    })
    resource.subscribe(() => {})

    expect(calls).toHaveLength(1)
    expect(calls[0]!.signal.aborted).toBe(true)
  })

  it("joins the subscription when a listener opens another during a synchronous emit", () => {
    const cache = new NaosResourceCache({ subscriptionKeepAlive: 0 })
    let active = 0
    let nested: ReturnType<typeof subscriptionResource<string, string>> | undefined
    const subscriber = (_key: string, { next }: { next: (e: null, d: string) => void }) => {
      active += 1
      next(null, "hello")
      return () => {
        active -= 1
      }
    }
    cache.subscribe("sync-feed", () => {
      nested ??= subscriptionResource("sync-feed", subscriber, { cache })
    })

    const outer = subscriptionResource("sync-feed", subscriber, { cache })
    expect(active).toBe(1)

    outer.dispose()
    nested!.dispose()
    expect(active).toBe(0)
  })

  it("disposes the upstream when a subscription is released while starting", () => {
    const cache = new NaosResourceCache()
    const dispose = vi.fn()
    let deleted = false
    cache.subscribe("starting-feed", () => {
      if (deleted) return
      deleted = true
      cache.delete("starting-feed")
    })

    subscriptionResource<string, string>(
      "starting-feed",
      (_key, { next }) => {
        next(null, "first")
        return dispose
      },
      { cache },
    )

    expect(dispose).toHaveBeenCalledTimes(1)
  })

  it("does not leave a record behind when the subscriber throws", () => {
    const cache = new NaosResourceCache({ subscriptionKeepAlive: 0 })
    const failure = new Error("cannot connect")
    expect(() =>
      subscriptionResource(
        "broken-feed",
        () => {
          throw failure
        },
        { cache },
      ),
    ).toThrow(failure)

    const dispose = vi.fn()
    const subscriber = vi.fn(() => dispose)
    const retry = subscriptionResource("broken-feed", subscriber, { cache })
    expect(subscriber).toHaveBeenCalledTimes(1)
    retry.dispose()
    expect(dispose).toHaveBeenCalledTimes(1)
  })

  it("keeps a subscription opened during startup when the original subscriber throws", () => {
    const cache = new NaosResourceCache({ subscriptionKeepAlive: 0 })
    const failure = new Error("cannot finish connecting")
    let active = 0
    let calls = 0
    let nested: ReturnType<typeof subscriptionResource<string, string>> | undefined
    const subscriber = (_key: string, { next }: { next: (e: null, d: string) => void }) => {
      calls += 1
      const first = calls === 1
      active += 1
      next(null, "hello")
      if (first) {
        active -= 1
        throw failure
      }
      return () => {
        active -= 1
      }
    }
    cache.subscribe("flaky-feed", () => {
      nested ??= subscriptionResource("flaky-feed", subscriber, { cache })
    })

    expect(() => subscriptionResource("flaky-feed", subscriber, { cache })).toThrow(failure)

    expect(calls).toBe(2)
    expect(active).toBe(1)
    expect(nested!.snapshot()).toEqual({ data: "hello", status: "success" })
    nested!.dispose()
    expect(active).toBe(0)
  })

  it("reports a failed reconnect for joined consumers without touching their state", async () => {
    const reportError = vi.fn()
    vi.stubGlobal("reportError", reportError)
    try {
      const cache = new NaosResourceCache({ subscriptionKeepAlive: 0 })
      const failure = new Error("cannot connect")
      const retryFailure = new Error("still cannot connect")
      let calls = 0
      let nested: ReturnType<typeof subscriptionResource<string, string>> | undefined
      const subscriber = (_key: string, { next }: { next: (e: null, d: string) => void }) => {
        calls += 1
        next(null, "hello")
        throw calls === 1 ? failure : retryFailure
      }
      cache.subscribe("down-feed", () => {
        nested ??= subscriptionResource("down-feed", subscriber, { cache })
      })

      expect(() => subscriptionResource("down-feed", subscriber, { cache })).toThrow(failure)
      expect(calls).toBe(2)
      expect(nested!.snapshot()).toEqual({ data: "hello", status: "success" })
      await flush()
      expect(reportError).toHaveBeenCalledWith(retryFailure)

      const dispose = vi.fn()
      const retry = subscriptionResource("down-feed", () => dispose, { cache })
      retry.dispose()
      nested!.dispose()
      expect(dispose).toHaveBeenCalledTimes(1)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it("cuts off a failed attempt before reconnecting for joined consumers", () => {
    const cache = new NaosResourceCache({ subscriptionKeepAlive: 0 })
    const failure = new Error("half open")
    const attempts: Array<{ next: (e: null, d: string) => void; signal: AbortSignal }> = []
    let nested: ReturnType<typeof subscriptionResource<string, string>> | undefined
    const subscriber = (
      _key: string,
      context: { next: (e: null, d: string) => void; signal: AbortSignal },
    ) => {
      attempts.push(context)
      context.next(null, attempts.length === 1 ? "first" : "second")
      if (attempts.length === 1) throw failure
      return () => {}
    }
    cache.subscribe("half-open-feed", () => {
      nested ??= subscriptionResource("half-open-feed", subscriber, { cache })
    })

    expect(() => subscriptionResource("half-open-feed", subscriber, { cache })).toThrow(failure)
    expect(attempts).toHaveLength(2)
    expect(attempts[0]!.signal.aborted).toBe(true)
    expect(attempts[1]!.signal.aborted).toBe(false)

    attempts[0]!.next(null, "late")
    expect(nested!.snapshot()).toEqual({ data: "second", status: "success" })
    nested!.dispose()
    expect(attempts[1]!.signal.aborted).toBe(true)
  })

  it("starts a fresh subscription when an abort handler of a failed attempt opens a fallback", () => {
    const cache = new NaosResourceCache({ subscriptionKeepAlive: 0 })
    const failure = new Error("cannot connect")
    let calls = 0
    let inAbortHandler = false
    let fallback: ReturnType<typeof subscriptionResource<string, string>> | undefined
    const dispose = vi.fn()
    // The upstream is only reachable through the fallback path opened by the
    // abort handler; any other reconnect of the failed attempt fails again.
    const subscriber = (
      _key: string,
      { next, signal }: { next: (e: null, d: string) => void; signal: AbortSignal },
    ) => {
      calls += 1
      if (calls === 1) {
        signal.addEventListener("abort", () => {
          inAbortHandler = true
          try {
            fallback ??= subscriptionResource("fallback-feed", subscriber, { cache })
          } finally {
            inAbortHandler = false
          }
        })
        throw failure
      }
      if (!inAbortHandler) throw new Error("reconnect of the failed attempt")
      next(null, "fallback")
      return dispose
    }

    const reportError = vi.fn()
    vi.stubGlobal("reportError", reportError)
    try {
      expect(() => subscriptionResource("fallback-feed", subscriber, { cache })).toThrow(failure)
    } finally {
      vi.unstubAllGlobals()
    }
    expect(calls).toBe(2)
    expect(fallback!.snapshot()).toEqual({ data: "fallback", status: "success" })
    fallback!.dispose()
    expect(dispose).toHaveBeenCalledTimes(1)
  })

  it("releases the cache entry when the subscriber throws", () => {
    const cache = new NaosResourceCache({ keepAlive: 0 })
    expect(() =>
      subscriptionResource(
        "throwing-feed",
        () => {
          throw new Error("cannot connect")
        },
        { cache },
      ),
    ).toThrow()

    const retry = subscriptionResource<string, string>(
      "throwing-feed",
      (_key, { next }) => {
        next(null, "connected")
        return () => {}
      },
      { cache },
    )
    expect(retry.snapshot()).toEqual({ data: "connected", status: "success" })
    retry.dispose()

    expect(cache.snapshot("throwing-feed")).toEqual({ status: "pending" })
  })

  it("does not start a fetch when releasing the previous one disposes the resource", async () => {
    const cache = new NaosResourceCache()
    const { calls, fetcher } = controlledFetcher()
    const resource = fetchResource("dispose-on-refetch", fetcher, { cache })
    resource.subscribe(() => {})
    expect(calls).toHaveLength(1)
    cache.subscribe("dispose-on-refetch", () => {
      if (!resource.snapshot().fetching) resource.dispose()
    })

    await expect(resource.refetch!()).rejects.toThrow("disposed")
    expect(calls).toHaveLength(1)
  })

  it("keeps the fetching flag of a replacement fetch started by an abort handler", () => {
    const cache = new NaosResourceCache()
    const { calls, fetcher } = controlledFetcher()
    const first = fetchResource("abort-restart", fetcher, { cache })
    first.subscribe(() => {})
    let replacement: ReturnType<typeof fetchResource<string, string>> | undefined
    calls[0]!.signal.addEventListener("abort", () => {
      replacement = fetchResource("abort-restart", fetcher, { cache })
      replacement.subscribe(() => {})
    })

    first.dispose()

    expect(calls).toHaveLength(2)
    expect(calls[1]!.signal.aborted).toBe(false)
    expect(replacement!.snapshot()).toEqual({ fetching: true, status: "pending" })
    replacement!.dispose()
  })

  it("releases a subscription handle at most once", () => {
    const cache = new NaosResourceCache()
    const dispose = vi.fn()

    const release = cache.attachSubscription("twice", "twice", () => dispose)
    cache.attachSubscription("twice", "twice", () => dispose)
    release()
    release()

    expect(dispose).not.toHaveBeenCalled()
  })

  it("keeps the newer fetch registered when a superseded fetch settles", async () => {
    const cache = new NaosResourceCache()
    const { calls, fetcher } = controlledFetcher()

    const list = fetchResource("todos", fetcher, { cache })
    list.subscribe(() => {})
    void list.refetch?.().catch(() => {})
    expect(calls).toHaveLength(2)
    expect(calls[0]!.signal.aborted).toBe(true)

    calls[0]!.reject(new DOMException("aborted", "AbortError"))
    await flush()

    const badge = fetchResource("todos", fetcher, { cache })
    badge.subscribe(() => {})
    expect(calls).toHaveLength(2)

    calls[1]!.resolve("new")
    await waitForSnapshot(list, { data: "new", status: "success" })
    expect(badge.snapshot()).toEqual({ data: "new", status: "success" })
  })

  it("never lets an orphaned fetch overwrite newer data", async () => {
    const cache = new NaosResourceCache()
    const { calls, fetcher } = controlledFetcher()

    const list = fetchResource("todos", fetcher, { cache })
    list.subscribe(() => {})
    void list.refetch?.().catch(() => {})
    calls[0]!.reject(new DOMException("aborted", "AbortError"))
    await flush()

    const badge = fetchResource("todos", fetcher, { cache })
    badge.subscribe(() => {})
    calls.at(-1)!.resolve("new")
    await flush()
    calls[1]!.resolve("old")
    await flush()

    expect(cache.snapshot("todos")).toEqual({ data: "new", status: "success" })
  })

  it("aborts the replacement fetch once every handle is disposed", async () => {
    const cache = new NaosResourceCache()
    const { calls, fetcher } = controlledFetcher()

    const list = fetchResource("todos", fetcher, { cache })
    list.subscribe(() => {})
    void list.refetch?.().catch(() => {})
    calls[0]!.reject(new DOMException("aborted", "AbortError"))
    await flush()

    list.dispose()
    expect(calls[1]!.signal.aborted).toBe(true)

    calls[1]!.resolve("late")
    await flush()
    expect(cache.snapshot("todos")).not.toMatchObject({ data: "late" })
  })
})

describe("listener isolation", () => {
  it("keeps a successful fetch successful when a listener throws", async () => {
    const reportError = vi.fn()
    vi.stubGlobal("reportError", reportError)
    try {
      const cache = new NaosResourceCache()
      const failure = new Error("render bug")
      const resource = fetchResource("f", async () => "ok", { cache })
      const later = vi.fn()
      resource.subscribe(() => {
        if (resource.snapshot().status === "success") throw failure
      })
      resource.subscribe(later)

      await waitForSnapshot(resource, { data: "ok", status: "success" })

      expect(later).toHaveBeenCalledTimes(1)
      expect(reportError).toHaveBeenCalledWith(failure)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it("notifies every listener on delete when one throws and reports afterwards", async () => {
    const reportError = vi.fn()
    vi.stubGlobal("reportError", reportError)
    try {
      const cache = new NaosResourceCache()
      const failure = new Error("boom")
      const later = vi.fn(() => {
        expect(reportError).not.toHaveBeenCalled()
      })
      cache.set("k", { data: 1, status: "success" })
      cache.subscribe("k", () => {
        throw failure
      })
      cache.subscribe("k", later)

      cache.delete("k")

      expect(later).toHaveBeenCalledTimes(1)
      expect(later).toHaveReturned()
      expect(reportError).not.toHaveBeenCalled()
      await Promise.resolve()
      expect(reportError).toHaveBeenCalledWith(failure)
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

describe("subscriptionKeepAlive grace period", () => {
  it("reuses a 0-reference subscription during the default 500ms grace period without re-subscribing", () => {
    vi.useFakeTimers()
    try {
      const cache = new NaosResourceCache()
      const dispose = vi.fn()
      let push!: (value: string) => void
      const subscriber = vi.fn((_key: string, { next }: { next: (e: null, v: string) => void }) => {
        push = (value) => next(null, value)
        next(null, "initial")
        return dispose
      })

      const first = subscriptionResource<string, string>("feed", subscriber, { cache })
      expect(subscriber).toHaveBeenCalledTimes(1)
      first.dispose()

      // Still alive during the 500ms grace period.
      vi.advanceTimersByTime(499)
      expect(dispose).not.toHaveBeenCalled()

      // Updates arriving during the grace period keep the cached data fresh.
      push("updated-while-idle")

      // Re-attaching before expiry cancels teardown and reuses the upstream.
      const second = subscriptionResource<string, string>("feed", subscriber, { cache })
      expect(subscriber).toHaveBeenCalledTimes(1)
      expect(second.snapshot()).toEqual({ data: "updated-while-idle", status: "success" })

      // Advancing past the original deadline does not tear down the active handle.
      vi.advanceTimersByTime(1000)
      expect(dispose).not.toHaveBeenCalled()

      // Disposing the second handle starts a fresh 500ms grace window.
      second.dispose()
      vi.advanceTimersByTime(499)
      expect(dispose).not.toHaveBeenCalled()
      vi.advanceTimersByTime(1)
      expect(dispose).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it("supports per-resource subscriptionKeepAlive overrides including 0 and Infinity", () => {
    vi.useFakeTimers()
    try {
      const cache = new NaosResourceCache({ subscriptionKeepAlive: 1000 })
      const immediateDispose = vi.fn()
      const immediate = subscriptionResource("immediate", () => immediateDispose, {
        cache,
        subscriptionKeepAlive: 0,
      })
      immediate.dispose()
      expect(immediateDispose).toHaveBeenCalledTimes(1)

      const stickyDispose = vi.fn()
      const sticky = subscriptionResource("sticky", () => stickyDispose, {
        cache,
        subscriptionKeepAlive: Number.POSITIVE_INFINITY,
      })
      sticky.dispose()
      vi.advanceTimersByTime(60_000)
      expect(stickyDispose).not.toHaveBeenCalled()

      cache.delete("sticky")
      expect(stickyDispose).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it("immediately aborts grace-period subscriptions and clears timers on cache.clear() and cache.dispose()", () => {
    vi.useFakeTimers()
    try {
      const cache = new NaosResourceCache({ subscriptionKeepAlive: 5_000 })
      const disposeA = vi.fn()
      const disposeB = vi.fn()
      const a = subscriptionResource("a", () => disposeA, { cache })
      const b = subscriptionResource("b", () => disposeB, { cache })
      a.dispose()
      b.dispose()

      expect(disposeA).not.toHaveBeenCalled()
      expect(disposeB).not.toHaveBeenCalled()
      expect(vi.getTimerCount()).toBe(2)

      cache.dispose()
      expect(disposeA).toHaveBeenCalledTimes(1)
      expect(disposeB).toHaveBeenCalledTimes(1)
      expect(vi.getTimerCount()).toBe(0)

      // Advancing timers later does not double-dispose anything.
      vi.advanceTimersByTime(10_000)
      expect(disposeA).toHaveBeenCalledTimes(1)
      expect(disposeB).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it("evicts the cache entry after both subscriptionKeepAlive and keepAlive expire", () => {
    vi.useFakeTimers()
    try {
      const cache = new NaosResourceCache({ keepAlive: 200, subscriptionKeepAlive: 500 })
      const dispose = vi.fn()
      const res = subscriptionResource<string, string>(
        "evict-after-grace",
        (_key, { next }) => {
          next(null, "live")
          return dispose
        },
        { cache },
      )
      res.dispose()

      vi.advanceTimersByTime(499)
      expect(dispose).not.toHaveBeenCalled()
      expect(cache.snapshot("evict-after-grace")).toEqual({ data: "live", status: "success" })

      vi.advanceTimersByTime(1)
      expect(dispose).toHaveBeenCalledTimes(1)
      expect(cache.snapshot("evict-after-grace")).toEqual({ data: "live", status: "success" })

      vi.advanceTimersByTime(199)
      expect(cache.snapshot("evict-after-grace")).toEqual({ data: "live", status: "success" })

      vi.advanceTimersByTime(1)
      expect(cache.snapshot("evict-after-grace")).toEqual({ status: "pending" })
    } finally {
      vi.useRealTimers()
    }
  })
})

describe("structural sharing and equality bail-out", () => {
  it("preserves unchanged subtrees and root references in replaceEqualDeep", () => {
    const prev = {
      meta: { total: 2, page: 1 },
      items: [
        { id: 1, title: "Alpha" },
        { id: 2, title: "Beta" },
      ],
    }
    const equalNext = {
      meta: { total: 2, page: 1 },
      items: [
        { id: 1, title: "Alpha" },
        { id: 2, title: "Beta" },
      ],
    }
    expect(replaceEqualDeep(prev, equalNext)).toBe(prev)

    const partialNext = {
      meta: { total: 2, page: 1 },
      items: [
        { id: 1, title: "Alpha" },
        { id: 2, title: "Beta edited" },
      ],
    }
    const shared = replaceEqualDeep(prev, partialNext)
    expect(shared).not.toBe(prev)
    expect(shared.meta).toBe(prev.meta)
    expect(shared.items).not.toBe(prev.items)
    expect(shared.items[0]).toBe(prev.items[0])
    expect(shared.items[1]).toEqual({ id: 2, title: "Beta edited" })
  })

  it("bails out cleanly on non-plain objects, symbol properties, and prototype mismatches", () => {
    class Box {
      constructor(readonly value: number) {}
    }
    const customNullProto = Object.create(null) as object
    const customProtoA = Object.assign(Object.create(customNullProto) as Record<string, number>, {
      value: 1,
    })
    const customProtoB = Object.assign(Object.create(customNullProto) as Record<string, number>, {
      value: 1,
    })

    const cases: Array<[unknown, unknown]> = [
      [new Date(1000), new Date(1000)],
      [/abc/g, /abc/g],
      [new Map([["a", 1]]), new Map([["a", 1]])],
      [new Set([1, 2]), new Set([1, 2])],
      [new ArrayBuffer(4), new ArrayBuffer(4)],
      [new Uint8Array([1, 2]), new Uint8Array([1, 2])],
      [new Box(1), new Box(1)],
      [customProtoA, customProtoB],
      [Object.assign(Object.create(null) as Record<string, number>, { a: 1 }), { a: 1 }],
    ]
    for (const [prev, next] of cases) {
      expect(replaceEqualDeep(prev, next)).toBe(next)
    }

    // Null-prototype objects with identical shape share identity.
    const nullPrev = Object.assign(Object.create(null) as Record<string, number>, { a: 1 })
    const nullNext = Object.assign(Object.create(null) as Record<string, number>, { a: 1 })
    expect(replaceEqualDeep(nullPrev, nullNext)).toBe(nullPrev)

    // Cross-realm plain objects from the same realm share identity.
    const realmPair = runInNewContext("[{ a: 1 }, { a: 1 }]") as [
      Record<string, number>,
      Record<string, number>,
    ]
    expect(replaceEqualDeep(realmPair[0], realmPair[1])).toBe(realmPair[0])

    // Objects with symbol properties bail out cleanly.
    const sym = Symbol("k")
    const symPrev = { a: 1, [sym]: 1 }
    const symNext = { a: 1, [sym]: 2 }
    expect(replaceEqualDeep(symPrev, symNext)).toBe(symNext)

    // Own __proto__ property is preserved safely without mutating Object.prototype.
    const protoPrev = JSON.parse('{"__proto__":{"a":1},"x":1}') as Record<string, unknown>
    const protoNext = JSON.parse('{"__proto__":{"a":1},"x":2}') as Record<string, unknown>
    const protoResult = replaceEqualDeep(protoPrev, protoNext)
    expect(Object.prototype.hasOwnProperty.call(protoResult, "__proto__")).toBe(true)
    expect(protoResult.__proto__).toBe(protoPrev.__proto__)
  })

  it("returns next untouched when either value contains a cycle", () => {
    type Graph = Record<string, unknown>
    const self = (value: number): Graph => {
      const a: Graph = { value, keep: { label: "keep" } }
      a.self = a
      return a
    }
    const mutual = (value: number): Graph => {
      const a: Graph = { keep: { label: "keep" } }
      const b: Graph = { value, a }
      a.b = b
      return a
    }
    const inArray = (value: number): Graph => {
      const list: unknown[] = [{ label: "keep" }, value]
      list.push(list)
      return { list }
    }
    const nested = (value: number): Graph => {
      const parent: Graph = { name: "parent" }
      parent.children = [{ value, meta: { parent } }]
      return { keep: { label: "keep" }, tree: { parent } }
    }

    for (const create of [self, mutual, inArray, nested]) {
      const prev = create(1)
      for (const next of [create(1), create(2)]) {
        expect(replaceEqualDeep(prev, next)).toBe(next)
      }
    }

    const looped = self(1)
    expect((replaceEqualDeep(self(1), looped) as Graph).self).toBe(looped)

    // Only prev is cyclic.
    const finite = { value: 1, keep: { label: "keep" }, self: { value: 1, self: { value: 1 } } }
    expect(replaceEqualDeep(self(1), finite)).toBe(finite)
  })

  it("returns next untouched when a value new in next refers back to it", () => {
    type Graph = Record<string, unknown>
    const keep = { label: "keep" }
    const added: Graph = { keep: { ...keep } }
    added.self = added
    expect(replaceEqualDeep({ keep }, added)).toBe(added)

    const replaced: Graph = { keep: { ...keep } }
    replaced.child = { items: [{ parent: replaced }] }
    expect(replaceEqualDeep({ keep, child: null }, replaced)).toBe(replaced)

    const appended: unknown[] = [{ ...keep }]
    appended.push(appended)
    expect(replaceEqualDeep([keep], appended)).toBe(appended)
  })

  it("still shares repeated references that form no cycle", () => {
    const shared = { id: 1 }
    const prevDag = { list: [shared, shared], again: { shared } }
    const nextShared = { id: 1 }
    const nextDag = { list: [nextShared, nextShared], again: { shared: nextShared } }
    expect(replaceEqualDeep(prevDag, nextDag)).toBe(prevDag)

    const extra = { shared: nextShared }
    const changed = { ...nextDag, extra: [extra, extra] }
    const result = replaceEqualDeep(prevDag, changed)
    expect(result).not.toBe(changed)
    expect(result).toEqual(changed)
    expect(result.list).toBe(prevDag.list)
    expect(result.again).toBe(prevDag.again)
    expect(result.extra).toBe(changed.extra)
  })

  it.each(["id", "_id", "key"])("keeps list items with the same %s when they move", (name) => {
    const item = (known: unknown, title = `Item ${known}`) => ({ [name]: known, title })
    const prev = [item(1), item("b"), item(3n)]
    const [one, b, three] = prev

    const added = replaceEqualDeep(prev, [item(0), item(1), item("b"), item(3n)])
    expect(added).toEqual([item(0), one, b, three])
    expect(added.slice(1).map((entry, index) => entry === prev[index])).toEqual([true, true, true])

    const removed = replaceEqualDeep(prev, [item("b"), item(3n)])
    expect(removed[0]).toBe(b)
    expect(removed[1]).toBe(three)

    const changed = replaceEqualDeep(prev, [item(3n), item("b", "New"), item(1)])
    expect(changed).toEqual([item(3n), item("b", "New"), item(1)])
    expect(changed[0]).toBe(three)
    expect(changed[2]).toBe(one)
  })

  it("uses the first of id, _id and key that can be one", () => {
    const item = { id: { external: "A" }, _id: "a" }
    const prev = [item, { id: null, _id: Number.NaN, key: 1 }]
    const next = structuredClone([{ id: 0 }, ...prev])
    expect(replaceEqualDeep(prev, next)[1]).toBe(item)
    expect(replaceEqualDeep(prev, next)[2]).toBe(prev[1])
  })

  it("shares what is equal inside a list item that moved and changed", () => {
    const prev = [{ id: 1 }, { id: 2, tags: ["a"], author: { name: "Ada" } }]
    const next = [{ id: 2, tags: ["a", "b"], author: { name: "Ada" } }]
    const [shared] = replaceEqualDeep(prev, next)
    expect(shared).toEqual(next[0])
    expect((shared as { author: object }).author).toBe(prev[1]!.author)
  })

  it("gives the right result for lists with repeated, missing or odd keys", () => {
    const lists: unknown[][] = [
      [{ id: 1, a: 1 }, { id: 1, a: 2 }, { id: 2 }],
      [
        { id: 1, a: 2 },
        { id: 1, a: 1 },
      ],
      [{ a: 1 }, { id: 1, a: 2 }, "text", null],
      [{ id: null, a: 1 }, { id: {}, a: 2 }, { id: NaN }, { id: "1", a: 1 }],
      [],
      // Holes stay holes, also at the end.
      Array.from({ length: 2 }),
      Object.assign([{ id: 2 }], { length: 3 }),
      // oxlint-disable-next-line no-sparse-arrays
      [, { id: 1, a: 1 }],
    ]
    for (const prev of lists) {
      for (const next of lists) {
        const [before, after] = [structuredClone(prev), structuredClone(next)]
        const shared = replaceEqualDeep(prev, next)
        expect(shared).toStrictEqual(after)
        expect(Object.keys(shared)).toEqual(Object.keys(after))
        expect([prev, next]).toStrictEqual([before, after])
      }
    }
  })

  it("reads each item of a list with repeated ids or shared objects once", () => {
    let reads = 0
    const counted = (id: number, n: number) => ({
      id,
      get n() {
        reads += 1
        return n
      },
    })
    const size = 50
    const repeated = (offset: number) =>
      Array.from({ length: size }, (_, index) => counted(1, index + offset))
    replaceEqualDeep(repeated(0), [{ id: 2 }, ...repeated(1)])
    // Two for comparing and copying a changed value on each side.
    expect(reads).toBeLessThanOrEqual(4 * size)

    reads = 0
    const choices = Array.from({ length: size }, (_, index) => counted(index, index))
    const rows = Array.from({ length: size }, (_, id) => ({ id, choices }))
    const added = replaceEqualDeep([], rows)
    expect(added[0]!.choices).toBe(choices)
    expect(reads).toBe(size)

    reads = 0
    const list = rows.map(({ id }) => ({ id: id + size, choices }))
    replaceEqualDeep({ rows }, { alias: list, rows: list })
    expect(reads).toBeLessThanOrEqual(2 * size)
  })

  it("keeps cycles in list items that moved", () => {
    type Row = { id: number; list?: Row[]; inner?: { list?: Row[] } }
    const row: Row = { id: 1 }
    const next: Row[] = [{ id: 2 }, row]
    row.list = next
    const shared = replaceEqualDeep([row], next)
    expect(shared[1]!.list).toBe(shared)

    // The old row refers to itself, a copy of it in the new list to the old one.
    const old: Row & { self?: Row } = { id: 1 }
    old.self = old
    const copied = replaceEqualDeep([old], [{ id: 2 }, { ...old }])
    expect(copied[1]!.self).toBe(old)
    expect(copied[1]).not.toBe(old)

    const inner: Row["inner"] = {}
    const nested: Row[] = [{ id: 2 }, { id: 1, inner }]
    inner.list = nested
    const sharedNested = replaceEqualDeep([{ id: 1, inner }], nested)
    expect(sharedNested[1]!.inner!.list).toBe(sharedNested)
  })

  it("finds a list item that made room for a hole", () => {
    const prev = [{ id: 1 }]
    // oxlint-disable-next-line no-sparse-arrays
    expect(replaceEqualDeep(prev, [, { id: 1 }])[1]).toBe(prev[0])
  })

  it("doesn't read the id of class instances and of items that are the same", () => {
    class Row {
      get id() {
        throw new Error("Not loaded.")
      }
    }
    const next = [new Row(), new Row()]
    expect(replaceEqualDeep([{ id: 1 }, new Row()], next)).toEqual(next)

    const same = {
      get id(): number {
        throw new Error("Not loaded.")
      },
    }
    const shared = replaceEqualDeep([same, { id: 1 }], [same, { id: 2 }])
    expect(shared[0]).toBe(same)
    expect(shared[1]).toEqual({ id: 2 })
  })

  it("takes arrays with named properties as they are", () => {
    const [prev, next] = ["a1", "b a1"].map((text) => /a(\d)/.exec(text)!)
    expect([...prev!]).toEqual([...next!])
    expect(replaceEqualDeep(prev, next)).toBe(next)
    expect(replaceEqualDeep({ match: prev }, { match: next }).match).toBe(next)
    // Without items, with holes, and with names that look like an index.
    const empty = Object.assign([], { total: 1 })
    const sparse = Object.assign([], { length: 1, total: 1 })
    for (const named of [empty, sparse, Object.assign([1], { 4294967295: 1 })]) {
      expect(replaceEqualDeep([...named], named)).toBe(named)
    }
    const negative = Object.assign([], { "-1": 1 })
    expect(replaceEqualDeep([], negative)).toBe(negative)
    // The class for copies isn't read from the old array.
    const odd = Object.assign([1, 2], { constructor: "metadata" })
    expect(replaceEqualDeep(odd, [1, 3])).toEqual([1, 3])
    // The name is gone.
    expect(Object.keys(replaceEqualDeep(Object.assign([1], { total: 1 }), [1]))).toEqual(["0"])
  })

  it("returns arrays of this realm when the old one is from another", () => {
    const prev = runInNewContext("[{ id: 1 }, { id: 2 }]") as { id: number }[]
    const shared = replaceEqualDeep(prev, [prev[0]!, { id: 3 }])
    expect(shared).toBeInstanceOf(Array)
    expect(shared[0]).toBe(prev[0])
  })

  it("preserves unchanged references across SWR refetches and skips identical write notifications", async () => {
    const cache = new NaosResourceCache()
    let calls = 0
    const resource = fetchResource(
      "profile",
      async () => {
        calls += 1
        return {
          user: { name: "Ada" },
          stats: { count: calls === 1 ? 1 : 1 },
        }
      },
      { cache, lazy: false },
    )
    await waitForSnapshot(resource, {
      status: "success",
      data: { user: { name: "Ada" }, stats: { count: 1 } },
    })
    const initialData = resource.snapshot().data!

    await resource.refetch!()
    expect(resource.snapshot().data).toBe(initialData)

    // Direct set / subscription pushes with deeply equal payloads skip notifications.
    const listener = vi.fn()
    const unsub = resource.subscribe(listener)
    cache.set("profile", {
      status: "success",
      data: { user: { name: "Ada" }, stats: { count: 1 } },
    })
    expect(listener).not.toHaveBeenCalled()
    expect(resource.snapshot().data).toBe(initialData)

    // Partial update notifies once and keeps unchanged sub-objects identical.
    cache.set("profile", {
      status: "success",
      data: { user: { name: "Ada" }, stats: { count: 2 } },
    })
    expect(listener).toHaveBeenCalledTimes(1)
    expect(resource.snapshot().data?.user).toBe(initialData.user)
    expect(resource.snapshot().data?.stats).toEqual({ count: 2 })

    unsub()
    resource.dispose()
  })

  it("allows opting out of structural sharing on the cache or per resource", async () => {
    const cacheNoShare = new NaosResourceCache({ structuralSharing: false })
    const listener = vi.fn()
    cacheNoShare.set("k", { status: "success", data: { a: 1 } })
    const firstRef = cacheNoShare.snapshot<{ a: number }>("k").data
    cacheNoShare.subscribe("k", listener)

    const nextObj = { a: 1 }
    cacheNoShare.set("k", { status: "success", data: nextObj })
    expect(cacheNoShare.snapshot("k").data).toBe(nextObj)
    expect(cacheNoShare.snapshot("k").data).not.toBe(firstRef)
    expect(listener).toHaveBeenCalledTimes(1)

    // Per-resource opt-out overrides a cache with structuralSharing enabled.
    const sharedCache = new NaosResourceCache()
    const freshA = { count: 1 }
    const freshB = { count: 1 }
    let attempt = 0
    const res = fetchResource(
      "opt-out",
      async () => {
        attempt += 1
        return attempt === 1 ? freshA : freshB
      },
      { cache: sharedCache, lazy: false, structuralSharing: false },
    )
    await waitForSnapshot(res, { status: "success", data: { count: 1 } })
    expect(res.snapshot().data).toBe(freshA)

    await res.refetch!()
    expect(res.snapshot().data).toBe(freshB)
    res.dispose()
  })
})

describe("single shared eviction timer", () => {
  it("uses at most one active setTimeout across hundreds of idle cache entries", () => {
    vi.useFakeTimers()
    try {
      const cache = new NaosResourceCache({ keepAlive: 100 })
      const setTimeoutSpy = vi.spyOn(globalThis, "setTimeout")

      for (let i = 0; i < 200; i += 1) {
        const release = cache.retain(`key-${i}`)
        cache.set(`key-${i}`, { status: "success", data: i })
        release()
      }

      expect(vi.getTimerCount()).toBe(1)
      expect(setTimeoutSpy).toHaveBeenCalledTimes(1)

      vi.advanceTimersByTime(99)
      expect(cache.snapshot("key-0")).toEqual({ status: "success", data: 0 })
      expect(cache.snapshot("key-199")).toEqual({ status: "success", data: 199 })

      vi.advanceTimersByTime(1)
      expect(cache.snapshot("key-0")).toEqual({ status: "pending" })
      expect(cache.snapshot("key-199")).toEqual({ status: "pending" })
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.restoreAllMocks()
      vi.useRealTimers()
    }
  })

  it("evicts staggered entries in FIFO order with one timer that re-arms when it fires", () => {
    vi.useFakeTimers()
    try {
      const cache = new NaosResourceCache({ keepAlive: 100 })
      const setTimeoutSpy = vi.spyOn(globalThis, "setTimeout")

      const releaseA = cache.retain("a")
      cache.set("a", { status: "success", data: "a" })
      releaseA()
      expect(setTimeoutSpy).toHaveBeenCalledTimes(1)

      vi.advanceTimersByTime(30)
      const releaseB = cache.retain("b")
      cache.set("b", { status: "success", data: "b" })
      releaseB()

      vi.advanceTimersByTime(30)
      const releaseC = cache.retain("c")
      cache.set("c", { status: "success", data: "c" })
      releaseC()
      // Still only the single head timer.
      expect(vi.getTimerCount()).toBe(1)
      expect(setTimeoutSpy).toHaveBeenCalledTimes(1)

      // Cancelling non-head entry "b" does not re-arm the head timer.
      const unsubB = cache.subscribe("b", () => {})
      expect(setTimeoutSpy).toHaveBeenCalledTimes(1)

      // Neither does cancelling head entry "a". The timer fires for it at t=100
      // and arms itself for "c" (at t=160).
      const unsubA = cache.subscribe("a", () => {})
      expect(vi.getTimerCount()).toBe(1)
      expect(setTimeoutSpy).toHaveBeenCalledTimes(1)

      vi.advanceTimersByTime(99) // t = 159
      expect(vi.getTimerCount()).toBe(1)
      expect(setTimeoutSpy).toHaveBeenCalledTimes(2)
      expect(cache.snapshot("c")).toEqual({ status: "success", data: "c" })

      vi.advanceTimersByTime(1) // t = 160
      expect(cache.snapshot("c")).toEqual({ status: "pending" })
      expect(cache.snapshot("a")).toEqual({ status: "success", data: "a" })
      expect(cache.snapshot("b")).toEqual({ status: "success", data: "b" })
      expect(vi.getTimerCount()).toBe(0)

      unsubA()
      unsubB()
      expect(vi.getTimerCount()).toBe(1)
      cache.dispose()
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.restoreAllMocks()
      vi.useRealTimers()
    }
  })
})

async function flush(): Promise<void> {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    await Promise.resolve()
  }
}

async function waitForSnapshot(
  resource: { snapshot(): unknown },
  expected: unknown,
): Promise<void> {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    if (JSON.stringify(resource.snapshot()) === JSON.stringify(expected)) {
      return
    }
    await Promise.resolve()
  }
  expect(resource.snapshot()).toEqual(expected)
}
