# `@naos-ui/router`

`@naos-ui/router` is a tiny platform router for Custom Element applications.

It maps URLs to native elements, lazy-loads route modules, runs abortable route
loaders and FormData actions, exposes route params and search params, intercepts
ordinary same-origin anchors and explicit action forms, updates active link
state, restores scroll and focus after route commits, emits route events, and
cancels stale async navigations.

**Stability: preview.** Follows semver throughout 1.x; breaking changes to the
public route contract wait for a major release.

```ts snippet
import { createRouter, defineRoutes, redirect } from "@naos-ui/router"

const routes = defineRoutes([
  {
    path: "/",
    tag: "app-home",
    load: () => import("./routes/app-home.js"),
  },
  {
    path: "/products/:id",
    tag: "app-product",
    load: () => import("./routes/app-product.js"),
    loader: ({ params }) => fetch(`/api/products/${params.id}`).then((response) => response.json()),
    action: async ({ formData, params }) => {
      await fetch(`/api/products/${params.id}`, {
        body: formData,
        method: "POST",
      })
      return redirect(`/products/${params.id}`, { replace: true })
    },
    props({ params }) {
      return { productId: params.id }
    },
    focusTarget: "h1,[autofocus]",
  },
])

createRouter({
  focusRestoration: true,
  outlet: document.querySelector("[data-app-outlet]")!,
  routes,
  scrollRestoration: {
    getKey: ({ url }) => `${url.pathname}${url.search}`,
  },
}).start()
```

Routes defined through `defineRoutes()` derive typed path params from their
path template: in the `/products/:id` loader above, `params` is
`Readonly<{ id: string }>`, so `params.id` is a `string` and a misspelled name
like `params.slug` is a compile error. Optional (`:name?`) and wildcard
(`:name*`) segments type as `string | undefined`. The same typing applies to
`action`, `props`, `attrs`, `canEnter`, `createElement`, and every
`NaosRouteMatch` the router returns.

Route elements receive `element.naosRoute`, including `params`, `search`,
`data`, `actionData`, the current `URL`, and the navigation `AbortSignal`.
Native forms opt into action handling with `data-naos-action`. A submit
button can override the destination, method and browsing context with
`formaction`, `formmethod` and `formtarget`. Submissions to other browsing
contexts or origins stay with the browser.

The router defaults to browser-native app navigation behavior: new route commits
scroll to the top or hash target, back/forward restores the previous scroll
position, and focus moves to the route `focusTarget`, then `[autofocus]`, `main`,
the first heading, or the outlet. Focus targets are found in the route
element's open shadow roots too, its own first. Scroll positions are kept per
history entry in `sessionStorage` (the last 200 entries), so a reload, or Back
from another site, opens the page where the user left it; a first visit stays
where the browser put it. Apps that own this behavior can pass
`scrollRestoration: false`, `focusRestoration: false`, or per-navigation
`{ scroll: false, focus: false }`. Same-page hash links still fall through to
native fragment navigation: when a fragment link or back/forward only changes
the hash, the mounted route and its loader data stay as they are and scrolling
is left to the browser, instead of re-running the navigation.

Links and `data-naos-action` forms inside open shadow roots are handled like
light DOM ones, so links rendered by components route normally. `submit` events
don't leave a shadow root, and neither do hover and focus moves between two
elements of the same shadow tree, so the router also listens on each open
shadow root it finds inside the link root: the ones present at each commit,
plus any root a click, focus or hover passes through first. Content in closed
shadow roots stays with the browser.

Route events are dispatched from the router and the outlet:
`naos:navigationstart`, `naos:navigationcommit`, `naos:navigationabort`,
`naos:navigationerror`, `naos:routechange`, `naos:actionstart`,
`naos:actioncommit`, `naos:actionerror`, `naos:viewtransitionstart`, and
`naos:viewtransitionend`. A navigation that neither commits nor fails ends
with `naos:navigationabort`, whose `reason` says why: `"superseded"` when a
newer navigation (or a guard or action redirect) took over, `"blocked"` when a
`canEnter` guard denied it, and `"not-found"` when nothing matched and there is
no `notFound` route.
When back/forward reaches a route that ends this way, the router puts the URL
of the view that stays mounted back into that history entry.

`canEnter` guards every way into a route: navigations, `router.submit()` and
`data-naos-action` forms (the action, loaders and view only run once every
guard allowed it), and prefetch. A guard that returns a URL redirects. The
redirect takes the place of the guarded navigation: it adds a history entry
for a push and replaces the current one otherwise, so Back returns to the page
the user came from. Actions redirect only by returning `redirect(to)`; any
other result, including data with a `to` field, becomes `actionData`.

## Router Options

| Option | Default | What it does |
| --- | --- | --- |
| `outlet` | required | Element that hosts the leaf (or outermost layout) route element. |
| `routes` | required | Route records, usually from `defineRoutes()`. |
| `basePath` | `"/"` | Path prefix the app lives under. See [Base path](#base-path). |
| `linkRoot` | `document` | Node the router listens on for link clicks, form submits, hover and focus. See [Link root](#link-root). |
| `notFound` | none | Fallback route for URLs that match no route. |
| `error` | none | Fallback route committed when a navigation or action fails. |
| `scrollRestoration` | `true` | `false` or `{ getKey }`. |
| `focusRestoration` | `true` | `false` or `{ target }`. |
| `prefetchTtl` | `30000` | Milliseconds a prefetched loader result stays reusable. See [Prefetch](#prefetch). |
| `snapshot`, `snapshotCache`, `onSnapshotMismatch` | none | Restore a server-rendered page. See [Server rendering](#server-rendering). |

## Base Path

With `basePath: "/app"`, the router only handles URLs under `/app`, and route
paths stay relative to it (`/items/:id` matches `/app/items/7`). Links and
forms that point outside the base fall through to the browser.

`router.href(path, params, { search, hash })` builds the href for a route
path. Optional (`:name?`) and wildcard (`:name*`) params may be left out, which
drops their segment; a wildcard value keeps its slashes:

```ts snippet
router.href("/docs/:slug?") // "/docs"
router.href("/docs/:slug?", { slug: "intro" }) // "/docs/intro"
router.href("/files/:path*", { path: "guides/router" }) // "/files/guides/router"
```

With `basePath` (for an app served below `/app`, say), `href()` returns the
full href for an `<a>`: `router.href("/items/:id", { id: 7 })` is
`"/app/items/7"`. `navigate()`, `replace()`, `submit()`, `match()`,
`prefetch()`, guard redirects and `redirect()` accept the same strings and
also plain app paths: a string starting with a single `/` gets the base path
in front unless it already starts with it, so `navigate("/items/7")` and
`navigate(router.href("/items/:id", { id: 7 }))` both go to `/app/items/7`.
One consequence: an app path that itself starts with the base path's name
(`/app/...` inside an app based at `/app`) has to be written with the base,
or built with `href()`. `URL` objects, absolute URLs and `//host` URLs are
taken as they are.

The router only handles URLs on the page's own origin and inside `basePath`.
A push or replace to any other `http:` or `https:` URL, including a guard
redirect to a single sign-on page, is handed to the browser through
`location.assign()` (or `location.replace()`) without running this app's
guards or loaders. Navigations and redirects to other schemes, such as
`javascript:` and `data:`, are refused with an error, and `router.submit()`
only posts to the page's own origin. A target that comes from user input,
like a `?next=` parameter, can still send the user to another site, so check
it before you navigate.

A link or `navigate()` to the URL that is already current replaces its
history entry instead of adding one, like it does in browsers; its route loads
again. An `<a>` without an `href` is not a link and is left alone, and so is a
link whose href doesn't parse.

## Link Root

`linkRoot` defaults to `document`. The router listens there for `click`,
`submit`, `pointerover` and `focusin`, and scans it for active links
(`data-active`, `aria-current="page"`) and for `data-naos-prefetch` anchors.
An exact link with a query, like `/orders?status=open`, is only active while
the current URL has those query parameters too; a link without one matches
the path alone.
Open shadow roots inside the link root are covered as described above. Pass a
narrower element to limit interception and active-link updates to that part
of the page; links outside it fall through to the browser.

## What the Router Intercepts

A click is routed only when all of these hold:

* it's a plain left click without modifier keys, and nothing called
  `preventDefault()` first;
* the anchor has no `target`, no `download`, and no `rel="external"`;
* the URL is same-origin and under `basePath`;
* the URL matches a route, or the router has a `notFound` route;
* it isn't a same-page fragment link.

A same-origin link that matches no route, such as `/invoices/42.pdf` or a
server-side `/logout`, therefore navigates natively unless `notFound` is
configured. To hand a link to the server even then, add `rel="external"`:

```html
<a href="/invoices/42.pdf" rel="external">Download invoice</a>
```

Forms are handled only when they carry `data-naos-action`; other forms submit
natively. A GET form follows the same rules as a link. A POST form is handled
only when its URL matches a route; otherwise the browser submits it.

## Current Limits

These are known gaps. Each links to its tracking issue where there is one.

* Programmatic calls to a URL that matches no route do nothing: `navigate()`
  and GET `submit()` when there is no `notFound` route, and `submit()` with any
  other method even when there is one. They end with `naos:navigationabort`
  and reason `"not-found"`. Only clicks and form submissions fall back to the
  browser.
* Content in closed shadow roots is never intercepted.

## Server Rendering

`renderApp({ request, Cache, routes, render, expiresAt, actionData?,
basePath?, dehydrate? })` renders one GET request and returns `{ html,
snapshot, serializedSnapshot }`. Pass the serialized snapshot back to
`createRouter({ snapshot, snapshotCache, onSnapshotMismatch })` on the client
to reuse the server-rendered route instead of loading it again. Only cached
resources that `dehydrate(key, data)` accepts go into the snapshot. Requests it
can't render throw a `NaosRenderError` with an HTTP `status` (404, 403, 302
with `location`, or 405). `renderApp` supports one flat, tagged route per
request: nested routes, error routes and streaming aren't supported. See
[App rendering](../../docs/app-rendering.md) for the full flow and the
snapshot checks.

## Prefetch

`router.prefetch(to)` warms both the route module (`load`) and the loader
data. Routes whose `canEnter` guards deny or redirect are not prefetched at all.
Loader results are cached per URL for `prefetchTtl` milliseconds
(default 30 seconds; `0` restricts prefetch to module warming) and the next
navigation to that URL consumes the cached result instead of re-running the
loader. Prefetching never commits UI, an in-flight prefetch is aborted through
its loader `AbortSignal` when a navigation to a different URL supersedes it,
and a failed prefetch is dropped so the real navigation retries cleanly.
An action that ran (even if it, or a step after it, failed) and
`router.reload()` drop all prefetched loader data, so the next navigation loads
fresh data. Layouts that [keep their data](#data-of-layouts) aren't prefetched.
Navigations and prefetches run `load` and `loader` in parallel; a
submission waits for every level's `load` first, so an action never runs for a
view that can't be shown.

Anchors opt into declarative prefetch with `data-naos-prefetch`:

```html
<a href="/products/42" data-naos-prefetch="hover">Product</a>
<a href="/settings" data-naos-prefetch="focus">Settings</a>
<a href="/reports" data-naos-prefetch="viewport">Reports</a>
```

`hover` prefetches when the pointer rests on the link, `focus` when the keyboard
focus does, and `viewport` when the link stays in view (via
`IntersectionObserver`; environments without the API skip viewport prefetch).
The router waits 65 ms for the pointer and the focus and 150 ms for the
viewport, so crossing or scrolling past a list of links doesn't load all of
them. A link in view that goes to the page that is open doesn't prefetch it.

## View Transitions

`router.navigate(to, { viewTransition: true })` — or an anchor with
`data-naos-view-transition` — wraps the route commit in
`document.startViewTransition()`. While a transition runs,
`router.activeViewTransition` exposes `{ navigation, url }` and the router
dispatches `naos:viewtransitionstart` / `naos:viewtransitionend`. Scroll and
focus are restored as soon as the DOM update ran, so they are part of the
transition's new state. An error while mounting the new view skips the
transition and is reported like any other navigation error. Browsers
without the View Transition API and users preferring reduced motion
(`prefers-reduced-motion: reduce`) navigate normally without animation.

## Nested Routes and Layouts

Routes accept `children` with paths relative to the parent (a child path of
`"/"` is the index child and matches the parent path exactly). Deeper matches
win over parent params/wildcards, and flat routes behave exactly as before.

```ts snippet
{
  path: "/settings",
  tag: "app-settings-layout",
  children: [
    { path: "/", tag: "app-settings-overview" },
    { path: "profile/:user", tag: "app-settings-profile" },
  ],
}
```

The parent mounts first; the matched child mounts into the parent element's
child outlet. The outlet contract is explicit: the router looks for
`[data-naos-router-outlet]` in the parent route element's light DOM, then in
its open shadow root, or calls the route's `outlet(element, match)` resolver
when defined. A matched child without a resolvable outlet is a navigation
error (the configured `error` route commits).

Every level of the matched chain takes part in a navigation, from the
outermost layout down to the leaf: each level's `canEnter` runs in that order
(the first denial or redirect wins, so a guard on a layout protects all of its
children), then all levels' `load()` modules and loaders run. Each layout's
`element.naosRoute` carries its own `route` and loader `data`; the leaf keeps
the full match, including `actionData`.

Parent layout elements stay mounted while navigating between their children —
only levels whose route or own path params changed are re-created; the leaf
element always remounts. Shadow DOM implication: placing the outlet inside a
closed shadow root (or one the router must not reach into) requires the
explicit `outlet()` resolver, since the router only searches light DOM and
_open_ shadow roots.

### Data of Layouts

A layout that stays mounted also keeps its loader data: going from one child to
another runs only the loaders of the levels that change. The loader of a layout
runs again when

- a path param of the layout itself, or of a layout around it, changes,
- the search params change,
- the navigation goes to the page that is already open, like `router.reload()`,
- an action ran since the data was loaded, also one that failed or redirects.

Set `revalidate: true` on the route if its loader reads other parts of the URL,
or if its data has to be fresh on every navigation:

```ts snippet
{
  path: "/inbox",
  tag: "app-inbox-layout",
  loader: ({ navigation }) => loadUnreadCounts(navigation.signal),
  revalidate: true,
  children: [{ path: "message/:id", tag: "app-inbox-message" }],
}
```

## Route Metadata

Routes accept `meta` — an object or a `(match) => NaosRouteMeta` callback —
with `title`, `description`, `canonical`, and custom `tags` records. Metadata
merges from the outermost parent to the leaf (leaf wins per field; `tags`
concatenate), and the router owns the emitted head elements: managed tags are
marked `data-naos-router-meta` and replaced on every commit. The leaf route's
`title` field stays authoritative over `meta.title` when both are set.

```ts snippet
meta: ({ params }) => ({
  canonical: `https://example.com/products/${params.id}`,
  description: "Product detail",
  tags: [{ name: "og:type", content: "product" }],
  title: `Product ${params.id}`,
})
```

## Error Views and URLs

When a loader or action throws and an `error` fallback route is configured,
the URL advances with the same push/replace rules as a successful navigation
before the error view commits. The address bar always reflects the URL whose
load failed, so reloading reproduces the error state and back/forward stays
consistent with what is on screen. The error route's `load()` runs before it
mounts, like any route's; if that fails too, the previous view and its URL
stay and the navigation rejects with the load error.

The package is optional. It is not a dependency of generated Naos components,
`@naos-ui/runtime`, or `@naos-ui/primitives`, and it does not depend on React,
Next.js, TanStack Router, Angular, Lit, or a virtual DOM runtime.
