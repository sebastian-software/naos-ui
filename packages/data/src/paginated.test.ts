import { describe, expect, it, vi } from "vitest"

import { bindResource, paginatedResource, type NaosPageResult } from "./index.js"

type Row = { id: number; label: string }

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

describe("paginatedResource", () => {
  it("treats null, undefined, and false keys as disabled", async () => {
    const fetcher = vi.fn()
    for (const key of [null, undefined, false] as const) {
      const resource = paginatedResource(key, fetcher)
      expect(resource.key).toBeUndefined()
      expect(resource.snapshot()).toEqual({
        status: "pending",
        items: [],
        hasMore: false,
        hasPrevious: false,
        fetching: false,
        fetchingMore: false,
        fetchingPrevious: false,
      })
      const unsub = resource.subscribe(() => {})
      await resource.loadMore()
      await resource.loadPrevious()
      await resource.refetch()
      unsub()
      resource.dispose()
    }
    expect(fetcher).not.toHaveBeenCalled()
  })

  it("fetches lazily on subscribe, paginates forward via cursors, and coalesces concurrent loadMore calls", async () => {
    const page1 = deferred<NaosPageResult<Row, number>>()
    const page2 = deferred<NaosPageResult<Row, number>>()
    const fetcher = vi.fn((_key: readonly [string, string], ctx) => {
      if (ctx.direction === "initial") return page1.promise
      return page2.promise
    })

    const resource = paginatedResource(["feed", "all"] as const, fetcher)
    expect(fetcher).not.toHaveBeenCalled()

    const snapshots: number[] = []
    const unbind = bindResource(resource, (snap) => {
      snapshots.push(snap.items.length)
    })

    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(fetcher.mock.calls[0]?.[1]).toMatchObject({ direction: "initial", cursor: undefined })
    expect(resource.snapshot().fetching).toBe(true)

    page1.resolve({
      items: [
        { id: 1, label: "One" },
        { id: 2, label: "Two" },
      ],
      nextCursor: 2,
      totalCount: 4,
    })
    await Promise.resolve()
    await Promise.resolve()

    expect(resource.snapshot()).toMatchObject({
      status: "success",
      hasMore: true,
      hasPrevious: false,
      fetching: false,
      fetchingMore: false,
      totalCount: 4,
    })
    expect(resource.snapshot().items.map((r) => r.id)).toEqual([1, 2])

    // Concurrent loadMore() calls coalesce into a single in-flight request.
    const firstMore = resource.loadMore()
    const secondMore = resource.loadMore()
    expect(firstMore).toBe(secondMore)
    expect(fetcher).toHaveBeenCalledTimes(2)
    expect(fetcher.mock.calls[1]?.[1]).toMatchObject({ direction: "next", cursor: 2 })
    expect(resource.snapshot().fetchingMore).toBe(true)

    page2.resolve({
      items: [
        { id: 3, label: "Three" },
        { id: 4, label: "Four" },
      ],
      nextCursor: null,
      totalCount: 4,
    })
    await firstMore

    expect(resource.snapshot()).toMatchObject({
      status: "success",
      hasMore: false,
      fetchingMore: false,
      totalCount: 4,
    })
    expect(resource.snapshot().items.map((r) => r.id)).toEqual([1, 2, 3, 4])

    // Calling loadMore when hasMore is false is a no-op.
    await resource.loadMore()
    expect(fetcher).toHaveBeenCalledTimes(2)
    expect(snapshots.at(-1)).toBe(4)

    unbind()
    resource.dispose()
  })

  it("supports bidirectional loadPrevious prepends and dedupeBy across cursor overlap", async () => {
    const fetcher = vi.fn(
      async (
        _key: string,
        ctx: { direction: string; cursor?: string },
      ): Promise<NaosPageResult<Row>> => {
        if (ctx.direction === "initial") {
          return {
            items: [
              { id: 10, label: "Ten" },
              { id: 11, label: "Eleven" },
            ],
            prevCursor: "before-10",
            nextCursor: "after-11",
          }
        }
        if (ctx.direction === "previous") {
          return {
            items: [
              { id: 8, label: "Eight" },
              { id: 9, label: "Nine" },
              { id: 10, label: "Ten-dup" },
            ],
            prevCursor: null,
          }
        }
        return {
          items: [
            { id: 11, label: "Eleven-dup" },
            { id: 12, label: "Twelve" },
          ],
          nextCursor: null,
        }
      },
    )

    const resource = paginatedResource("chat-room-1", fetcher, {
      lazy: false,
      dedupeBy: (row) => row.id,
    })
    await vi.waitFor(() => expect(resource.snapshot().status).toBe("success"))

    await resource.loadPrevious()
    expect(resource.snapshot().items).toEqual([
      { id: 8, label: "Eight" },
      { id: 9, label: "Nine" },
      { id: 10, label: "Ten" },
      { id: 11, label: "Eleven" },
    ])
    expect(resource.snapshot().hasPrevious).toBe(false)
    expect(resource.snapshot().hasMore).toBe(true)

    await resource.loadMore()
    expect(resource.snapshot().items.map((r) => r.id)).toEqual([8, 9, 10, 11, 12])
    expect(resource.snapshot().hasMore).toBe(false)

    resource.dispose()
  })

  it("keeps items that didn't change when it refetches", async () => {
    let title = "b"
    const feed = paginatedResource("refetch-items", async () => ({
      items: [
        { id: 1, title: "a" },
        { id: 2, title },
      ],
    }))
    await feed.refetch()
    const { items } = feed.snapshot()
    await feed.refetch()
    expect(feed.snapshot().items).toBe(items)
    title = "c"
    await feed.refetch()
    expect(feed.snapshot().items[0]).toBe(items[0])
    expect(feed.snapshot().items[1]).toEqual({ id: 2, title: "c" })
    feed.dispose()
  })

  it("aborts stale in-flight page requests on refetch and dispose without erroring", async () => {
    const signals: AbortSignal[] = []
    const staleMore = deferred<NaosPageResult<Row>>()
    let call = 0
    const fetcher = vi.fn((_key: string, ctx: { signal: AbortSignal; direction: string }) => {
      signals.push(ctx.signal)
      call += 1
      if (call === 1) {
        return Promise.resolve({
          items: [{ id: 1, label: "v1" }],
          nextCursor: "c2",
        })
      }
      if (call === 2) {
        return staleMore.promise
      }
      return Promise.resolve({
        items: [{ id: 100, label: "v2" }],
        nextCursor: null,
      })
    })

    const resource = paginatedResource("items", fetcher, { lazy: false })
    await vi.waitFor(() => expect(resource.snapshot().items).toHaveLength(1))

    const pendingMore = resource.loadMore()
    expect(signals[1]?.aborted).toBe(false)

    // Refetch aborts the in-flight loadMore and replaces items cleanly.
    await resource.refetch()
    expect(signals[1]?.aborted).toBe(true)

    // Late resolution from the aborted loadMore must be ignored.
    staleMore.resolve({ items: [{ id: 999, label: "stale" }], nextCursor: null })
    await pendingMore
    expect(resource.snapshot().items).toEqual([{ id: 100, label: "v2" }])
    expect(resource.snapshot().status).toBe("success")

    resource.dispose()
    await expect(resource.refetch()).rejects.toThrow("disposed")
  })

  it("debounces initial fetch and preserves loaded items on loadMore failure with retry support", async () => {
    vi.useFakeTimers()
    try {
      let moreAttempts = 0
      const fetcher = vi.fn(async (_key: string, ctx: { direction: string }) => {
        if (ctx.direction === "initial") {
          return { items: [{ id: 1, label: "One" }], nextCursor: "p2" }
        }
        moreAttempts += 1
        if (moreAttempts === 1) {
          throw new Error("transient network error")
        }
        return { items: [{ id: 2, label: "Two" }], nextCursor: null }
      })

      const resource = paginatedResource("search:naos", fetcher, {
        debounce: 100,
        retry: { attempts: 1, delay: 50 },
      })
      const unsub = resource.subscribe(() => {})
      expect(fetcher).not.toHaveBeenCalled()
      expect(resource.snapshot().fetching).toBe(true)

      await vi.advanceTimersByTimeAsync(100)
      expect(fetcher).toHaveBeenCalledTimes(1)
      expect(resource.snapshot().items).toEqual([{ id: 1, label: "One" }])

      // loadMore fails once, retries after 50ms, and succeeds without losing page 1.
      const morePromise = resource.loadMore()
      await vi.advanceTimersByTimeAsync(50)
      await morePromise
      expect(moreAttempts).toBe(2)
      expect(resource.snapshot().status).toBe("success")
      expect(resource.snapshot().items.map((r) => r.id)).toEqual([1, 2])

      unsub()
      resource.dispose()
    } finally {
      vi.useRealTimers()
    }
  })

  it("keeps loaded items and cursor intact when loadMore exhausts retries so callers can retry later", async () => {
    let failNext = true
    const fetcher = vi.fn(async (_key: string, ctx: { direction: string }) => {
      if (ctx.direction === "initial") {
        return { items: [{ id: 1, label: "One" }], nextCursor: "p2" }
      }
      if (failNext) {
        failNext = false
        throw new Error("server 503")
      }
      return { items: [{ id: 2, label: "Two" }], nextCursor: null }
    })

    const resource = paginatedResource("feed:retry", fetcher, { lazy: false })
    await vi.waitFor(() => expect(resource.snapshot().status).toBe("success"))

    await resource.loadMore()
    expect(resource.snapshot().status).toBe("error")
    expect(resource.snapshot().items).toEqual([{ id: 1, label: "One" }])
    expect(resource.snapshot().hasMore).toBe(true)

    await resource.loadMore()
    expect(resource.snapshot().status).toBe("success")
    expect(resource.snapshot().items.map((r) => r.id)).toEqual([1, 2])
    expect(resource.snapshot().hasMore).toBe(false)

    resource.dispose()
  })
})

describe("paginatedResource listener isolation", () => {
  it("notifies every listener and reports a listener's error separately", async () => {
    const reportError = vi.fn()
    vi.stubGlobal("reportError", reportError)
    try {
      const failure = new Error("render bug")
      const resource = paginatedResource("throwing-listener", async () => ({
        items: [{ id: 1, label: "one" }],
      }))
      const later = vi.fn()
      resource.subscribe(() => {
        if (resource.snapshot().status === "success") throw failure
      })
      resource.subscribe(later)

      for (let i = 0; i < 5; i += 1) await Promise.resolve()

      expect(resource.snapshot()).toMatchObject({ status: "success", items: [{ id: 1 }] })
      expect(later).toHaveBeenCalledTimes(1)
      expect(reportError).toHaveBeenCalledWith(failure)
      resource.dispose()
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

describe("paginatedResource persistent seenKeys deduplication", () => {
  it("calls dedupeBy O(P) times across many pages instead of O(P^2)", async () => {
    const totalPages = 40
    const pageSize = 10
    const dedupeBy = vi.fn((row: Row) => row.id)

    const resource = paginatedResource<Row, string, number>(
      "linear-dedupe",
      async (_key, { cursor }) => {
        const page = cursor ?? 0
        const items = Array.from({ length: pageSize }, (_, i) => ({
          id: page * pageSize + i,
          label: `Row ${page * pageSize + i}`,
        }))
        return {
          items,
          nextCursor: page + 1 < totalPages ? page + 1 : null,
        }
      },
      { lazy: false, dedupeBy },
    )

    await vi.waitFor(() => expect(resource.snapshot().status).toBe("success"))
    for (let p = 1; p < totalPages; p += 1) {
      await resource.loadMore()
    }

    expect(resource.snapshot().items).toHaveLength(totalPages * pageSize)
    // Strictly linear: once per fetched item, never re-hashing earlier pages.
    expect(dedupeBy).toHaveBeenCalledTimes(totalPages * pageSize)
    resource.dispose()
  })

  it("resets seenKeys on refetch and preserves them when a refetch fails", async () => {
    let version = 1
    let failInitial = false
    const resource = paginatedResource<Row, string, number>(
      "refetch-seen-keys",
      async (_key, { direction }) => {
        if (direction === "initial") {
          if (failInitial) throw new Error("offline")
          return {
            items: [{ id: 1, label: `v${version}-one` }],
            nextCursor: 2,
          }
        }
        return {
          items: [
            { id: 1, label: `v${version}-one-dup` },
            { id: 2, label: `v${version}-two` },
          ],
          nextCursor: null,
        }
      },
      { lazy: false, dedupeBy: (row) => row.id },
    )

    await vi.waitFor(() => expect(resource.snapshot().status).toBe("success"))

    // A failed refetch keeps previous items and seenKeys intact for subsequent loadMore.
    failInitial = true
    await resource.refetch()
    expect(resource.snapshot().status).toBe("error")
    await resource.loadMore()
    expect(resource.snapshot().items).toEqual([
      { id: 1, label: "v1-one" },
      { id: 2, label: "v1-two" },
    ])

    // A successful refetch resets seenKeys so the new generation's id=1 is accepted.
    failInitial = false
    version = 2
    await resource.refetch()
    expect(resource.snapshot().items).toEqual([{ id: 1, label: "v2-one" }])
    await resource.loadMore()
    expect(resource.snapshot().items).toEqual([
      { id: 1, label: "v2-one" },
      { id: 2, label: "v2-two" },
    ])

    resource.dispose()
  })

  it("keeps objects that tell items apart when it reloads", async () => {
    const [a, b] = [{ v: 1 }, { v: 1 }]
    let items = [{ name: "first", key: a }]
    const resource = paginatedResource("object-keys", async () => ({ items }), {
      dedupeBy: (item) => item.key,
    })
    await resource.refetch()
    items = [
      { name: "first", key: b },
      { name: "second", key: a },
    ]
    await resource.refetch()
    const keys = resource.snapshot().items.map((item) => item.key)
    expect(keys[0]).toBe(b)
    expect(keys[1]).toBe(a)
    resource.dispose()
  })

  it("keeps items apart by keys that depend on the order of their properties", async () => {
    type Item = { readonly a: number; readonly b: number }
    let first: Item = { a: 1, b: 2 }
    const resource = paginatedResource(
      "serialized-keys",
      async (_key, { cursor }: { cursor?: string }) =>
        cursor ? { items: [{ a: 1, b: 2 }] } : { items: [first], nextCursor: "2" },
      { dedupeBy: (item) => JSON.stringify(item) },
    )
    await resource.refetch()
    first = { b: 2, a: 1 }
    await resource.refetch()
    await resource.loadMore()
    const keys = resource.snapshot().items.map((item) => JSON.stringify(item))
    expect(keys).toEqual(['{"b":2,"a":1}', '{"a":1,"b":2}'])
    resource.dispose()
  })

  it("still knows the items it has when a reload can't be compared with them", async () => {
    type Item = { readonly id: number; readonly label: string }
    let isBroken = false
    const resource = paginatedResource(
      "unreadable-reload",
      async (_key, { cursor }: { cursor?: string }) => {
        if (cursor) return { items: [1, 2].map((id): Item => ({ id, label: "more" })) }
        const item: Item = {
          id: isBroken ? 2 : 1,
          get label(): string {
            if (isBroken) throw new Error("unreadable")
            return "first"
          },
        }
        return { items: [item], nextCursor: "next" }
      },
      { dedupeBy: (item: Item) => item.id },
    )
    await resource.refetch()
    isBroken = true
    await resource.refetch()
    expect(resource.snapshot()).toMatchObject({ status: "error", fetching: false })
    isBroken = false
    await resource.loadMore()
    expect(resource.snapshot().items.map((item) => item.id)).toEqual([1, 2])
    resource.dispose()
  })

  it("records a throwing dedupeBy for every direction and retries from the same cursor", async () => {
    const error = new Error("dedupe failed")
    let failing = true
    const fetcher = vi.fn(
      async (
        _key: string,
        { cursor, direction }: { cursor: string | undefined; direction: string },
      ): Promise<NaosPageResult<Row>> => {
        if (direction === "initial") {
          return { items: [{ id: 5, label: "five" }], nextCursor: "n1", prevCursor: "p1" }
        }
        const id = cursor === "n1" ? 6 : 4
        return {
          // The first row dedupes fine; the second one throws while failing.
          items: [
            { id, label: "page" },
            { id: id * 10, label: "bad" },
          ],
          nextCursor: "n2",
          prevCursor: "p2",
        }
      },
    )
    const resource = paginatedResource("throwing-dedupe", fetcher, {
      dedupeBy: (row) => {
        if (failing && (row.label === "bad" || row.id === 5)) throw error
        return row.id
      },
    })
    const cursors = () => fetcher.mock.calls.map(([, context]) => context.cursor)

    await resource.refetch()
    expect(resource.snapshot()).toMatchObject({ status: "error", fetching: false, error })
    expect(resource.snapshot().items).toEqual([])
    expect(resource.snapshot().hasMore).toBe(false)

    failing = false
    await resource.refetch()
    expect(resource.snapshot()).toMatchObject({ status: "success", error: undefined })

    failing = true
    await resource.loadMore()
    expect(resource.snapshot()).toMatchObject({
      status: "error",
      fetchingMore: false,
      hasMore: true,
      error,
    })
    await resource.loadPrevious()
    expect(resource.snapshot()).toMatchObject({
      status: "error",
      fetchingPrevious: false,
      hasPrevious: true,
      error,
    })
    expect(resource.snapshot().items.map((row) => row.id)).toEqual([5])

    // A failed refetch keeps the loaded pages and their cursors.
    await resource.refetch()
    expect(resource.snapshot()).toMatchObject({ status: "error", hasMore: true, error })

    failing = false
    await resource.loadMore()
    await resource.loadPrevious()
    expect(resource.snapshot()).toMatchObject({ status: "success", error: undefined })
    expect(resource.snapshot().items.map((row) => row.id)).toEqual([4, 40, 5, 6, 60])
    expect(cursors()).toEqual([undefined, undefined, "n1", "p1", undefined, "n1", "p1"])
    resource.dispose()
  })
})
