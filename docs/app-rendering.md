# App rendering and hydration

`renderApp` renders one flat, tagged route per GET request. It creates a new cache using the supplied constructor and passes it to the route factory and renderer. Use the existing compiler's `renderDeclarativeShadowDom` in the renderer to produce the route host and its declarative shadow root. The renderer supplies the surrounding document and places that host directly inside the router outlet. Nested routes, streaming and error routes are not supported by this initial server API.

```ts snippet
import { NaosResourceCache, fetchResource } from "@naos-ui/data"
import { NaosRenderError, renderApp } from "@naos-ui/router"

const routes = (cache: NaosResourceCache) => [{
  path: "/profiles/:id",
  tag: "profile-page",
  async loader({ params }: { params: Readonly<Record<string, string>> }) {
    const resource = fetchResource(["profile", params.id], () => loadProfile(params.id!), { cache })
    try { return await resource.refetch!() } finally { resource.dispose() }
  },
}]

const result = await renderApp({
  request,
  Cache: NaosResourceCache,
  routes,
  expiresAt: Date.now() + 60_000,
  // Return the compiler's DSD host HTML using match.data as component props.
  render: (match) => renderProfileHost(match.data),
  // Serialize only the resources the client reads again. Keys arrive
  // normalized: normalizeResourceKey(["profile", "ada"]).key is '~["profile","ada"]'.
  dehydrate: (key) => key.startsWith('~["profile",'),
})
// Insert result.html in the router outlet and result.serializedSnapshot as
// the text of <script type="application/json" id="naos-snapshot">.
```

Use the client router's `basePath` as the `basePath` option: `renderApp` resolves the request URL the same way, so a trailing slash or the base path itself still matches. Requests it can't render throw a `NaosRenderError` with the HTTP `status` to answer with: `404` when no route matches (or the URL is outside `basePath`), `403` when a `canEnter` guard returns `false`, `302` when a guard redirects (the absolute target is in `location`; a root-relative target is inside `basePath`) and `405` for any method but GET, checked before the URL. Other errors, such as a nested or untagged route or a failing loader, are plain errors.

```ts snippet
try {
  const result = await renderApp(options)
  return new Response(page(result), { headers: { "content-type": "text/html" } })
} catch (error) {
  if (!(error instanceof NaosRenderError)) throw error
  if (error.location) return Response.redirect(error.location, error.status)
  const headers = error.status === 405 ? { allow: "GET" } : undefined
  return new Response(errorPage(error.status), { status: error.status, headers })
}
```

The renderer is application code: escape any values interpolated into HTML and use the compiler to serialize component props. `serializedSnapshot` escapes `<` for safe embedding in a script element. It contains JSON only: `{ version: 1, url, route, expiresAt, data, actionData, resources }`. Everything in it is readable in the page source. `data` is the loader's complete return value, so return a view model with the fields the page shows, not a full database row. `resources` holds `[normalizedKey, data]` pairs for the settled, successful and non-stale cache entries that `dehydrate(key, data)` accepts; without `dehydrate` it is empty. Accept only the keys the client reads again: entries that guards or loaders fetched to decide something on the server (sessions, API keys, permission lookups) stay out of the page that way. Route data and optional `actionData` describe the result already rendered; pending work, errors, functions, dates and cyclic values are not serialized. A non-JSON snapshot fails the server render rather than silently changing values.

On the client, pass the text from the script and the cache used by the route factory to the ordinary router before starting it:

```ts snippet
const cache = new NaosResourceCache()
const router = createRouter({
  outlet: document.querySelector("[data-outlet]")!,
  routes: routes(cache),
  snapshot: document.querySelector("#naos-snapshot")?.textContent,
  snapshotCache: cache,
  onSnapshotMismatch: (reason) => console.warn("Snapshot ignored:", reason),
})
router.start()
```

The router checks the version, JSON shape, expiry, URL, route path, outlet host and cache availability before restoring. The URL check compares the origin, the route path inside `basePath` and the query string: the hash and a trailing slash don't matter, because the server never sees the hash and route matching ignores trailing slashes. A different query (such as a tracking parameter on a statically rendered page) is a mismatch, since loaders may read it. A rejected snapshot calls `onSnapshotMismatch` with `invalid`, `stale`, `url`, `route`, `shell` or `cache` and takes the normal loader and mount path. Accepted snapshots reuse the host and its declarative shadow root, restore route and action data, and seed resources before loading the route module. Restored resources do not fetch on subscription; `refetch()` or `revalidateIfStale: true` fetches explicitly. Unused restored entries expire after the cache's `keepAlive` window; with `keepAlive: 0` they stay until a resource first uses them and are evicted once it is released. Define route modules through `load` so they register elements after restoration, and avoid eagerly creating resources before router startup.

For **static rendering**, run the same render at build time for each known URL, choose an expiry matching the deployment's freshness policy and serve the resulting document as a static asset. Expired assets fall back to client loading. For **dynamic rendering**, call `renderApp` for each incoming request and create routes from its fresh cache. Do not share the cache across requests, and pass it as `{ cache }` to every resource a loader, guard or server-rendered component creates. While any `renderApp` call runs, creating or using a resource on the default cache throws, including one created earlier at module level: the default cache lives as long as the server process, so concurrent requests would share its fetches and one user's data would end up in another user's page. Apply appropriate HTTP caching and privacy controls to the complete response, which includes the snapshot. Neither path requires a framework runtime or a streaming transport.
