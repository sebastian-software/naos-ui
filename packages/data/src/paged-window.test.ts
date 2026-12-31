import { describe, expect, it, vi } from "vitest"
import { bindResource, pagedWindowResource, type NaosPagedWindowPageResult } from "./index.js"

type Row = { readonly id: number; readonly label: string }

function makePage(pageIndex: number, pageSize: number, totalCount: number): Row[] {
  const offset = pageIndex * pageSize
  const limit = Math.min(pageSize, Math.max(0, totalCount - offset))
  return Array.from({ length: limit }, (_, i) => ({
    id: offset + i,
    label: `Row #${offset + i}`,
  }))
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve()
  await Promise.resolve()
  await Promise.resolve()
}

describe("pagedWindowResource", () => {
  it("validates constructor options", () => {
    const noop = async () => ({ items: [] })
    expect(() => pagedWindowResource("k", noop, { totalCount: -1 })).toThrow(RangeError)
    expect(() => pagedWindowResource("k", noop, { totalCount: 100, pageSize: 0 })).toThrow(
      RangeError,
    )
    expect(() => pagedWindowResource("k", noop, { totalCount: 100, prefetchPages: -1 })).toThrow(
      RangeError,
    )
    expect(() => pagedWindowResource("k", noop, { totalCount: 100, maxCachedPages: 0 })).toThrow(
      RangeError,
    )
  })

  it("handles disabled keys without fetching", () => {
    const fetcher = vi.fn(async () => ({ items: [] as Row[] }))
    const resource = pagedWindowResource(null, fetcher, { totalCount: 50_000, pageSize: 100 })

    expect(resource.key).toBeUndefined()
    expect(resource.snapshot().totalCount).toBe(0)
    expect(resource.snapshot().rows).toEqual([])

    const stop = resource.subscribe(() => {})
    resource.setRange({ start: 0, end: 25 })
    stop()
    expect(fetcher).not.toHaveBeenCalled()
  })

  it("fetches lazily on subscribe with prefetch band and resolves rows without dense arrays", async () => {
    const totalCount = 50_000
    const pageSize = 100
    const requestedPages: number[] = []

    const resource = pagedWindowResource(
      ["orders", "all"],
      async (_key, { pageIndex, offset, limit }) => {
        requestedPages.push(pageIndex)
        expect(offset).toBe(pageIndex * pageSize)
        expect(limit).toBe(pageSize)
        return { items: makePage(pageIndex, pageSize, totalCount) }
      },
      { totalCount, pageSize, prefetchPages: 1 },
    )

    // Lazy by default: zero fetches before subscribe()
    expect(requestedPages).toEqual([])
    expect(resource.snapshot().status).toBe("pending")
    expect(resource.snapshot().rows[0]).toEqual({ kind: "placeholder", index: 0 })

    const snapshots: number[] = []
    const unbind = bindResource(resource, (snap) => {
      snapshots.push(snap.loadedPageCount)
    })

    await flushMicrotasks()

    // Initial range defaults to page 0; prefetchPages=1 also fetches page 1
    expect(requestedPages).toEqual([0, 1])
    const snap = resource.snapshot()
    expect(snap.status).toBe("success")
    expect(snap.loadedPageCount).toBe(2)
    expect(snap.fetchingPages).toEqual([])
    expect(snap.rows[0]).toEqual({ kind: "item", index: 0, item: { id: 0, label: "Row #0" } })
    expect(snap.rows[150]).toEqual({
      kind: "item",
      index: 150,
      item: { id: 150, label: "Row #150" },
    })
    // Far-away uncached index stays a lightweight placeholder
    expect(snap.rows[34_000]).toEqual({ kind: "placeholder", index: 34_000 })
    expect(snap.rows.slice(99, 101)).toEqual([
      { kind: "item", index: 99, item: { id: 99, label: "Row #99" } },
      { kind: "item", index: 100, item: { id: 100, label: "Row #100" } },
    ])
    expect(snapshots.length).toBeGreaterThan(1)

    unbind()
    resource.dispose()
  })

  it("aborts skipped in-flight page fetches immediately during rapid scrollbar flings", async () => {
    const totalCount = 50_000
    const pageSize = 100
    const resolvers = new Map<
      number,
      { resolve: (value: NaosPagedWindowPageResult<Row>) => void; signal: AbortSignal }
    >()

    const resource = pagedWindowResource(
      "grid-fling",
      (_key, { pageIndex, signal }) =>
        new Promise<NaosPagedWindowPageResult<Row>>((resolve) => {
          resolvers.set(pageIndex, { resolve, signal })
        }),
      { totalCount, pageSize, prefetchPages: 1, lazy: false },
    )

    // Initial band: pages 0 & 1 in flight
    expect(resource.snapshot().fetchingPages).toEqual([0, 1])
    expect(resolvers.get(0)?.signal.aborted).toBe(false)
    expect(resolvers.get(1)?.signal.aborted).toBe(false)

    // User flings scrollbar straight to row 34,000 (page 340, band 339..341)
    resource.setRange({ start: 34_000, end: 34_025 })
    expect(resolvers.get(0)?.signal.aborted).toBe(true)
    expect(resolvers.get(1)?.signal.aborted).toBe(true)
    expect(resource.snapshot().fetchingPages).toEqual([339, 340, 341])

    // Even if stale page 0 resolves late, it must be ignored
    resolvers.get(0)?.resolve({ items: makePage(0, pageSize, totalCount) })
    await flushMicrotasks()
    expect(resource.snapshot().rows[0]).toEqual({ kind: "placeholder", index: 0 })

    // Resolve page 340 -> visible rows become items immediately
    resolvers.get(340)?.resolve({ items: makePage(340, pageSize, totalCount) })
    await flushMicrotasks()
    expect(resource.snapshot().rows[34_012]).toEqual({
      kind: "item",
      index: 34_012,
      item: { id: 34_012, label: "Row #34012" },
    })

    resource.dispose()
    expect(resolvers.get(339)?.signal.aborted).toBe(true)
    expect(resolvers.get(341)?.signal.aborted).toBe(true)
  })

  it("evicts least-recently-used pages while protecting active visible pages", async () => {
    const totalCount = 1_000
    const pageSize = 100
    const resource = pagedWindowResource(
      "lru-grid",
      async (_key, { pageIndex }) => ({ items: makePage(pageIndex, pageSize, totalCount) }),
      { totalCount, pageSize, prefetchPages: 0, maxCachedPages: 3, lazy: false },
    )

    await flushMicrotasks()
    expect(resource.snapshot().loadedPageCount).toBe(1) // [0]

    resource.setRange({ start: 100, end: 120 })
    await flushMicrotasks() // [0, 1]

    resource.setRange({ start: 200, end: 220 })
    await flushMicrotasks() // [0, 1, 2]
    expect(resource.snapshot().loadedPageCount).toBe(3)

    // Touch page 0 so page 1 becomes oldest
    resource.setRange({ start: 0, end: 20 })
    await flushMicrotasks()

    // Jump to page 4 -> evicts page 1 (oldest), retains 2, 0, 4
    resource.setRange({ start: 400, end: 420 })
    await flushMicrotasks()

    const snap = resource.snapshot()
    expect(snap.loadedPageCount).toBe(3)
    expect(snap.rows[100]).toEqual({ kind: "placeholder", index: 100 }) // evicted
    expect(snap.rows[0]!.kind).toBe("item") // touched -> kept
    expect(snap.rows[400]!.kind).toBe("item") // active -> protected

    resource.dispose()
  })

  it("debounces rapid range updates, supports retry, invalidatePage, refetch, and dynamic totalCount", async () => {
    vi.useFakeTimers()
    try {
      let currentTotal = 500
      let failOnce = true
      const calls: number[] = []

      const resource = pagedWindowResource(
        "debounced-grid",
        async (_key, { pageIndex }) => {
          calls.push(pageIndex)
          if (pageIndex === 3 && failOnce) {
            failOnce = false
            throw new Error("Transient 503")
          }
          return { items: makePage(pageIndex, 100, currentTotal), totalCount: currentTotal }
        },
        {
          totalCount: 500,
          pageSize: 100,
          prefetchPages: 0,
          debounce: 50,
          retry: { attempts: 1, delay: 10 },
          lazy: false,
        },
      )

      await vi.runAllTimersAsync()
      expect(calls).toEqual([0])

      // Rapid drag across pages 1 -> 2 -> 3 within debounce window only fetches page 3
      resource.setRange({ start: 100, end: 120 })
      vi.advanceTimersByTime(20)
      resource.setRange({ start: 200, end: 220 })
      vi.advanceTimersByTime(20)
      resource.setRange({ start: 300, end: 320 })

      expect(calls).toEqual([0])
      await vi.runAllTimersAsync()
      // Page 3 failed once, then retried and succeeded
      expect(calls).toEqual([0, 3, 3])
      expect(resource.snapshot().status).toBe("success")
      expect(resource.snapshot().rows[305]!.kind).toBe("item")

      // invalidatePage(3) drops cached page 3 and re-fetches immediately since it is active
      resource.invalidatePage(3)
      await vi.runAllTimersAsync()
      expect(calls).toEqual([0, 3, 3, 3])

      // Server shrinks totalCount on refetch
      currentTotal = 250
      await resource.refetch()
      expect(resource.snapshot().totalCount).toBe(250)
      expect(resource.snapshot().range.end).toBeLessThanOrEqual(250)

      resource.dispose()
    } finally {
      vi.useRealTimers()
    }
  })
})

describe("pagedWindowResource totalCount changes and failures", () => {
  it("refetches pages cut short by an older totalCount once the count grows", async () => {
    let serverTotal = 15
    const calls: Array<[number, number]> = []
    const resource = pagedWindowResource(
      "growing",
      async (_key, { pageIndex, offset, limit }) => {
        calls.push([pageIndex, limit])
        return {
          items: makePage(pageIndex, 10, Math.min(serverTotal, offset + limit)),
          totalCount: serverTotal,
        }
      },
      { totalCount: 15, pageSize: 10, prefetchPages: 0, initialRange: { start: 10, end: 15 } },
    )
    resource.subscribe(() => {})
    await flushMicrotasks()
    expect(calls).toEqual([[1, 5]])

    serverTotal = 20
    resource.setRange({ start: 0, end: 10 })
    await flushMicrotasks()
    expect(resource.snapshot().totalCount).toBe(20)

    resource.setRange({ start: 10, end: 20 })
    await flushMicrotasks()
    expect(calls).toEqual([
      [1, 5],
      [0, 10],
      [1, 10],
    ])
    const snap = resource.snapshot()
    expect(snap.fetchingPages).toEqual([])
    expect(snap.rows[19]).toEqual({ kind: "item", index: 19, item: { id: 19, label: "Row #19" } })
    resource.dispose()
  })

  it("refetches a short page in the active band as soon as the count grows", async () => {
    let serverTotal = 15
    const calls: Array<[number, number]> = []
    const resource = pagedWindowResource(
      "growing-band",
      async (_key, { pageIndex, offset, limit }) => {
        calls.push([pageIndex, limit])
        return {
          items: makePage(pageIndex, 10, Math.min(serverTotal, offset + limit)),
          totalCount: serverTotal,
        }
      },
      { totalCount: 15, pageSize: 10, prefetchPages: 0, initialRange: { start: 0, end: 20 } },
    )
    resource.subscribe(() => {})
    await flushMicrotasks()
    serverTotal = 20
    resource.invalidatePage(0)
    await flushMicrotasks()
    await flushMicrotasks()
    expect(calls).toEqual([
      [0, 10],
      [1, 5],
      [0, 10],
      [1, 10],
    ])
    expect(resource.snapshot().range).toEqual({ start: 0, end: 20 })
    expect(resource.snapshot().rows[19]!.kind).toBe("item")
    resource.dispose()
  })

  it("refetches a short page that was in flight while the count grew", async () => {
    let serverTotal = 15
    const calls: Array<[number, number]> = []
    const pending = new Map<number, () => void>()
    const resource = pagedWindowResource(
      "growing-in-flight",
      (_key, { pageIndex, offset, limit }) => {
        calls.push([pageIndex, limit])
        return new Promise<NaosPagedWindowPageResult<Row>>((resolve) => {
          pending.set(pageIndex, () =>
            resolve({
              items: makePage(pageIndex, 10, Math.min(serverTotal, offset + limit)),
              totalCount: serverTotal,
            }),
          )
        })
      },
      { totalCount: 15, pageSize: 10, prefetchPages: 0, initialRange: { start: 0, end: 20 } },
    )
    resource.subscribe(() => {})
    expect(calls).toEqual([
      [0, 10],
      [1, 5],
    ])
    serverTotal = 20
    pending.get(0)!()
    await flushMicrotasks()
    pending.get(1)!()
    await flushMicrotasks()
    expect(calls.at(-1)).toEqual([1, 10])
    pending.get(1)!()
    await flushMicrotasks()
    expect(resource.snapshot().fetchingPages).toEqual([])
    expect(resource.snapshot().rows[19]!.kind).toBe("item")
    resource.dispose()
  })

  it("refetches a page cut short by a shrinking count once the count grows again", async () => {
    let serverTotal = 20
    const calls: Array<[number, number]> = []
    const resource = pagedWindowResource(
      "shrink-then-grow",
      async (_key, { pageIndex, offset, limit }) => {
        calls.push([pageIndex, limit])
        return {
          items: makePage(pageIndex, 10, Math.min(serverTotal, offset + limit)),
          totalCount: serverTotal,
        }
      },
      { totalCount: 20, pageSize: 10, prefetchPages: 0, initialRange: { start: 10, end: 20 } },
    )
    serverTotal = 15
    resource.subscribe(() => {})
    await flushMicrotasks()
    expect(resource.snapshot().totalCount).toBe(15)

    serverTotal = 20
    resource.setRange({ start: 0, end: 10 })
    await flushMicrotasks()
    resource.setRange({ start: 10, end: 20 })
    await flushMicrotasks()
    expect(calls).toEqual([
      [1, 10],
      [0, 10],
      [1, 10],
    ])
    expect(resource.snapshot().rows[19]!.kind).toBe("item")
    resource.dispose()
  })

  it("keeps a prefetched page while the count keeps growing", async () => {
    let calls = 0
    const resource = pagedWindowResource(
      "growing-live",
      async (_key, { pageIndex, offset, limit }) => {
        calls += 1
        return {
          items: makePage(pageIndex, 10, offset + limit),
          totalCount: 25 + Math.min(calls, 30),
        }
      },
      { totalCount: 25, pageSize: 10, prefetchPages: 1, maxCachedPages: 1 },
    )
    await resource.refetch()
    expect(calls).toBe(2)
    resource.dispose()
  })

  it("reloads rows past a count that shrank and grew again", async () => {
    let serverTotal = 20
    let version = 0
    const calls: Array<[number, number]> = []
    const resource = pagedWindowResource(
      "shrink-grow-cached",
      async (_key, { pageIndex, offset, limit }) => {
        calls.push([pageIndex, limit])
        const count = Math.max(0, Math.min(serverTotal, offset + limit) - offset)
        return {
          items: Array.from({ length: count }, (_, i) => ({
            id: offset + i,
            label: `v${version} #${offset + i}`,
          })),
          totalCount: serverTotal,
        }
      },
      { totalCount: 20, pageSize: 10, prefetchPages: 0, initialRange: { start: 0, end: 20 } },
    )
    resource.subscribe(() => {})
    await flushMicrotasks()
    serverTotal = 15
    resource.invalidatePage(0)
    await flushMicrotasks()
    serverTotal = 20
    version = 1
    resource.invalidatePage(0)
    await flushMicrotasks()
    await flushMicrotasks()
    expect(calls.at(-1)).toEqual([1, 10])
    expect(resource.snapshot().rows[19]).toEqual({
      kind: "item",
      index: 19,
      item: { id: 19, label: "v1 #19" },
    })
    resource.dispose()
  })

  it("stops re-syncing when pages disagree about the count", async () => {
    let calls = 0
    const resource = pagedWindowResource(
      "disagreeing",
      async (_key, { pageIndex, offset, limit }) => {
        calls += 1
        if (calls > 100) throw new Error("runaway")
        return {
          items: makePage(pageIndex, 10, offset + limit),
          totalCount: pageIndex === 0 ? 20 : 0,
        }
      },
      { totalCount: 0, pageSize: 10, prefetchPages: 1 },
    )
    await resource.refetch()
    await flushMicrotasks()
    expect(calls).toBeLessThan(30)
    resource.dispose()
  })

  it("stops re-syncing when a listener reports the same range every time", async () => {
    let calls = 0
    const resource = pagedWindowResource(
      "disagreeing-listener",
      async (_key, { pageIndex, offset, limit }) => {
        calls += 1
        if (calls > 100) return new Promise<never>(() => {})
        return {
          items: makePage(pageIndex, 10, offset + limit),
          totalCount: pageIndex === 0 ? 20 : 0,
        }
      },
      { totalCount: 0, pageSize: 10, prefetchPages: 1 },
    )
    resource.subscribe(() => resource.setRange({ start: 0, end: 10 }))
    for (let i = 0; i < 40; i += 1) await flushMicrotasks()
    expect(calls).toBeLessThan(30)
    expect(resource.snapshot().fetchingPages).toEqual([])
    resource.dispose()
  })

  it("stops re-syncing while a failed page is still on its retry", async () => {
    const calls: number[] = []
    const resource = pagedWindowResource(
      "growing-beside-a-retry",
      async (_key, { pageIndex }) => {
        calls.push(pageIndex)
        if (pageIndex > 0) return { items: [pageIndex], totalCount: Math.min(pageIndex + 2, 101) }
        if (calls.filter((page) => page === 0).length > 1) return new Promise<never>(() => {})
        throw new Error("offline")
      },
      { totalCount: 2, pageSize: 1, prefetchPages: 0, initialRange: { start: 0, end: 101 } },
    )
    resource.subscribe(() => resource.setRange({ start: 0, end: 101 }))
    for (let i = 0; i < 100; i += 1) await flushMicrotasks()
    expect(calls.filter((page) => page === 0)).toHaveLength(2)
    expect(calls.length).toBeLessThan(20)
    resource.dispose()
  })

  it("shows no rows a shrinking count dropped, even when their refetch fails", async () => {
    let serverTotal = 20
    let failPageOne = false
    const resource = pagedWindowResource(
      "shrink-grow-fail",
      async (_key, { pageIndex, offset, limit }) => {
        if (pageIndex === 1 && failPageOne) throw new Error("boom")
        return {
          items: makePage(pageIndex, 10, Math.min(serverTotal, offset + limit)),
          totalCount: serverTotal,
        }
      },
      { totalCount: 20, pageSize: 10, prefetchPages: 0, initialRange: { start: 0, end: 20 } },
    )
    resource.subscribe(() => {})
    await flushMicrotasks()
    expect(resource.snapshot().rows[19]!.kind).toBe("item")
    serverTotal = 15
    resource.invalidatePage(0)
    await flushMicrotasks()
    serverTotal = 20
    failPageOne = true
    resource.invalidatePage(0)
    await flushMicrotasks()
    await flushMicrotasks()
    expect(resource.snapshot().failedPages).toEqual([1])
    expect(resource.snapshot().rows[19]).toEqual({ kind: "placeholder", index: 19 })
    resource.dispose()
  })

  it("ignores a late failure for a page the count made complete again", async () => {
    let serverTotal = 15
    let rejectExpanded!: (error: Error) => void
    const resource = pagedWindowResource(
      "late-failure",
      (_key, { pageIndex, offset, limit }) => {
        if (pageIndex === 1 && limit === 10) {
          return new Promise<NaosPagedWindowPageResult<Row>>((_, reject) => {
            rejectExpanded = reject
          })
        }
        return Promise.resolve({
          items: makePage(pageIndex, 10, Math.min(serverTotal, offset + limit)),
          totalCount: serverTotal,
        })
      },
      { totalCount: 15, pageSize: 10, prefetchPages: 0, initialRange: { start: 0, end: 20 } },
    )
    resource.subscribe(() => {})
    await flushMicrotasks()
    serverTotal = 20
    resource.invalidatePage(0)
    await flushMicrotasks()
    expect(resource.snapshot().fetchingPages).toEqual([1])
    serverTotal = 15
    resource.invalidatePage(0)
    await flushMicrotasks()
    rejectExpanded(new Error("boom"))
    await flushMicrotasks()
    expect(resource.snapshot()).toMatchObject({ status: "success", failedPages: [] })
    resource.dispose()
  })

  it("keeps watching the last page when the count shrinks below the range", async () => {
    let serverTotal = 20
    const resource = pagedWindowResource(
      "shrunk-past-range",
      async (_key, { pageIndex, offset, limit }) => ({
        items: makePage(pageIndex, 10, Math.min(serverTotal, offset + limit)),
        totalCount: serverTotal,
      }),
      { totalCount: 20, pageSize: 10, prefetchPages: 0, initialRange: { start: 10, end: 20 } },
    )
    serverTotal = 5
    resource.subscribe(() => {})
    await flushMicrotasks()
    await flushMicrotasks()
    expect(resource.snapshot()).toMatchObject({ totalCount: 5, status: "success" })
    serverTotal = 20
    await resource.refetch()
    const snap = resource.snapshot()
    expect(snap).toMatchObject({ totalCount: 20, status: "success", range: { start: 10, end: 20 } })
    expect(snap.rows[19]!.kind).toBe("item")
    resource.dispose()
  })

  it("evicts overflow pages once the band moves off them", async () => {
    const resource = pagedWindowResource(
      "lru-band-move",
      async (_key, { pageIndex, offset, limit }) => ({
        items: makePage(pageIndex, 10, offset + limit),
      }),
      {
        totalCount: 100,
        pageSize: 10,
        prefetchPages: 1,
        maxCachedPages: 1,
        initialRange: { start: 10, end: 20 },
      },
    )
    resource.subscribe(() => {})
    await flushMicrotasks()
    expect(resource.snapshot().loadedPageCount).toBe(3)
    resource.setRange({ start: 0, end: 10 })
    await flushMicrotasks()
    expect(resource.snapshot().loadedPageCount).toBe(2)
    resource.dispose()
  })

  it("renews the re-sync budget on every invalidatePage()", async () => {
    let serverTotal = 1
    const resource = pagedWindowResource(
      "growing-by-one",
      async (_key, { pageIndex, offset, limit }) => ({
        items: makePage(pageIndex, 10, Math.min(serverTotal, offset + limit)),
        totalCount: serverTotal,
      }),
      { totalCount: 1, pageSize: 10, prefetchPages: 0, initialRange: { start: 0, end: 20 } },
    )
    resource.subscribe(() => {})
    await flushMicrotasks()
    while (serverTotal < 12) {
      serverTotal += 1
      resource.invalidatePage(0)
      await flushMicrotasks()
      await flushMicrotasks()
    }
    const snap = resource.snapshot()
    expect(snap).toMatchObject({ totalCount: 12, status: "success", fetchingPages: [] })
    expect(snap.rows[9]!.kind).toBe("item")
    expect(snap.rows[11]!.kind).toBe("item")
    resource.dispose()
  })

  it("waits in refetch() for pages a listener requested during discovery", async () => {
    const resource = pagedWindowResource(
      "discovery-listener",
      async (_key, { pageIndex, offset, limit }) => {
        if (pageIndex > 0) await new Promise((resolve) => setTimeout(resolve, 5))
        return { items: makePage(pageIndex, 10, offset + limit), totalCount: 20 }
      },
      { totalCount: 0, pageSize: 10, prefetchPages: 0 },
    )
    resource.subscribe(() => {
      if (resource.snapshot().totalCount === 20) resource.setRange({ start: 0, end: 20 })
    })
    await resource.refetch()
    expect(resource.snapshot().fetchingPages).toEqual([])
    expect(resource.snapshot().rows[19]!.kind).toBe("item")
    resource.dispose()
  })

  it("waits in refetch() for a page a listener reloads when it arrives", async () => {
    let calls = 0
    const resource = pagedWindowResource(
      "reloading-listener",
      async () => {
        calls += 1
        await new Promise((resolve) => setTimeout(resolve, 2))
        return { items: [`load ${calls}`], totalCount: 1 }
      },
      { totalCount: 1 },
    )
    let isReloaded = false
    resource.subscribe(() => {
      if (isReloaded || resource.snapshot().loadedPageCount === 0) return
      isReloaded = true
      resource.invalidatePage(0)
    })
    await resource.refetch()
    expect(resource.snapshot().fetchingPages).toEqual([])
    expect(resource.snapshot().rows[0]).toMatchObject({ item: `load ${calls}` })
    resource.dispose()
  })

  it("waits in refetch() for a range that a listener sets while none is visible", async () => {
    for (const debounce of [0, 5]) {
      const resource = pagedWindowResource(
        "empty-range-listener",
        async () => {
          await new Promise((resolve) => setTimeout(resolve, 2))
          return { items: ["row"] }
        },
        { totalCount: 1, initialRange: { start: 0, end: 0 }, debounce },
      )
      resource.subscribe(() => resource.setRange({ start: 0, end: 1 }))
      await resource.refetch()
      expect(resource.snapshot().fetchingPages).toEqual([])
      expect(resource.snapshot().rows[0]!.kind).toBe("item")
      resource.dispose()
    }
  })

  it("doesn't wait in refetch() for a delayed range that is dropped", async () => {
    const resource = pagedWindowResource("dropped-range", async () => ({ items: ["row"] }), {
      totalCount: 1,
      initialRange: { start: 0, end: 0 },
      debounce: 60_000,
    })
    resource.subscribe(() => resource.setRange({ start: 0, end: 1 }))
    const settled = resource.refetch()
    resource.dispose()
    await settled
    expect(resource.snapshot().loadedPageCount).toBe(0)
  })

  it("doesn't wait for a delayed page that was fetched in the meantime", async () => {
    for (const isBroken of [false, true]) {
      vi.useFakeTimers()
      try {
        let calls = 0
        const resource = pagedWindowResource(
          "delayed-then-invalidated",
          async () => {
            calls += 1
            if (isBroken) throw new Error("offline")
            return { items: ["row"] }
          },
          { totalCount: 1, initialRange: { start: 0, end: 0 }, debounce: 100 },
        )
        let hasRange = false
        resource.subscribe(() => {
          if (!hasRange) resource.setRange({ start: 0, end: 1 })
          hasRange = true
        })
        const settled = resource.refetch()
        resource.invalidatePage(0)
        await settled
        expect(resource.snapshot().status).toBe(isBroken ? "error" : "success")
        // Nor does the delayed run fetch the page again.
        await vi.advanceTimersByTimeAsync(200)
        expect(calls).toBe(1)
        resource.dispose()
      } finally {
        vi.useRealTimers()
      }
    }
  })

  it("keeps Node running while refetch() waits for a delayed range, but not otherwise", async () => {
    const timeouts = vi.spyOn(globalThis, "setTimeout")
    for (const isAwaited of [false, true]) {
      const resource = pagedWindowResource(
        "delayed-in-node",
        async () => ({ items: ["row"], totalCount: 3 }),
        {
          totalCount: 1,
          pageSize: 1,
          prefetchPages: 0,
          initialRange: { start: 0, end: 2 },
          debounce: 60_000,
        },
      )
      // The second page loads because the first one brings a new count.
      resource.subscribe(() => {
        if (resource.snapshot().loadedPageCount === 2) resource.setRange({ start: 0, end: 3 })
      })
      const settled = isAwaited ? resource.refetch() : undefined
      for (let i = 0; i < 5; i += 1) await flushMicrotasks()
      expect(resource.snapshot().loadedPageCount).toBe(2)
      const call = timeouts.mock.calls.findLastIndex(([, delay]) => delay === 60_000)
      const timer = timeouts.mock.results[call]!.value as NodeJS.Timeout
      expect(timer.hasRef()).toBe(isAwaited)
      resource.dispose()
      await settled
    }
    // Nothing to load, so it settles at once, but a new range comes before that.
    const resource = pagedWindowResource("delayed-after-refetch", async () => ({ items: [] }), {
      totalCount: 1,
      initialRange: { start: 0, end: 0 },
      debounce: 60_000,
    })
    const settled = resource.refetch()
    resource.setRange({ start: 0, end: 1 })
    await settled
    expect((timeouts.mock.results.at(-1)!.value as NodeJS.Timeout).hasRef()).toBe(false)
    resource.dispose()
    timeouts.mockRestore()
  })

  it("doesn't wait in refetch() for a fetcher that ignores being aborted", async () => {
    for (const abort of ["invalidatePage", "refetch", "setRange", "dispose"] as const) {
      let calls = 0
      const resource = pagedWindowResource(
        "ignored-signal",
        (_key, { pageIndex }) => {
          calls += 1
          return calls === 1
            ? new Promise<never>(() => {})
            : { items: makePage(pageIndex, 10, 100), totalCount: 100 }
        },
        { totalCount: 100, pageSize: 10, prefetchPages: 0 },
      )
      const settled = resource.refetch()
      if (abort === "invalidatePage") resource.invalidatePage(0)
      else if (abort === "setRange") resource.setRange({ start: 50, end: 60 })
      else void resource[abort]()
      await settled
      expect(resource.snapshot().loadedPageCount, abort).toBe(abort === "dispose" ? 0 : 1)
      resource.dispose()
    }
  })

  it("retries a failed page for the same range after many count changes", async () => {
    let calls = 0
    const resource = pagedWindowResource(
      "growing-then-failing",
      async (_key, { limit }) => {
        calls += 1
        if (calls === 9) throw new Error("offline")
        const total = Math.min(calls + 1, 10)
        return { items: makePage(0, limit, total), totalCount: total }
      },
      { totalCount: 1, pageSize: 10, prefetchPages: 0 },
    )
    await resource.refetch()
    expect(resource.snapshot()).toMatchObject({ status: "error", failedPages: [0] })
    resource.setRange({ start: 0, end: 10 })
    for (let i = 0; i < 5; i += 1) await flushMicrotasks()
    const { rows, ...snapshot } = resource.snapshot()
    expect(snapshot).toMatchObject({ status: "success", totalCount: 10, fetchingPages: [] })
    expect(rows[9]!.kind).toBe("item")
    resource.dispose()
  })

  it("forgets a delayed fetch once the range is back on loaded pages", async () => {
    vi.useFakeTimers()
    try {
      let isBroken = false
      const fetches: number[] = []
      const resource = pagedWindowResource(
        "debounced-return",
        async (_key, { pageIndex }) => {
          fetches.push(pageIndex)
          if (isBroken) throw new Error("offline")
          return { items: makePage(pageIndex, 10, 100), totalCount: 100 }
        },
        { totalCount: 100, pageSize: 10, prefetchPages: 0, debounce: 50, lazy: false },
      )
      await vi.advanceTimersByTimeAsync(0)
      resource.setRange({ start: 50, end: 60 })
      resource.setRange({ start: 0, end: 10 })
      isBroken = true
      resource.invalidatePage(0)
      await vi.advanceTimersByTimeAsync(0)
      isBroken = false
      await vi.advanceTimersByTimeAsync(100)
      expect(fetches).toEqual([0, 0])
      expect(resource.snapshot()).toMatchObject({ status: "error", failedPages: [0] })
      resource.dispose()
    } finally {
      vi.useRealTimers()
    }
  })

  it("fetches page 0 to discover the count when totalCount is 0", async () => {
    let serverTotal = 0
    const calls: Array<[number, number, number]> = []
    const resource = pagedWindowResource(
      "unknown-count",
      async (_key, { pageIndex, offset, limit }) => {
        calls.push([pageIndex, offset, limit])
        return { items: makePage(pageIndex, 50, serverTotal), totalCount: serverTotal }
      },
      { totalCount: 0, pageSize: 50, prefetchPages: 0 },
    )
    expect(resource.snapshot().status).toBe("pending")
    resource.subscribe(() => {})
    resource.setRange({ start: 0, end: 50 })
    await flushMicrotasks()
    expect(calls).toEqual([[0, 0, 50]])
    expect(resource.snapshot()).toMatchObject({ status: "success", totalCount: 0 })

    // The list gains rows later: refetch discovers them and widens the range.
    serverTotal = 120
    resource.setRange({ start: 0, end: 100 })
    await resource.refetch()
    const snap = resource.snapshot()
    expect(calls).toEqual([
      [0, 0, 50],
      [0, 0, 50],
      [1, 50, 50],
    ])
    expect(snap).toMatchObject({ status: "success", totalCount: 120, fetchingPages: [] })
    expect(snap.range).toEqual({ start: 0, end: 100 })
    expect(snap.rows[99]).toEqual({ kind: "item", index: 99, item: { id: 99, label: "Row #99" } })
    resource.dispose()
  })

  it("uses page 0's length as the count when discovery returns no totalCount", async () => {
    const resource = pagedWindowResource(
      "unknown-count-no-total",
      async (_key, { pageIndex }) => ({ items: makePage(pageIndex, 10, 4) }),
      { totalCount: 0, pageSize: 10, lazy: false },
    )
    await flushMicrotasks()
    expect(resource.snapshot()).toMatchObject({ status: "success", totalCount: 4 })
    expect(resource.snapshot().rows[3]!.kind).toBe("item")
    resource.dispose()
  })

  it("keeps reporting a failed page until it loads", async () => {
    let failPageZero = true
    const resource = pagedWindowResource(
      "orders-failing",
      async (_key, { pageIndex, offset, limit }) => {
        if (pageIndex === 0 && failPageZero) throw new Error("boom")
        return { items: makePage(pageIndex, 10, offset + limit) }
      },
      { totalCount: 40, pageSize: 10, prefetchPages: 0, initialRange: { start: 5, end: 15 } },
    )
    resource.subscribe(() => {})
    await flushMicrotasks()
    let snap = resource.snapshot()
    expect(snap.status).toBe("error")
    expect((snap.error as Error).message).toBe("boom")
    expect(snap.failedPages).toEqual([0])
    expect(snap.rows[15]!.kind).toBe("item")

    // Re-syncing the same range retries the failed page still in the band.
    failPageZero = false
    resource.setRange({ start: 5, end: 15 })
    await flushMicrotasks()
    snap = resource.snapshot()
    expect(snap.status).toBe("success")
    expect(snap.error).toBeUndefined()
    expect(snap.failedPages).toEqual([])
    expect(snap.rows[5]!.kind).toBe("item")
    resource.dispose()
  })

  it("keeps reporting a failed page while refetch() retries it", async () => {
    let failPageZero = true
    let releasePageZero!: () => void
    const resource = pagedWindowResource(
      "orders-refetch-failing",
      (_key, { pageIndex, offset, limit }) => {
        if (pageIndex === 0 && failPageZero) return Promise.reject(new Error("boom"))
        if (pageIndex === 0) {
          return new Promise<NaosPagedWindowPageResult<Row>>((resolve) => {
            releasePageZero = () => resolve({ items: makePage(0, 10, 10) })
          })
        }
        return Promise.resolve({ items: makePage(pageIndex, 10, offset + limit) })
      },
      { totalCount: 40, pageSize: 10, prefetchPages: 0, initialRange: { start: 5, end: 15 } },
    )
    resource.subscribe(() => {})
    await flushMicrotasks()
    expect(resource.snapshot().failedPages).toEqual([0])

    failPageZero = false
    const done = resource.refetch()
    await flushMicrotasks()
    expect(resource.snapshot()).toMatchObject({
      status: "error",
      failedPages: [0],
      fetchingPages: [0],
    })
    releasePageZero()
    await done
    expect(resource.snapshot()).toMatchObject({ status: "success", failedPages: [] })
    resource.dispose()
  })

  it("clears a failure once the count makes its cached page complete again", async () => {
    let serverTotal = 15
    const resource = pagedWindowResource(
      "fail-then-shrink",
      async (_key, { pageIndex, offset, limit }) => {
        if (pageIndex === 1 && limit === 10) throw new Error("boom")
        return {
          items: makePage(pageIndex, 10, Math.min(serverTotal, offset + limit)),
          totalCount: serverTotal,
        }
      },
      { totalCount: 15, pageSize: 10, prefetchPages: 0, initialRange: { start: 0, end: 20 } },
    )
    resource.subscribe(() => {})
    await flushMicrotasks()
    serverTotal = 20
    resource.invalidatePage(0)
    await flushMicrotasks()
    await flushMicrotasks()
    expect(resource.snapshot().failedPages).toEqual([1])
    serverTotal = 15
    resource.invalidatePage(0)
    await flushMicrotasks()
    await flushMicrotasks()
    expect(resource.snapshot()).toMatchObject({ status: "success", failedPages: [] })
    resource.dispose()
  })

  it("forgets a failure once its page leaves the band", async () => {
    const resource = pagedWindowResource(
      "orders-failing-scroll",
      async (_key, { pageIndex, offset, limit }) => {
        if (pageIndex === 0) throw new Error("boom")
        return { items: makePage(pageIndex, 10, offset + limit) }
      },
      { totalCount: 40, pageSize: 10, prefetchPages: 0 },
    )
    resource.subscribe(() => {})
    await flushMicrotasks()
    expect(resource.snapshot().failedPages).toEqual([0])
    resource.setRange({ start: 30, end: 40 })
    await flushMicrotasks()
    expect(resource.snapshot()).toMatchObject({
      status: "success",
      error: undefined,
      failedPages: [],
    })
    resource.dispose()
  })
})

describe("pagedWindowResource listener isolation", () => {
  it("notifies every listener and reports a listener's error separately", async () => {
    const reportError = vi.fn()
    vi.stubGlobal("reportError", reportError)
    try {
      const failure = new Error("render bug")
      const resource = pagedWindowResource(
        "throwing-listener",
        async (_key, { pageIndex }) => ({ items: makePage(pageIndex, 10, 20) }),
        { totalCount: 20, pageSize: 10, prefetchPages: 0 },
      )
      const later = vi.fn()
      resource.subscribe(() => {
        if (resource.snapshot().status === "success") throw failure
      })
      resource.subscribe(later)

      await flushMicrotasks()

      expect(resource.snapshot().status).toBe("success")
      expect(resource.snapshot().rows[0]).toEqual({
        kind: "item",
        index: 0,
        item: { id: 0, label: "Row #0" },
      })
      expect(later).toHaveBeenCalled()
      expect(reportError).toHaveBeenCalledWith(failure)
      resource.dispose()
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

describe("pagedWindowResource single-emit setRange and cached row wrappers", () => {
  it("emits once synchronously when setRange crosses page boundaries and starts/aborts fetches", async () => {
    const resolvers = new Map<number, () => void>()
    const resource = pagedWindowResource(
      "single-emit",
      (_key, { pageIndex }) =>
        new Promise<NaosPagedWindowPageResult<Row>>((resolve) => {
          resolvers.set(pageIndex, () => resolve({ items: makePage(pageIndex, 100, 10_000) }))
        }),
      { totalCount: 10_000, pageSize: 100, prefetchPages: 1, lazy: false },
    )

    const listener = vi.fn()
    const unsub = resource.subscribe(listener)

    // Scroll to a new page band: aborts pages 0..1, starts pages 49..51, and emits ONCE.
    resource.setRange({ start: 5_000, end: 5_025 })
    expect(listener).toHaveBeenCalledTimes(1)
    expect(resource.snapshot().range).toEqual({ start: 5_000, end: 5_025 })
    expect(resource.snapshot().fetchingPages).toEqual([49, 50, 51])

    // Resolve page 50 and scroll to page 60 (evicting/aborting and starting new fetches).
    resolvers.get(50)?.()
    await flushMicrotasks()
    listener.mockClear()

    resource.setRange({ start: 6_000, end: 6_025 })
    expect(listener).toHaveBeenCalledTimes(1)
    expect(resource.snapshot().range).toEqual({ start: 6_000, end: 6_025 })
    expect(resource.snapshot().fetchingPages).toEqual([59, 60, 61])

    unsub()
    resource.dispose()
  })

  it("keeps row objects until their page reloads with other data or the count drops them", async () => {
    let serverTotal = 25
    let version = 0
    const resource = pagedWindowResource(
      "cached-wrappers",
      async (_key, { offset, limit }) => {
        const count = Math.max(0, Math.min(serverTotal, offset + limit) - offset)
        return {
          items: Array.from({ length: count }, (_, i) => ({
            id: offset + i,
            label: `v${version} #${offset + i}`,
          })),
          totalCount: serverTotal,
        }
      },
      { totalCount: 25, pageSize: 10, prefetchPages: 0, initialRange: { start: 0, end: 10 } },
    )

    // Unloaded placeholders keep stable identity across calls.
    const ph1 = resource.snapshot().rows[12]
    const ph2 = resource.snapshot().rows[12]
    expect(ph1).toEqual({ kind: "placeholder", index: 12 })
    expect(ph2).toBe(ph1)

    const unsub = resource.subscribe(() => {})
    await flushMicrotasks()

    // Loaded item wrappers keep stable identity across reads and later snapshots.
    const snap1 = resource.snapshot()
    const row3a = snap1.rows[3]
    const row3b = snap1.rows[3]
    const sliced = snap1.rows.slice(0, 5)
    expect(row3a).toEqual({ kind: "item", index: 3, item: { id: 3, label: "v0 #3" } })
    expect(row3b).toBe(row3a)
    expect(sliced[3]).toBe(row3a)

    // Moving range to load page 1 preserves cached wrappers for page 0.
    resource.setRange({ start: 10, end: 20 })
    await flushMicrotasks()
    const snap2 = resource.snapshot()
    expect(snap2.rows[3]).toBe(row3a)
    const row12 = snap2.rows[12]
    expect(row12).toEqual({ kind: "item", index: 12, item: { id: 12, label: "v0 #12" } })
    expect(snap2.rows[12]).toBe(row12)
    // Previously cached placeholder for index 12 was replaced by the loaded item wrapper.
    expect(row12).not.toBe(ph1)

    // Invalidating and reloading page 0 produces fresh row wrappers for page 0.
    version = 1
    resource.setRange({ start: 0, end: 10 })
    resource.invalidatePage(0)
    await flushMicrotasks()
    const row3Reloaded = resource.snapshot().rows[3]
    expect(row3Reloaded).not.toBe(row3a)
    expect(row3Reloaded).toEqual({ kind: "item", index: 3, item: { id: 3, label: "v1 #3" } })
    expect(resource.snapshot().rows[3]).toBe(row3Reloaded)

    // Shrinking totalCount past page 1 invalidates rows beyond the new count
    // while keeping unaffected rows in page 1 stable.
    serverTotal = 15
    resource.invalidatePage(0)
    await flushMicrotasks()
    const snapShrunk = resource.snapshot()
    expect(snapShrunk.rows[12]).toBe(row12)
    expect(snapShrunk.rows).toHaveLength(15)
    expect(snapShrunk.rows[18]).toBeUndefined()

    unsub()
    resource.dispose()
  })
})

describe("pagedWindowResource rows", () => {
  type Loaded = { id: number; label: string }

  function versioned(options: { totalCount?: number; prefetchPages?: number } = {}) {
    const server = {
      total: options.totalCount ?? 40,
      label: (id: number) => `#${id}`,
      fails: false,
      fetches: [] as number[],
    }
    const resource = pagedWindowResource(
      "rows",
      async (_key, { pageIndex, offset, limit }): Promise<NaosPagedWindowPageResult<Loaded>> => {
        server.fetches.push(pageIndex)
        await Promise.resolve()
        if (server.fails) throw new Error("offline")
        return {
          items: Array.from({ length: limit }, (_, i) => ({
            id: offset + i,
            label: server.label(offset + i),
          })),
          totalCount: server.total,
        }
      },
      {
        totalCount: server.total,
        pageSize: 10,
        prefetchPages: options.prefetchPages ?? 0,
        lazy: false,
      },
    )
    const labels = () =>
      resource
        .snapshot()
        .rows.slice(0, 3)
        .map((row) => (row.kind === "item" ? row.item.label : row.kind))
    return { resource, server, labels }
  }

  const settled = () => new Promise((resolve) => setTimeout(resolve))

  it("are an array that reads like a dense one", async () => {
    const { resource } = versioned()
    await settled()
    const { rows } = resource.snapshot()
    expect(Array.isArray(rows)).toBe(true)
    expect(rows).toHaveLength(40)
    expect(0 in rows && 39 in rows).toBe(true)
    expect(40 in rows || (-1) in rows || "01" in rows || "" in rows || 1.5 in rows).toBe(false)
    expect(rows[40]).toBeUndefined()
    expect(rows.at(-1)).toEqual({ kind: "placeholder", index: 39 })
    expect(rows.slice(8, 12).map((row) => row.kind)).toEqual([
      "item",
      "item",
      "placeholder",
      "placeholder",
    ])
    expect([...rows].map((row) => row.index)).toEqual(Array.from({ length: 40 }, (_, i) => i))
    expect(() => (rows as unknown[]).reverse()).toThrow(TypeError)
  })

  it("compare and list like an array", async () => {
    const { resource, server } = versioned({ totalCount: 12 })
    await settled()
    const { rows } = resource.snapshot()
    expect(rows).toStrictEqual([...rows])
    expect(Object.keys(rows)).toEqual(Object.keys([...rows]))
    expect(Reflect.ownKeys(rows)).toEqual(Reflect.ownKeys([...rows]))
    expect(Object.hasOwn(rows, 11)).toBe(true)
    expect(Object.hasOwn(rows, 12)).toBe(false)
    expect({ ...rows }[11]).toBe(rows[11])

    server.label = (id) => (id === 9 ? "changed" : `#${id}`)
    await resource.refetch()
    const next = resource.snapshot().rows
    expect(next).toHaveLength(rows.length)
    expect(next).not.toEqual(rows)
    expect([...next]).not.toEqual(rows)
  })

  it("refuse every change and still work afterwards", async () => {
    const { resource } = versioned({ totalCount: 12 })
    await settled()
    const rows = resource.snapshot().rows as unknown[]
    const before = [...rows]
    expect(() => Object.freeze(rows)).toThrow(TypeError)
    expect(() => Object.preventExtensions(rows)).toThrow(TypeError)
    expect(() => Object.defineProperty(rows, 0, { value: "mine" })).toThrow(TypeError)
    expect(() => Object.setPrototypeOf(rows, null)).toThrow(TypeError)
    expect(() => delete rows[0]).toThrow(TypeError)
    expect(() => (rows[0] = "mine")).toThrow(TypeError)
    expect(() => (rows.length = 0)).toThrow(TypeError)
    expect(rows).toHaveLength(12)
    expect([...rows]).toEqual(before)
  })

  it("contain the same placeholder for as long as it is in use", async () => {
    const { resource } = versioned({ totalCount: 5000 })
    await settled()
    const { rows } = resource.snapshot()
    const row = rows[4000]!
    expect(rows.includes(row)).toBe(true)
    expect(rows.indexOf(row)).toBe(4000)

    resource.setRange({ start: 4000, end: 4010 })
    await settled()
    expect(resource.snapshot().rows[4000]!.kind).toBe("item")
    expect(rows[4000]).toBe(row)
    expect(rows.indexOf(row)).toBe(4000)
  })

  it("are the same array until a row or the count changes", async () => {
    const { resource, server } = versioned()
    await settled()
    const { rows } = resource.snapshot()
    resource.setRange({ start: 2, end: 8 })
    expect(resource.snapshot().rows).toBe(rows)
    resource.setRange({ start: 5, end: 15 })
    expect(resource.snapshot().fetchingPages).toEqual([1])
    expect(resource.snapshot().rows).toBe(rows)
    await settled()
    const loaded = resource.snapshot().rows
    expect(loaded).not.toBe(rows)
    expect(loaded[3]).toBe(rows[3])

    server.total = 30
    await resource.refetch()
    expect(resource.snapshot().rows).not.toBe(loaded)
    expect(resource.snapshot().rows).toHaveLength(30)
    // An older array still shows what it did.
    expect(rows).toHaveLength(40)
    expect(rows[12]).toEqual({ kind: "placeholder", index: 12 })
    expect(loaded[12]!.kind).toBe("item")
  })

  it("stay while their pages reload, and keep what didn't change", async () => {
    const { resource, server, labels } = versioned()
    await settled()
    const { rows } = resource.snapshot()
    for (const reload of [() => resource.refetch(), () => resource.invalidatePage(0)]) {
      server.fetches = []
      void reload()
      expect(resource.snapshot().status).toBe("success")
      expect(resource.snapshot().fetchingPages).toEqual([0])
      expect(resource.snapshot().rows).toBe(rows)
      await settled()
      expect(server.fetches).toEqual([0])
      expect(resource.snapshot().fetchingPages).toEqual([])
      expect(resource.snapshot().rows).toBe(rows)
    }

    server.label = (id) => (id === 1 ? "changed" : `#${id}`)
    void resource.refetch()
    expect(labels()).toEqual(["#0", "#1", "#2"])
    await settled()
    expect(labels()).toEqual(["#0", "changed", "#2"])
    expect(resource.snapshot().rows[0]).toBe(rows[0])
    expect(resource.snapshot().rows[1]).not.toBe(rows[1])
    expect(rows[1]).toEqual({ kind: "item", index: 1, item: { id: 1, label: "#1" } })
  })

  it("are shared between two arrays, no matter when they are read", async () => {
    const { resource, server } = versioned()
    await settled()
    const { rows } = resource.snapshot()
    server.label = (id) => (id === 1 ? "changed" : `#${id}`)
    await resource.refetch()
    const next = resource.snapshot().rows
    expect(next[0]).toBe(rows[0])
    expect(next[1]).not.toBe(rows[1])
    expect(next[2]).toBe(rows[2])
  })

  it("are the same array when only rows outside the count differ", async () => {
    let total = 6
    const items = ["a", "b", "c", "d", "e", "f"]
    const resource = pagedWindowResource(
      "shrinking",
      async (_key, { offset, limit }) => ({
        items: items.slice(offset, offset + limit),
        totalCount: total,
      }),
      { totalCount: 6, pageSize: 3, initialRange: { start: 0, end: 6 } },
    )
    await resource.refetch()
    total = 5
    resource.invalidatePage(0)
    await settled()
    const { rows } = resource.snapshot()
    expect(rows).toHaveLength(5)
    resource.invalidatePage(1)
    await settled()
    expect(resource.snapshot().rows).toBe(rows)
  })

  it("are the same array when an empty list turns out to be empty", async () => {
    const resource = pagedWindowResource("empty", async () => ({ items: [], totalCount: 0 }), {
      totalCount: 0,
    })
    const { rows } = resource.snapshot()
    await resource.refetch()
    expect(resource.snapshot().status).toBe("success")
    expect(resource.snapshot().rows).toBe(rows)
  })

  it("tell -0 from 0, and keep NaN", async () => {
    let items = [0, Number.NaN]
    const resource = pagedWindowResource("numbers", async () => ({ items }), { totalCount: 2 })
    await resource.refetch()
    const { rows } = resource.snapshot()
    items = [-0, Number.NaN]
    await resource.refetch()
    const next = resource.snapshot().rows
    expect(next[0]).toEqual({ kind: "item", index: 0, item: -0 })
    expect(next[1]).toBe(rows[1])
  })

  it("stay when the new data can't be compared, and the page counts as failed", async () => {
    let isBroken = false
    const resource = pagedWindowResource(
      "throwing",
      async () => ({
        items: [
          {
            id: 1,
            get label() {
              if (isBroken) throw new Error("unreadable")
              return "fine"
            },
          },
          { id: 2 },
        ],
        totalCount: isBroken ? 1 : 2,
      }),
      { totalCount: 2 },
    )
    await resource.refetch()
    const { rows } = resource.snapshot()
    isBroken = true
    await resource.refetch()
    expect(resource.snapshot()).toMatchObject({
      status: "error",
      fetchingPages: [],
      failedPages: [0],
      totalCount: 2,
    })
    expect((resource.snapshot().error as Error).message).toBe("unreadable")
    expect(resource.snapshot().rows).toBe(rows)

    isBroken = false
    await resource.refetch()
    expect(resource.snapshot()).toMatchObject({ status: "success", failedPages: [] })
  })

  it("stay when a reload fails, and the reload is tried again", async () => {
    const { resource, server, labels } = versioned()
    await settled()
    server.fails = true
    await resource.refetch()
    expect(resource.snapshot()).toMatchObject({ status: "error", failedPages: [0] })
    expect(labels()).toEqual(["#0", "#1", "#2"])

    server.fails = false
    server.label = (id) => `new ${id}`
    resource.setRange({ start: 0, end: 5 })
    await settled()
    expect(resource.snapshot()).toMatchObject({ status: "success", failedPages: [] })
    expect(labels()).toEqual(["new 0", "new 1", "new 2"])
  })

  it("reload when the reader comes back to a page that didn't finish reloading", async () => {
    const { resource, server, labels } = versioned()
    await settled()
    server.label = (id) => `new ${id}`
    void resource.refetch()
    resource.setRange({ start: 20, end: 30 })
    await settled()
    expect(labels()).toEqual(["#0", "#1", "#2"])
    server.fetches = []
    resource.setRange({ start: 0, end: 10 })
    await settled()
    expect(server.fetches).toEqual([0])
    expect(labels()).toEqual(["new 0", "new 1", "new 2"])
  })

  it("are dropped outside the band when everything reloads", async () => {
    const { resource } = versioned()
    await settled()
    resource.setRange({ start: 20, end: 30 })
    await settled()
    expect(resource.snapshot().rows[0]!.kind).toBe("item")
    void resource.refetch()
    expect(resource.snapshot().rows[0]!.kind).toBe("placeholder")
    expect(resource.snapshot().rows[20]!.kind).toBe("item")
    await settled()
    resource.invalidatePage(2)
    resource.setRange({ start: 0, end: 10 })
    await settled()
    resource.invalidatePage(2)
    expect(resource.snapshot().rows[20]!.kind).toBe("placeholder")
  })
})
