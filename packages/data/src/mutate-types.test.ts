import { describe, expect, it } from "vitest"

import type { NaosResource, NaosResourceCache, NaosResourceMutateOptions } from "./index.js"

// Compile-time checks for mutate() overloads, run by tsc. The declared values
// don't exist at runtime, so probe() is never called.
type Todo = { id: string; title: string }
type User = { id: string; name: string }
type CreatedUser = User & { token: string }
type Filter = "all" | "active" | "done"
type Item = { id: string; status: "open" | "done" }
type View = { status: "idle" } | { status: "ready"; count: number }

declare const todos: NaosResource<Todo[]>
declare const cache: NaosResourceCache
declare const createdTodo: Todo
declare const createTodo: (position: number) => Promise<Todo>
declare const user: NaosResource<User>
declare const nullableUser: NaosResource<User | null>
declare const unknownRes: NaosResource<unknown>
declare const createUser: () => Promise<CreatedUser>
declare const filter: NaosResource<Filter>
declare const items: NaosResource<Item[]>
declare const view: NaosResource<View>
declare const pair: NaosResource<[string, number]>
declare const existing: Item[]
declare const userVal: User
declare const userOrNull: User | null
declare const filterVal: Filter
declare const nextTodos: Todo[]
declare const dynamicBool: boolean
declare function useToken(token: string): void

async function probe() {
  // A result that isn't cache data can't be written as-is (#402).
  // @ts-expect-error foreign without options
  await todos.mutate?.(createTodo(1))
  // @ts-expect-error foreign with populateCache true
  await todos.mutate?.(createTodo(1), { populateCache: true })
  // @ts-expect-error foreign with revalidate only
  await todos.mutate?.(createTodo(1), { revalidate: true })
  // @ts-expect-error foreign with dynamic boolean populateCache
  await todos.mutate?.(createTodo(1), { populateCache: dynamicBool })
  // @ts-expect-error foreign with optimisticData only
  await todos.mutate?.(createTodo(1), { optimisticData: [] })
  // @ts-expect-error explicit foreign
  await todos.mutate?.<Todo>(createTodo(1))
  // @ts-expect-error explicit foreign with populateCache true
  await todos.mutate?.<Todo>(createTodo(1), { populateCache: true })
  // @ts-expect-error cache foreign
  await cache.mutate<Todo[], Todo>("todos", createTodo(1))
  // @ts-expect-error cache foreign revalidate
  await cache.mutate<Todo[], Todo>("todos", createTodo(1), { revalidate: true })
  // @ts-expect-error cache foreign populateCache true
  await cache.mutate<Todo[], Todo>("todos", createTodo(1), { populateCache: true })
  // @ts-expect-error cache foreign with optimisticData only
  await cache.mutate("todos", createTodo(1), { optimisticData: [] as Todo[] })
  // @ts-expect-error union updater Todo[] | Todo without populateCache
  await todos.mutate?.((cur) => (Math.random() > 0.5 ? (cur ?? []) : createdTodo))
  // @ts-expect-error union updater User | null on User without populateCache
  await user.mutate?.((cur) => (cur ? cur : null))
  // @ts-expect-error invalid literal direct
  await filter.mutate?.("bogus")
  // @ts-expect-error invalid literal in async updater
  await filter.mutate?.(async () => "bogus")

  // Union updaters keep their full union type in populateCache (soundness).
  await todos.mutate?.((cur) => (Math.random() > 0.5 ? (cur ?? []) : createdTodo), {
    populateCache: (result, cur) => {
      // @ts-expect-error result is Todo[] | Todo, not Todo
      const bad: Todo = result
      void bad
      return Array.isArray(result) ? result : [...(cur ?? []), result]
    },
  })
  await user.mutate?.((cur) => (cur ? cur : null), {
    populateCache: (result, cur) => {
      // @ts-expect-error result is User | null, not null
      const bad: null = result
      void bad
      return result ?? cur ?? userVal
    },
  })

  // Literals, unions, tuples, async updaters, and generic callers of cache data.
  await filter.mutate?.("active")
  await filter.mutate?.("done", { revalidate: true })
  await filter.mutate?.(() => "active")
  await filter.mutate?.(async () => "active")
  await filter.mutate?.(async () => "active", { revalidate: true })
  await items.mutate?.([{ id: "1", status: "open" }])
  await items.mutate?.([{ id: "1", status: "open" }], { revalidate: true })
  await items.mutate?.((cur) => [...(cur ?? []), { id: "1", status: "open" }])
  await items.mutate?.((cur) => [...(cur ?? []), { id: "1", status: "open" }], { revalidate: true })
  let viewState = await view.mutate?.({ status: "idle" })
  viewState = { status: "ready", count: 2 }
  await view.mutate?.({ status: "ready", count: 1 })
  await view.mutate?.((cur) =>
    cur?.status === "ready" ? { status: "idle" } : { status: "ready", count: 1 },
  )
  await view.mutate?.(async (cur) =>
    cur?.status === "ready" ? { status: "idle" } : { status: "ready", count: 1 },
  )
  await pair.mutate?.(["a", 1])
  await pair.mutate?.((cur) => [cur?.[0] ?? "a", (cur?.[1] ?? 0) + 1])
  await pair.mutate?.(async (cur) => [cur?.[0] ?? "a", (cur?.[1] ?? 0) + 1])

  function update<Data, Sub extends Data>(r: NaosResource<Data>, next: Sub) {
    return r.mutate?.(next)
  }
  function update2<Data>(
    r: NaosResource<Data>,
    next: Data,
    options?: NaosResourceMutateOptions<Data>,
  ) {
    return r.mutate?.(next, options)
  }
  function update3<Data, Sub extends Data>(
    r: NaosResource<Data>,
    next: Sub,
    options?: NaosResourceMutateOptions<Data, Sub>,
  ): Promise<Sub | undefined> | undefined {
    return r.mutate?.(next, options)
  }
  function update4<Data, Sub extends Data>(
    r: NaosResource<Data>,
    next: Sub,
  ): Promise<Sub | undefined> | undefined {
    return r.mutate?.(next)
  }

  // Subtype results keep their type; explicit type arguments work.
  const c0 = await user.mutate?.(createUser())
  useToken(c0?.token ?? "")
  const c0b = await user.mutate?.(createUser(), { revalidate: true })
  useToken(c0b?.token ?? "")
  const s1 = await user.mutate?.<CreatedUser>(createUser())
  useToken(s1?.token ?? "")
  const c1 = await nullableUser.mutate?.(Promise.resolve(userVal), {
    populateCache: (u) => ({ id: u.id, name: u.name }),
  })
  const c1b: User | undefined = c1
  const c1c = await nullableUser.mutate?.(Promise.resolve(userVal))
  const c1d: User | undefined = c1c
  const c2 = await user.mutate?.(createUser(), {
    populateCache: (u) => {
      useToken(u.token)
      return { id: u.id, name: u.name }
    },
  })
  useToken(c2?.token ?? "")
  const c3 = await user.mutate?.(createUser(), { populateCache: false })
  useToken(c3?.token ?? "")
  const c4 = await unknownRes.mutate?.(Promise.resolve({ id: 123 }), {
    populateCache: (created) => created.id,
  })
  const id: number | undefined = c4?.id
  const c5 = await unknownRes.mutate?.((cur) => cur)
  const c6 = await unknownRes.mutate?.((cur) => ({ prev: cur, ok: true }))
  const c6ok: boolean | undefined = c6?.ok
  const c7 = await unknownRes.mutate?.(async (cur) => ({ prev: cur, ok: true }))
  const c7ok: boolean | undefined = c7?.ok
  await unknownRes.mutate?.("hello")
  await unknownRes.mutate?.(123)

  await todos.mutate?.<Todo[]>(nextTodos)
  await todos.mutate?.<Todo[]>(nextTodos, { revalidate: true })
  await todos.mutate?.(nextTodos, { populateCache: dynamicBool })
  await cache.mutate<Todo[], Todo[]>("todos", nextTodos)
  await cache.mutate<User, CreatedUser>("user", createUser(), { revalidate: true })
  await cache.mutate<number>("n", Promise.resolve(2))

  // Foreign results with callbacks; Data inferred from optimisticData;
  // results that stay assignable and extendable.
  const created = await todos.mutate?.((cur) => createTodo(cur?.length ?? 0), {
    populateCache: (todo, cur) => [...(cur ?? []), todo],
  })
  const title: string | undefined = created?.title
  const createdAsync = await todos.mutate?.(async (cur) => createTodo(cur?.length ?? 0), {
    optimisticData: [],
    populateCache: (todo, cur) => [...(cur ?? []), todo],
  })
  const asyncTitle: string | undefined = createdAsync?.title
  await cache.mutate("todos", Promise.resolve(createdTodo), {
    populateCache: (todo, cur: Todo[] | undefined) => [...(cur ?? []), todo],
  })
  await cache.mutate("todos", (cur: Todo[] | undefined) => createTodo(cur?.length ?? 0), {
    optimisticData: [] as Todo[],
    populateCache: (todo, cur) => [...(cur ?? []), todo],
  })
  await cache.mutate("todos", Promise.resolve([createdTodo]), { optimisticData: [] })
  await cache.mutate("user", Promise.resolve(userOrNull), { optimisticData: userVal })
  await cache.mutate("filter", Promise.resolve(filterVal), { optimisticData: "all" as const })

  let current = await filter.mutate?.("active")
  current = "done"
  const next = await items.mutate?.([{ id: "1", status: "open" }])
  if (next?.[0]) {
    next[0].status = "done"
    next.push({ id: "2", status: "done" })
  }
  next?.concat(existing)
  await items.mutate?.(Promise.resolve([{ id: "1", status: "open" }]))
  await items.mutate?.(async (cur) => [...(cur ?? []), { id: "1", status: "open" }])
  const r5 = await items.mutate?.((cur) => [...(cur ?? []), { id: "1", status: "open" }])
  r5?.push({ id: "2", status: "done" })

  // Nullable resources accept null directly and from updaters.
  await nullableUser.mutate?.(null)
  await nullableUser.mutate?.(Promise.resolve(null))
  await nullableUser.mutate?.(() => null)
  await nullableUser.mutate?.(async () => null)

  return [
    update,
    update2,
    update3,
    update4,
    viewState,
    c1b,
    c1d,
    c5,
    c6ok,
    c7ok,
    current,
    id,
    title,
    asyncTitle,
  ]
}

describe("mutate() types", () => {
  it("type-checks the calls in probe()", () => {
    expect(typeof probe).toBe("function")
  })
})
