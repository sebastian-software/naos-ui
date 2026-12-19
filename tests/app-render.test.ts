import { describe, expect, it, vi } from "vitest"
import {
  fetchResource,
  NaosResourceCache,
  normalizeResourceKey,
  subscriptionResource,
} from "../packages/data/src/index.js"
import { createRouter, NaosRenderError, renderApp } from "../packages/router/src/index.js"

describe("app rendering snapshots", () => {
  it("isolates concurrent requests and restores route, action and resource state", async () => {
    const fetcher = vi.fn(async (key: string) => ({ name: key }))
    const routes = (cache: NaosResourceCache) => [
      {
        path: "/profile/:id",
        tag: "app-profile",
        async loader({ params }: { params: Readonly<Record<string, string>> }) {
          const resource = fetchResource("profile", () => fetcher(params.id!), { cache })
          const result = await resource.refetch!()
          resource.dispose()
          return result
        },
      },
    ]
    const render = ({ data }: { data?: unknown }) =>
      `<app-profile><template shadowrootmode="open"><p>${JSON.stringify(data)}</p></template></app-profile>`
    const run = (id: string) =>
      renderApp({
        request: new Request(`${window.location.origin}/profile/${id}`),
        Cache: NaosResourceCache,
        routes,
        render,
        expiresAt: Date.now() + 60_000,
        actionData: { saved: id },
        dehydrate: (key) => key === "profile",
      })
    const [first, second] = await Promise.all([run("ada"), run("bea")])
    expect(first.snapshot.resources).toEqual([["profile", { name: "ada" }]])
    expect(second.snapshot.resources).toEqual([["profile", { name: "bea" }]])
    expect(first.html).toContain('shadowrootmode="open"')
    window.history.replaceState(null, "", "/profile/ada")
    document.body.innerHTML = `<main>${first.html}</main>`
    const outlet = document.querySelector("main")!
    const host = outlet.firstElementChild
    const cache = new NaosResourceCache()
    const router = createRouter({
      outlet,
      routes: routes(cache),
      snapshot: JSON.parse(first.serializedSnapshot),
      snapshotCache: cache,
    })
    const committed = new Promise<void>((resolve) =>
      router.addEventListener("naos:routechange", () => resolve(), { once: true }),
    )
    router.start()
    await committed
    expect(outlet.firstElementChild).toBe(host)
    expect(router.currentMatch?.data).toEqual({ name: "ada" })
    expect(router.currentMatch?.actionData).toEqual({ saved: "ada" })
    const resource = fetchResource("profile", () => fetcher("client"), { cache })
    const unsubscribe = resource.subscribe(() => {})
    await Promise.resolve()
    expect(resource.snapshot()).toEqual({ status: "success", data: { name: "ada" } })
    expect(fetcher).toHaveBeenCalledTimes(2)
    unsubscribe()
    resource.dispose()
    router.stop()
  })

  it.each(["invalid", "stale", "url", "route", "shell"])(
    "falls back for %s snapshots",
    async (reason) => {
      window.history.replaceState(null, "", "/profile/ada")
      document.body.innerHTML = `<main>${reason === "shell" ? "<wrong-host></wrong-host>" : "<app-profile></app-profile>"}</main>`
      const outlet = document.querySelector("main")!
      const loader = vi.fn(() => "fresh")
      const mismatch = vi.fn()
      const snapshot: Record<string, unknown> = {
        version: 1,
        url: window.location.href,
        route: "/profile/:id",
        expiresAt: Date.now() + 60_000,
        data: "old",
        actionData: null,
        resources: [],
      }
      if (reason === "invalid") snapshot.version = 2
      if (reason === "stale") snapshot.expiresAt = 0
      if (reason === "url") snapshot.url = "https://other.test/profile/ada"
      if (reason === "route") snapshot.route = "/other"
      const router = createRouter({
        outlet,
        routes: [{ path: "/profile/:id", tag: "app-profile", loader }],
        snapshot,
        onSnapshotMismatch: mismatch,
      })
      const committed = new Promise<void>((resolve) =>
        router.addEventListener("naos:routechange", () => resolve(), { once: true }),
      )
      router.start()
      await committed
      expect(mismatch).toHaveBeenCalledWith(reason)
      expect(loader).toHaveBeenCalledOnce()
      expect(router.currentMatch?.data).toBe("fresh")
      router.stop()
    },
  )

  it("rejects non-JSON values and escapes script terminators", async () => {
    const options = {
      request: new Request("https://naos.test/"),
      Cache: NaosResourceCache,
      routes: () => [{ path: "/", tag: "app-home", loader: () => "</script>" }],
      render: () => "<app-home></app-home>",
      expiresAt: Date.now() + 60_000,
    }
    const result = await renderApp(options)
    expect(result.serializedSnapshot).not.toContain("</script>")
    expect(JSON.parse(result.serializedSnapshot).data).toBe("</script>")
    await expect(renderApp({ ...options, actionData: new Date() })).rejects.toThrow("non-JSON")
  })

  // Mounts the host the server rendered and starts a router on the given
  // location with a snapshot rendered for `snapshotUrl`.
  const hydrateAt = async (location: string, snapshotUrl: string, basePath?: string) => {
    window.history.replaceState(null, "", location)
    document.body.innerHTML = "<main><app-profile></app-profile></main>"
    const outlet = document.querySelector("main")!
    const host = outlet.firstElementChild
    const loader = vi.fn(() => "fresh")
    const mismatch = vi.fn()
    const router = createRouter({
      outlet,
      basePath,
      routes: [{ path: "/profile/:id", tag: "app-profile", loader }],
      snapshot: {
        version: 1,
        url: snapshotUrl.includes("://")
          ? snapshotUrl
          : new URL(snapshotUrl, window.location.origin).href,
        route: "/profile/:id",
        expiresAt: Date.now() + 60_000,
        data: "rendered",
        actionData: null,
        resources: [],
      },
      onSnapshotMismatch: mismatch,
    })
    const committed = new Promise<void>((resolve) =>
      router.addEventListener("naos:routechange", () => resolve(), { once: true }),
    )
    router.start()
    await committed
    const result = {
      data: router.currentMatch?.data,
      hostKept: outlet.firstElementChild === host,
      loader,
      mismatch,
    }
    router.stop()
    return result
  }

  it.each([
    ["a hash", "/profile/ada#bio", "/profile/ada", undefined],
    ["a trailing slash", "/profile/ada/", "/profile/ada", undefined],
    ["a server URL with a trailing slash", "/profile/ada", "/profile/ada/", undefined],
    ["the same query", "/profile/ada?tab=posts#bio", "/profile/ada?tab=posts", undefined],
    ["a base path", "/app/profile/ada/#bio", "/app/profile/ada", "/app"],
  ])(
    "restores snapshots for URLs that differ by %s",
    async (_name, location, snapshotUrl, base) => {
      const result = await hydrateAt(location, snapshotUrl, base)
      expect(result.mismatch).not.toHaveBeenCalled()
      expect(result.loader).not.toHaveBeenCalled()
      expect(result.hostKept).toBe(true)
      expect(result.data).toBe("rendered")
    },
  )

  it.each([
    ["another query", "/profile/ada?tab=likes", "/profile/ada?tab=posts"],
    ["another path", "/profile/ada", "/profile/bea"],
    ["an unparseable URL", "/profile/ada", "http://["],
  ])("rejects snapshots rendered for %s", async (_name, location, snapshotUrl) => {
    const result = await hydrateAt(location, snapshotUrl)
    expect(result.mismatch).toHaveBeenCalledWith("url")
    expect(result.loader).toHaveBeenCalledOnce()
    expect(result.data).toBe("fresh")
  })

  describe("renderApp requests", () => {
    const routes = () => [
      { path: "/profile/:id", tag: "app-profile", loader: () => "Ada" },
      { path: "/private", tag: "app-private", canEnter: () => false },
      { path: "/account", tag: "app-account", canEnter: () => "/login" },
      { path: "/return", tag: "app-return", canEnter: () => "/login?next=/docs/#top/" },
      { path: "/sso", tag: "app-sso", canEnter: () => "//id.test/login" },
      { path: "/nested", tag: "app-nested", children: [{ path: "/child", tag: "app-child" }] },
      { path: "/external", tag: "app-external", canEnter: () => new URL("https://id.test/") },
    ]
    const render = (path: string, init?: RequestInit & { basePath?: string }) =>
      renderApp({
        request: new Request(`https://naos.test${path}`, init),
        Cache: NaosResourceCache,
        routes,
        render: () => "<app-profile></app-profile>",
        expiresAt: Date.now() + 60_000,
        basePath: init?.basePath,
      })
    const failure = (promise: Promise<unknown>) =>
      promise.then(
        () => null,
        (error: unknown) => error,
      )

    it("matches trailing slashes and base paths like the client router", async () => {
      expect((await render("/profile/ada/")).snapshot.data).toBe("Ada")
      const based = await render("/app/profile/ada", { basePath: "/app/" })
      expect(based.snapshot.data).toBe("Ada")
      expect(based.snapshot.url).toBe("https://naos.test/app/profile/ada")
    })

    it.each([
      ["no route matches", "/missing", {}, 404, undefined],
      ["the URL is outside the base path", "/profile/ada", { basePath: "/app" }, 404, undefined],
      ["a guard denies", "/private", {}, 403, undefined],
      [
        "a guard redirects",
        "/app/account",
        { basePath: "/app" },
        302,
        "https://naos.test/app/login",
      ],
      ["a guard redirects to a URL", "/external", {}, 302, "https://id.test/"],
      [
        "a guard redirects with a query",
        "/app/return",
        { basePath: "/app" },
        302,
        "https://naos.test/app/login?next=/docs/#top/",
      ],
      [
        "a guard redirects to another host",
        "/app/sso",
        { basePath: "/app" },
        302,
        "https://id.test/login",
      ],
      ["the request is a POST", "/profile/ada", { method: "POST" }, 405, undefined],
      ["a POST matches no route", "/missing", { method: "POST" }, 405, undefined],
      ["a POST matches a nested route", "/nested/child", { method: "POST" }, 405, undefined],
    ] as const)("throws a NaosRenderError when %s", async (_name, path, init, status, location) => {
      const error = await failure(render(path, init))
      expect(error).toBeInstanceOf(NaosRenderError)
      expect(error).toMatchObject({ status, location })
    })
  })

  it("serializes only the resources dehydrate accepts", async () => {
    const routes = (cache: NaosResourceCache) => [
      {
        path: "/profile/:id",
        tag: "app-profile",
        async canEnter() {
          const session = fetchResource("session", () => ({ apiKey: "sk_live_SECRET" }), { cache })
          try {
            return Boolean(await session.refetch!())
          } finally {
            session.dispose()
          }
        },
        async loader({ params }: { params: Readonly<Record<string, string>> }) {
          const profile = fetchResource(["profile", params.id], () => ({ name: "Ada" }), { cache })
          try {
            return await profile.refetch!()
          } finally {
            profile.dispose()
          }
        },
      },
    ]
    const options = {
      request: new Request("https://naos.test/profile/ada"),
      Cache: NaosResourceCache,
      routes,
      render: () => "<app-profile></app-profile>",
      expiresAt: Date.now() + 60_000,
    }
    const plain = await renderApp(options)
    expect(plain.snapshot.resources).toEqual([])
    expect(plain.serializedSnapshot).not.toContain("sk_live_SECRET")
    const profileKey = normalizeResourceKey(["profile", "ada"]).key
    const picked = await renderApp({ ...options, dehydrate: (key) => key === profileKey })
    expect(picked.snapshot.resources).toEqual([[profileKey, { name: "Ada" }]])
    expect(picked.serializedSnapshot).not.toContain("sk_live_SECRET")
  })

  it("refuses resources that fall back to the shared default cache while rendering", async () => {
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => (release = resolve))
    const fetcher = vi.fn(async (user: string) => {
      await gate
      return { email: `${user}@example.com` }
    })
    const run = (user: string) =>
      renderApp({
        request: new Request(`https://naos.test/account?user=${user}`),
        Cache: NaosResourceCache,
        routes: () => [
          {
            path: "/account",
            tag: "app-account",
            async loader() {
              const account = fetchResource("account", () => fetcher(user))
              try {
                return await account.refetch!()
              } finally {
                account.dispose()
              }
            },
          },
        ],
        render: ({ data }) => `<app-account>${JSON.stringify(data)}</app-account>`,
        expiresAt: Date.now() + 60_000,
      })
    const results = Promise.allSettled([run("alice"), run("bob")])
    release()
    for (const result of await results) {
      expect(result.status).toBe("rejected")
      expect((result as PromiseRejectedResult).reason.message).toMatch(
        /default cache while renderApp/u,
      )
    }
    expect(fetcher).not.toHaveBeenCalled()
    // Outside a render (in the browser) the default cache works as before.
    const resource = fetchResource("after-render", () => "ok")
    expect(await resource.refetch!()).toBe("ok")
    resource.dispose()
  })

  it("keeps refusing the default cache until every overlapping render ends", async () => {
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => (release = resolve))
    const render = (path: string) =>
      renderApp({
        request: new Request(`https://naos.test${path}`),
        Cache: NaosResourceCache,
        routes: () => [
          { path: "/fast", tag: "app-fast", loader: () => "fast" },
          {
            path: "/slow",
            tag: "app-slow",
            async loader() {
              await gate
              const late = fetchResource("late", () => "shared")
              try {
                return await late.refetch!()
              } finally {
                late.dispose()
              }
            },
          },
        ],
        render: () => "<app-page></app-page>",
        expiresAt: Date.now() + 60_000,
      })
    const slow = render("/slow").then(
      () => null,
      (error: Error) => error,
    )
    await expect(render("/fast")).resolves.toMatchObject({ snapshot: { data: "fast" } })
    release()
    expect((await slow)?.message).toMatch(/default cache while renderApp/u)
  })

  it("refuses resources created on the default cache before the render", async () => {
    // A module-level resource, created when the server imported the module.
    const account = fetchResource("module-account", () => ({ email: "alice@example.com" }))
    const subscription = subscriptionResource("module-feed", () => () => {})
    const result = renderApp({
      request: new Request("https://naos.test/account"),
      Cache: NaosResourceCache,
      routes: () => [
        {
          path: "/account",
          tag: "app-account",
          loader: async () => {
            expect(() => subscription.snapshot()).toThrow(/default cache while renderApp/u)
            return account.refetch!()
          },
        },
      ],
      render: () => "<app-account></app-account>",
      expiresAt: Date.now() + 60_000,
    })
    await expect(result).rejects.toThrow(/default cache while renderApp/u)
    expect(account.snapshot()).toEqual({ status: "pending" })
    account.dispose()
    subscription.dispose()
  })
})
