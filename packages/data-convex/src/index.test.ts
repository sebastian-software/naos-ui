import { describe, expect, it, vi } from "vitest"
import { makeFunctionReference } from "convex/server"
import type { ConnectionState } from "convex/browser"
import type { FunctionArgs, FunctionReference, FunctionReturnType } from "convex/server"
import { NaosResourceCache } from "@naos-ui/data"

import type { NaosConvexQueryClient, NaosConvexUnsubscribe } from "./index.js"
import {
  convexAction,
  convexConnectionResource,
  convexMutation,
  convexQueryKey,
  convexResource,
} from "./index.js"

type MessagesQuery = FunctionReference<"query", "public", { channel: string }, string[]>
const messagesQuery = makeFunctionReference<"query", { channel: string }, string[]>("messages:list")
const createMessageMutation = makeFunctionReference<"mutation", { body: string }, { id: string }>(
  "messages:create",
)
const summarizeAction = makeFunctionReference<"action", { body: string }, string>(
  "messages:summarize",
)

describe("convexResource", () => {
  it("uses stable Convex query keys", () => {
    expect(convexQueryKey(messagesQuery, { channel: "general" })).toBe(
      convexQueryKey(messagesQuery, { channel: "general" }),
    )
    expect(convexQueryKey(messagesQuery, { channel: "general" })).not.toBe(
      convexQueryKey(messagesQuery, { channel: "random" }),
    )
  })

  it("keys int64 and bytes arguments by value", () => {
    const since = makeFunctionReference<"query", { since: bigint }, string[]>("tasks:since")
    const file = makeFunctionReference<"query", { blob: ArrayBuffer }, string>("files:get")

    expect(convexQueryKey(since, { since: 5n })).toBe(convexQueryKey(since, { since: 5n }))
    expect(convexQueryKey(since, { since: 5n })).not.toBe(convexQueryKey(since, { since: 6n }))
    expect(convexQueryKey(file, { blob: new Uint8Array([1]).buffer })).toBe(
      convexQueryKey(file, { blob: new Uint8Array([1]).buffer }),
    )
    expect(convexQueryKey(file, { blob: new Uint8Array([1]).buffer })).not.toBe(
      convexQueryKey(file, { blob: new Uint8Array([2, 3]).buffer }),
    )
  })

  it("creates resources for int64 arguments", () => {
    const since = makeFunctionReference<"query", { since: bigint }, string[]>("tasks:since")
    const client = new FakeConvexClient(["cached"])
    const resource = convexResource(
      client as unknown as NaosConvexQueryClient,
      since,
      { since: 5n },
      { cache: new NaosResourceCache() },
    )

    expect(resource.snapshot()).toEqual({ data: ["cached"], status: "success" })
    resource.dispose()
  })

  it("keeps the subscription closable after a failed cached result", () => {
    const cache = new NaosResourceCache({ subscriptionKeepAlive: 0 })
    const failure = new Error("[CONVEX Q(messages:list)] Server Error")
    const client = new FakeConvexClient()
    client.failCurrentValue(failure)

    const resource = convexResource(client, messagesQuery, { channel: "general" }, { cache })

    expect(resource.snapshot()).toEqual({ error: failure, status: "error" })
    expect(client.listenerCount()).toBe(1)
    client.emit(["recovered"])
    expect(resource.snapshot()).toEqual({ data: ["recovered"], status: "success" })

    resource.dispose()
    expect(client.listenerCount()).toBe(0)
  })

  it("subscribes to Convex query updates", () => {
    const client = new FakeConvexClient()
    const resource = convexResource(
      client,
      messagesQuery,
      { channel: "general" },
      { cache: new NaosResourceCache() },
    )

    expect(resource.snapshot()).toEqual({ status: "pending" })

    client.emit(["hello"])

    expect(resource.snapshot()).toEqual({ data: ["hello"], status: "success" })
  })

  it("uses the current Convex value immediately when available", () => {
    const client = new FakeConvexClient(["cached"])
    const resource = convexResource(
      client,
      messagesQuery,
      { channel: "general" },
      { cache: new NaosResourceCache() },
    )

    expect(resource.snapshot()).toEqual({ data: ["cached"], status: "success" })
  })

  it("stores Convex query errors in resource state", () => {
    const client = new FakeConvexClient(["cached"])
    const resource = convexResource(
      client,
      messagesQuery,
      { channel: "general" },
      { cache: new NaosResourceCache() },
    )
    const error = new Error("query failed")

    client.emitError(error)

    expect(resource.snapshot()).toEqual({ data: ["cached"], error, status: "error" })
  })

  it("unsubscribes immediately when subscriptionKeepAlive is 0", () => {
    const client = new FakeConvexClient()
    const resource = convexResource(
      client,
      messagesQuery,
      { channel: "general" },
      { cache: new NaosResourceCache(), subscriptionKeepAlive: 0 },
    )

    expect(client.listenerCount()).toBe(1)

    resource.dispose()

    expect(client.listenerCount()).toBe(0)
  })

  it("reuses a live Convex subscription across quick dispose/remount within the grace period", () => {
    vi.useFakeTimers()
    try {
      const cache = new NaosResourceCache()
      const client = new FakeConvexClient(["hello"])
      const onUpdateSpy = vi.spyOn(client, "onUpdate")

      const first = convexResource(client, messagesQuery, { channel: "general" }, { cache })
      expect(onUpdateSpy).toHaveBeenCalledTimes(1)
      expect(client.listenerCount()).toBe(1)

      first.dispose()
      vi.advanceTimersByTime(499)
      expect(client.listenerCount()).toBe(1)

      // Remounting before the 500ms grace period expires reuses the live query.
      const second = convexResource(client, messagesQuery, { channel: "general" }, { cache })
      expect(onUpdateSpy).toHaveBeenCalledTimes(1)
      expect(client.listenerCount()).toBe(1)

      second.dispose()
      vi.advanceTimersByTime(500)
      expect(client.listenerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it("structurally shares Convex re-emissions and skips redundant listener notifications", () => {
    const cache = new NaosResourceCache({ subscriptionKeepAlive: 0 })
    const client = new FakeConvexClient(["a", "b"])
    const resource = convexResource(client, messagesQuery, { channel: "general" }, { cache })
    const initialRef = resource.snapshot().data
    const listener = vi.fn()
    const unsub = resource.subscribe(listener)

    // Deeply identical re-emission keeps reference and triggers zero notifications.
    client.emit(["a", "b"])
    expect(resource.snapshot().data).toBe(initialRef)
    expect(listener).not.toHaveBeenCalled()

    // Opting out of structural sharing delivers the fresh array reference.
    const noShareCache = new NaosResourceCache({ subscriptionKeepAlive: 0 })
    const noShareClient = new FakeConvexClient(["a", "b"])
    const noShare = convexResource(
      noShareClient,
      messagesQuery,
      { channel: "general" },
      { cache: noShareCache, structuralSharing: false },
    )
    const noShareListener = vi.fn()
    const noShareUnsub = noShare.subscribe(noShareListener)
    const nextValue = ["a", "b"]
    noShareClient.emit(nextValue)
    expect(noShare.snapshot().data).toBe(nextValue)
    expect(noShareListener).toHaveBeenCalledTimes(1)

    unsub()
    resource.dispose()
    noShareUnsub()
    noShare.dispose()
  })

  it("does not subscribe when args are skipped", () => {
    const client = new FakeConvexClient()
    const resource = convexResource(client, messagesQuery, "skip", {
      cache: new NaosResourceCache(),
    })

    expect(client.listenerCount()).toBe(0)
    expect(resource.snapshot()).toEqual({ status: "pending" })
  })
})

describe("convexMutation and convexAction", () => {
  it("wraps Convex mutations", async () => {
    const client = new FakeConvexClient()
    const createMessage = convexMutation(client, createMessageMutation)

    await expect(createMessage({ body: "hello" })).resolves.toEqual({ id: "m1" })
    expect(client.mutation).toHaveBeenCalledWith(
      createMessageMutation,
      { body: "hello" },
      undefined,
    )
  })

  it("wraps Convex actions", async () => {
    const client = new FakeConvexClient()
    const summarize = convexAction(client, summarizeAction)

    await expect(summarize({ body: "hello world" })).resolves.toBe("summary")
    expect(client.action).toHaveBeenCalledWith(summarizeAction, { body: "hello world" })
  })

  it("applies optimistic updates through the resource cache", async () => {
    const cache = new NaosResourceCache()
    const client = new FakeConvexClient(["existing"])
    const resource = convexResource(client, messagesQuery, { channel: "general" }, { cache })
    const key = convexQueryKey(messagesQuery, { channel: "general" })

    let resolveMutation: (value: { id: string }) => void = () => {}
    client.mutation.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveMutation = resolve
      }),
    )

    const createMessage = convexMutation<typeof createMessageMutation, string[]>(
      client,
      createMessageMutation,
      {
        optimistic: {
          cache,
          key: ["convex", "messages:list", { channel: "general" }],
          optimisticData: (current, args) => [...(current ?? []), args.body],
        },
      },
    )

    const pendingMutation = createMessage({ body: "hello" })
    expect(cache.snapshot<string[]>(key)).toEqual({
      data: ["existing", "hello"],
      status: "success",
    })

    resolveMutation({ id: "m1" })
    await expect(pendingMutation).resolves.toEqual({ id: "m1" })

    client.emit(["existing", "hello"])
    expect(resource.snapshot()).toEqual({ data: ["existing", "hello"], status: "success" })
  })

  it("rolls the optimistic value back when the mutation rejects", async () => {
    const cache = new NaosResourceCache()
    const client = new FakeConvexClient(["existing"])
    convexResource(client, messagesQuery, { channel: "general" }, { cache })
    const key = convexQueryKey(messagesQuery, { channel: "general" })

    client.mutation.mockRejectedValueOnce(new Error("rejected"))

    const createMessage = convexMutation<typeof createMessageMutation, string[]>(
      client,
      createMessageMutation,
      {
        optimistic: {
          cache,
          key: ["convex", "messages:list", { channel: "general" }],
          optimisticData: (current, args) => [...(current ?? []), args.body],
        },
      },
    )

    await expect(createMessage({ body: "hello" })).rejects.toThrow("rejected")
    expect(cache.snapshot<string[]>(key)).toEqual({ data: ["existing"], status: "success" })
  })

  it("keeps a newer live query update when an optimistic mutation rejects", async () => {
    const cache = new NaosResourceCache()
    const client = new FakeConvexClient(["existing"])
    const resource = convexResource(client, messagesQuery, { channel: "general" }, { cache })
    let reject!: (error: Error) => void
    client.mutation.mockReturnValueOnce(
      new Promise((_, fail) => {
        reject = fail
      }),
    )
    const createMessage = convexMutation<typeof createMessageMutation, string[]>(
      client,
      createMessageMutation,
      {
        optimistic: {
          cache,
          key: ["convex", "messages:list", { channel: "general" }],
          optimisticData: (current, args) => [...(current ?? []), args.body],
        },
      },
    )
    const pending = createMessage({ body: "optimistic" })
    expect(resource.snapshot()).toEqual({ data: ["existing", "optimistic"], status: "success" })
    client.emit(["authoritative"])
    reject(new Error("failed"))
    await expect(pending).rejects.toThrow("failed")
    expect(resource.snapshot()).toEqual({ data: ["authoritative"], status: "success" })
    resource.dispose()
  })
})

describe("convexConnectionResource", () => {
  it("publishes connection state updates", () => {
    const client = new FakeConvexClient()
    const resource = convexConnectionResource(client, { cache: new NaosResourceCache() })

    expect(resource.snapshot()).toEqual({ data: disconnectedState, status: "success" })

    client.emitConnectionState(connectedState)

    expect(resource.snapshot()).toEqual({ data: connectedState, status: "success" })
  })

  it("forwards subscriptionKeepAlive and structuralSharing options", () => {
    vi.useFakeTimers()
    try {
      const cache = new NaosResourceCache()
      const client = new FakeConvexClient()
      const subSpy = vi.spyOn(client, "subscribeToConnectionState")
      const resource = convexConnectionResource(client, {
        cache,
        subscriptionKeepAlive: 250,
      })
      const initialRef = resource.snapshot().data
      const listener = vi.fn()
      const unsub = resource.subscribe(listener)

      client.emitConnectionState({ ...disconnectedState })
      expect(resource.snapshot().data).toBe(initialRef)
      expect(listener).not.toHaveBeenCalled()

      unsub()
      resource.dispose()
      vi.advanceTimersByTime(200)
      const remounted = convexConnectionResource(client, { cache, subscriptionKeepAlive: 250 })
      expect(subSpy).toHaveBeenCalledTimes(1)

      remounted.dispose()
      cache.dispose()
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })
})

type Listener = {
  callback: (result: string[]) => unknown
  onError?: (error: Error) => unknown
}

class FakeConvexClient {
  readonly mutation = vi.fn(
    async <Mutation extends FunctionReference<"mutation">>(
      _mutation: Mutation,
      _args: FunctionArgs<Mutation>,
    ) => ({ id: "m1" }) as Awaited<FunctionReturnType<Mutation>>,
  )
  readonly action = vi.fn(
    async <Action extends FunctionReference<"action">>(
      _action: Action,
      _args: FunctionArgs<Action>,
    ) => "summary" as Awaited<FunctionReturnType<Action>>,
  )

  #connectionState = disconnectedState
  #connectionListeners = new Set<(connectionState: ConnectionState) => void>()
  #current: string[] | undefined
  #currentError: Error | undefined
  #listeners = new Set<Listener>()

  constructor(current?: string[]) {
    this.#current = current
  }

  onUpdate(
    _query: MessagesQuery,
    _args: { channel: string },
    callback: (result: string[]) => unknown,
    onError?: (error: Error) => unknown,
  ): NaosConvexUnsubscribe<string[]> {
    const listener: Listener = { callback, onError }
    this.#listeners.add(listener)

    const unsubscribe = (() => {
      this.#listeners.delete(listener)
    }) as NaosConvexUnsubscribe<string[]>
    unsubscribe.unsubscribe = unsubscribe
    unsubscribe.getCurrentValue = () => {
      if (this.#currentError) throw this.#currentError
      return this.#current
    }
    return unsubscribe
  }

  connectionState(): ConnectionState {
    return this.#connectionState
  }

  subscribeToConnectionState(callback: (connectionState: ConnectionState) => void): () => void {
    this.#connectionListeners.add(callback)
    return () => {
      this.#connectionListeners.delete(callback)
    }
  }

  failCurrentValue(error: Error): void {
    this.#currentError = error
  }

  emit(value: string[]): void {
    this.#current = value
    this.#currentError = undefined
    for (const listener of this.#listeners) {
      listener.callback(value)
    }
  }

  emitError(error: Error): void {
    for (const listener of this.#listeners) {
      listener.onError?.(error)
    }
  }

  emitConnectionState(connectionState: ConnectionState): void {
    this.#connectionState = connectionState
    for (const listener of this.#connectionListeners) {
      listener(connectionState)
    }
  }

  listenerCount(): number {
    return this.#listeners.size
  }
}

const disconnectedState: ConnectionState = {
  connectionCount: 0,
  connectionRetries: 0,
  hasEverConnected: false,
  hasInflightRequests: false,
  inflightActions: 0,
  inflightMutations: 0,
  isWebSocketConnected: false,
  timeOfOldestInflightRequest: null,
}

const connectedState: ConnectionState = {
  ...disconnectedState,
  connectionCount: 1,
  hasEverConnected: true,
  isWebSocketConnected: true,
}
