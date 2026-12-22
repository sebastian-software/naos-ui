import {
  NaosResourceCache,
  type NaosResource,
  type NaosResourceKey,
  defaultNaosResourceCache,
  normalizeResourceKey,
  subscriptionResource,
} from "@naos-ui/data"
import { getFunctionName } from "convex/server"
import type { ConnectionState, MutationOptions } from "convex/browser"
import type {
  FunctionArgs,
  FunctionReference,
  FunctionReturnType,
  OptionalRestArgs,
} from "convex/server"

/** Unsubscribe handle returned by `ConvexClient.onUpdate()`. */
export type NaosConvexUnsubscribe<Data> = {
  (): void
  unsubscribe(): void
  getCurrentValue(): Data | undefined
}

/** The part of `ConvexClient` that {@link convexResource} uses. */
export type NaosConvexQueryClient = {
  onUpdate<Query extends FunctionReference<"query">>(
    query: Query,
    args: FunctionArgs<Query>,
    callback: (result: FunctionReturnType<Query>) => unknown,
    onError?: (error: Error) => unknown,
  ): NaosConvexUnsubscribe<FunctionReturnType<Query>>
}

/** The part of `ConvexClient` that {@link convexMutation} uses. */
export type NaosConvexMutationClient = {
  mutation<Mutation extends FunctionReference<"mutation">>(
    mutation: Mutation,
    args: FunctionArgs<Mutation>,
    options?: MutationOptions,
  ): Promise<Awaited<FunctionReturnType<Mutation>>>
}

/** The part of `ConvexClient` that {@link convexAction} uses. */
export type NaosConvexActionClient = {
  action<Action extends FunctionReference<"action">>(
    action: Action,
    args: FunctionArgs<Action>,
  ): Promise<Awaited<FunctionReturnType<Action>>>
}

/** The part of `ConvexClient` that {@link convexConnectionResource} uses. */
export type NaosConvexConnectionClient = {
  connectionState(): ConnectionState
  subscribeToConnectionState(callback: (connectionState: ConnectionState) => void): () => void
}

/** Options for {@link convexResource}. `key` overrides {@link convexQueryKey}. */
export type NaosConvexResourceOptions<Data> = {
  /**
   * Cache holding the query result. Defaults to the shared cache. Keys don't
   * include the client, so give each `ConvexClient` its own cache when an
   * app uses more than one.
   */
  cache?: NaosResourceCache
  initialData?: Data
  /** Cache key. Defaults to `convexQueryKey(query, args)`. */
  key?: NaosResourceKey
  /**
   * Overrides the cache's `subscriptionKeepAlive` grace period (in
   * milliseconds) before unsubscribing from Convex after the last handle
   * disposes. `0` unsubscribes immediately.
   */
  subscriptionKeepAlive?: number
  /**
   * Reuse unchanged sub-object and array references across live query updates
   * via `replaceEqualDeep`. Defaults to the cache setting (`true`).
   */
  structuralSharing?: boolean
}

/** Optimistic update of a query resource while a mutation runs. */
export type NaosConvexOptimisticUpdate<Data, Args> = {
  /** Cache of the query resource to update. Defaults to the shared cache. */
  cache?: NaosResourceCache
  /** Resource key of the query this mutation affects. */
  key: NaosResourceKey
  /** Produces the optimistic value from the current cached value and the mutation args. */
  optimisticData: (current: Data | undefined, args: Args) => Data
  /** Roll the optimistic value back when the mutation rejects. Defaults to true. */
  rollbackOnError?: boolean
}

/** Options for {@link convexMutation}. */
export type NaosConvexMutationOptions<Data, Args> = {
  /** Convex MutationOptions forwarded to the client. */
  clientOptions?: MutationOptions
  /**
   * Routes the mutation through `cache.mutate()`: the optimistic value is
   * visible immediately, rolled back on error, and reconciled by the live
   * query subscription when the authoritative result arrives.
   */
  optimistic?: NaosConvexOptimisticUpdate<Data, Args>
}

/** Options for {@link convexConnectionResource}. The key defaults to `"convex:connection"`. */
export type NaosConvexConnectionResourceOptions = {
  /**
   * Cache holding the connection state. Defaults to the shared cache. The
   * default key is the same for every client, so give each `ConvexClient` its
   * own cache (or key) when an app uses more than one.
   */
  cache?: NaosResourceCache
  initialData?: ConnectionState
  /** Cache key. Defaults to `"convex:connection"`. */
  key?: NaosResourceKey
  /**
   * Overrides the cache's `subscriptionKeepAlive` grace period (in
   * milliseconds) before unsubscribing after the last handle disposes. `0`
   * unsubscribes immediately.
   */
  subscriptionKeepAlive?: number
  /**
   * Reuse unchanged sub-object and array references across connection state
   * updates via `replaceEqualDeep`. Defaults to the cache setting (`true`).
   */
  structuralSharing?: boolean
}

/**
 * Create a resource from a live Convex query subscription. Pass `"skip"` as
 * `args` for a disabled resource.
 *
 * @example
 * ```ts
 * const messages = convexResource(client, api.messages.list, { channel })
 * effect(() => bindResource(messages, (state) => messageState.set(state)))
 * ```
 */
export function convexResource<Query extends FunctionReference<"query">>(
  client: NaosConvexQueryClient,
  query: Query,
  args: FunctionArgs<Query> | "skip",
  options: NaosConvexResourceOptions<FunctionReturnType<Query>> = {},
): NaosResource<FunctionReturnType<Query>, Error> {
  if (args === "skip") {
    return subscriptionResource(null, () => () => {}, { cache: options.cache })
  }

  const resourceKey = options.key ?? convexQueryKey(query, args)
  return subscriptionResource<FunctionReturnType<Query>, NaosResourceKey, Error>(
    resourceKey,
    (_key, { next }) => {
      const unsubscribe = client.onUpdate(
        query,
        args,
        (result) => next(null, result),
        (error) => next(error),
      )

      // Convex throws the error of a failed cached result from
      // getCurrentValue(). Report it as the resource's error state: a throw
      // here would leave the upstream subscription open with no handle to
      // close it.
      try {
        const current = unsubscribe.getCurrentValue()
        if (current !== undefined) {
          next(null, current)
        }
      } catch (error) {
        next(normalizeError(error))
      }

      return () => unsubscribeConvex(unsubscribe)
    },
    {
      cache: options.cache,
      initialData: options.initialData,
      structuralSharing: options.structuralSharing,
      subscriptionKeepAlive: options.subscriptionKeepAlive,
    },
  )
}

/**
 * The cache key `convexResource()` uses by default: the same as the key
 * `["convex", getFunctionName(query), args]`. Every Convex value keys
 * distinctly, `v.int64()` bigints and `v.bytes()` ArrayBuffers included.
 */
export function convexQueryKey<Query extends FunctionReference<"query">>(
  query: Query,
  args: FunctionArgs<Query>,
): string {
  const normalized = normalizeResourceKey(["convex", getFunctionName(query), args])
  if (normalized.disabled) {
    throw new Error("Convex query keys cannot be disabled.")
  }
  return normalized.key
}

/**
 * Create a typed caller for a Convex mutation. With `optimistic`, the
 * mutation runs through `cache.mutate()` so the query resource shows the
 * optimistic value until the live query delivers the real one.
 */
export function convexMutation<Mutation extends FunctionReference<"mutation">, Data = unknown>(
  client: NaosConvexMutationClient,
  mutation: Mutation,
  options: NaosConvexMutationOptions<Data, FunctionArgs<Mutation>> = {},
): (...args: OptionalRestArgs<Mutation>) => Promise<Awaited<FunctionReturnType<Mutation>>> {
  return (...args) => {
    const mutationArgs = (args[0] ?? {}) as FunctionArgs<Mutation>
    const run = () => client.mutation(mutation, mutationArgs, options.clientOptions)

    const optimistic = options.optimistic
    if (!optimistic) {
      return run()
    }

    const cache = optimistic.cache ?? defaultNaosResourceCache
    const normalized = normalizeResourceKey(optimistic.key)
    if (normalized.disabled) {
      return run()
    }

    return cache
      .mutate<Data, Awaited<FunctionReturnType<Mutation>>>(normalized.key, run, {
        optimisticData: (current) => optimistic.optimisticData(current, mutationArgs),
        // The live query subscription delivers the authoritative value; the
        // mutation result is not the query payload, so never write it back.
        populateCache: false,
        rollbackOnError: optimistic.rollbackOnError ?? true,
      })
      .then((result) => result as Awaited<FunctionReturnType<Mutation>>)
  }
}

/** Create a typed caller for a Convex action. */
export function convexAction<Action extends FunctionReference<"action">>(
  client: NaosConvexActionClient,
  action: Action,
): (...args: OptionalRestArgs<Action>) => Promise<Awaited<FunctionReturnType<Action>>> {
  return (...args) => client.action(action, (args[0] ?? {}) as FunctionArgs<Action>)
}

/** Create a resource that follows the Convex client's connection state. */
export function convexConnectionResource(
  client: NaosConvexConnectionClient,
  options: NaosConvexConnectionResourceOptions = {},
): NaosResource<ConnectionState, Error> {
  const cache = options.cache ?? defaultNaosResourceCache
  return subscriptionResource<ConnectionState, NaosResourceKey, Error>(
    options.key ?? "convex:connection",
    (_key, { next }) => {
      try {
        next(null, client.connectionState())
      } catch (error) {
        next(normalizeError(error))
      }

      return client.subscribeToConnectionState((connectionState) => next(null, connectionState))
    },
    {
      cache,
      initialData: options.initialData,
      structuralSharing: options.structuralSharing,
      subscriptionKeepAlive: options.subscriptionKeepAlive,
    },
  )
}

function unsubscribeConvex(unsubscribe: NaosConvexUnsubscribe<unknown>): void {
  unsubscribe.unsubscribe()
}

function normalizeError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error))
}
