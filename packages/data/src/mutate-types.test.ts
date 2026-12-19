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
declare function useToken(token: string): void
async function probe() {
  // A result that isn't cache data can't be written as-is (#402).
  // @ts-expect-error foreign without options
  await todos.mutate?.(createTodo(1))
  // @ts-expect-error foreign with populateCache true
  await todos.mutate?.(createTodo(1), { populateCache: true })
  // @ts-expect-error foreign with revalidate only
  await todos.mutate?.(createTodo(1), { revalidate: true })
  // @ts-expect-error explicit foreign
  await todos.mutate?.<Todo>(createTodo(1))
  // @ts-expect-error cache foreign
  await cache.mutate<Todo[], Todo>("todos", createTodo(1))
  // @ts-expect-error cache foreign revalidate
  await cache.mutate<Todo[], Todo>("todos", createTodo(1), { revalidate: true })
  // Literals, unions, tuples and generic callers of cache data.
  await filter.mutate?.("active")
  await filter.mutate?.("done", { revalidate: true })
  await items.mutate?.([{ id: "1", status: "open" }])
  await items.mutate?.((cur) => [...(cur ?? []), { id: "1", status: "open" }])
  await view.mutate?.({ status: "idle" })
  await view.mutate?.({ status: "ready", count: 1 })
  await pair.mutate?.(["a", 1])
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
  // Subtype results keep their type; explicit type arguments work.
  const c1 = await nullableUser.mutate?.(Promise.resolve(userVal), {
    populateCache: (u) => ({ id: u.id, name: u.name }),
  })
  const c1b: User | undefined = c1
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
  await todos.mutate?.<Todo[]>(nextTodos)
  await todos.mutate?.<Todo[]>(nextTodos, { revalidate: true })
  await cache.mutate<Todo[], Todo[]>("todos", nextTodos)
  await cache.mutate<User, CreatedUser>("user", createUser(), { revalidate: true })
  await cache.mutate<number>("n", Promise.resolve(2))
  // Foreign results with callbacks; Data inferred from optimisticData;
  // results that stay assignable and extendable.
  const created = await todos.mutate?.((cur) => createTodo(cur?.length ?? 0), {
    populateCache: (todo, cur) => [...(cur ?? []), todo],
  })
  const title: string | undefined = created?.title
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
  return [update, update2, c1b, current, id, title]
}

describe("mutate() types", () => {
  it("type-checks the calls in probe()", () => {
    expect(typeof probe).toBe("function")
  })
})
