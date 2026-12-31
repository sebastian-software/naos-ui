/** How a navigation started: initial `load`, `push`, `replace`, back/forward `traverse`, or a form `action`. */
export type NaosNavigationType = "action" | "load" | "push" | "replace" | "traverse"

/** One navigation attempt. Its `signal` aborts when a newer navigation supersedes it. */
export type NaosNavigation = {
  readonly id: number
  readonly url: URL
  readonly from: URL | null
  readonly type: NaosNavigationType
  readonly signal: AbortSignal
}

/**
 * A route matched against a URL, with typed params, search params and the
 * loader and action results. Mounted route elements receive it as `naosRoute`.
 */
export type NaosRouteMatch<
  Route extends NaosRoute = NaosRoute,
  ParamsPath extends string = Route["path"],
> = {
  readonly actionData?: unknown
  readonly data?: unknown
  readonly route: Route
  readonly url: URL
  readonly params: NaosRouteParams<ParamsPath>
  readonly search: URLSearchParams
  readonly navigation: NaosNavigation
}

/** Arguments passed to a route `loader`. */
export type NaosLoaderArgs<
  Route extends NaosRoute = NaosRoute,
  ParamsPath extends string = Route["path"],
> = {
  readonly navigation: NaosNavigation
  readonly params: NaosRouteParams<ParamsPath>
  readonly request: Request
  readonly route: Route
  readonly search: URLSearchParams
  readonly url: URL
}

/** The form submission handed to a route `action`. */
export type NaosActionSubmission = {
  readonly form: HTMLFormElement | null
  readonly formData: FormData
  readonly method: string
  readonly submitter: HTMLElement | null
}

/** Arguments passed to a route `action`: the loader arguments plus the submission. */
export type NaosActionArgs<
  Route extends NaosRoute = NaosRoute,
  ParamsPath extends string = Route["path"],
> = NaosLoaderArgs<Route, ParamsPath> & NaosActionSubmission

/**
 * Why a navigation ended without committing: a newer navigation took over, a
 * `canEnter` guard denied it, or no route (and no `notFound` route) matched.
 */
export type NaosNavigationAbortReason = "blocked" | "not-found" | "superseded"

/** Redirect result created by {@link redirect}. */
export type NaosRedirect = {
  readonly replace?: boolean
  readonly to: string | URL
}

/** Element to focus after a route commit: a selector, or a function of the match. */
export type NaosFocusTarget = string | ((match: NaosRouteMatch) => Element | null | undefined)

/** Options for `focusRestoration`. */
export type NaosFocusRestorationOptions = {
  readonly target?: NaosFocusTarget
}

/** Arguments of `scrollRestoration.getKey`. */
export type NaosScrollKeyArgs = {
  readonly navigation: NaosNavigation | null
  readonly state: unknown
  readonly url: URL
}

/** A recorded scroll position. */
export type NaosScrollPosition = {
  readonly x: number
  readonly y: number
}

/** Options for `scrollRestoration`. `getKey` decides which entries share a position. */
export type NaosScrollRestorationOptions = {
  readonly getKey?: (args: NaosScrollKeyArgs) => string
}

/** Document title and head metadata a route applies when it commits. */
export type NaosRouteMeta = {
  readonly canonical?: string
  readonly description?: string
  /** Custom head tags; each record's entries become `<meta>` attributes. */
  readonly tags?: ReadonlyArray<Readonly<Record<string, string>>>
  readonly title?: string
}

/** Fields shared by every route record. */
export type NaosRouteBase<Path extends string = string> = {
  readonly path: Path
  /**
   * Nested child routes. Child paths are relative to this route's path, and a
   * child path of `"/"` matches this route's path exactly (index child).
   * Matched children mount into this route element's child outlet.
   */
  readonly children?: readonly NaosRoute[]
  // Callbacks receiving typed params use method syntax on purpose: methods are
  // compared bivariantly, so a route with a literal path (and therefore
  // narrower params) stays assignable to the base NaosRoute type.
  /** Handle a `data-naos-action` form or `router.submit()`. Return {@link redirect} to redirect. */
  action?(args: NaosActionArgs<NaosRoute<Path>>): Promise<unknown> | unknown
  /** Load data for the route. The result is `naosRoute.data`. Abort work on `navigation.signal`. */
  loader?(args: NaosLoaderArgs<NaosRoute<Path>>): Promise<unknown> | unknown
  /**
   * Run this layout's loader on every navigation, for a loader that reads the
   * whole URL or whose data has to be fresh. Otherwise a layout that stays
   * mounted keeps its data until its own params or the search params change,
   * an action runs or the page reloads.
   */
  readonly revalidate?: boolean
  /** Load the route's module, usually `() => import("./route.js")`. */
  load?(navigation: NaosNavigation): Promise<unknown> | unknown
  /** Where focus goes after this route commits. */
  readonly focusTarget?: NaosFocusTarget
  /**
   * Explicit child outlet resolver. When absent, the router looks for
   * `[data-naos-router-outlet]` in the route element's light DOM, then in its
   * open shadow root.
   */
  outlet?(element: HTMLElement, match: NaosRouteMatch<NaosRoute<Path>>): Element | null | undefined
  /** Properties to assign to the route element. */
  props?(match: NaosRouteMatch<NaosRoute<Path>>): Record<string, unknown>
  /** Attributes to set on the route element. `null` removes one. */
  attrs?(match: NaosRouteMatch<NaosRoute<Path>>): Record<string, string | null>
  /** Guard: `true` allows, `false` blocks, a URL or path redirects. */
  canEnter?(
    match: NaosRouteMatch<NaosRoute<Path>>,
  ): boolean | string | URL | Promise<boolean | string | URL>
  /** Head metadata for this route. */
  readonly meta?: NaosRouteMeta | ((match: NaosRouteMatch) => NaosRouteMeta)
  /** Document title for this route. */
  readonly title?: string | ((match: NaosRouteMatch) => string)
}

/** Route that mounts a custom element by tag name. */
export type NaosTagRoute<Path extends string = string> = NaosRouteBase<Path> & {
  readonly tag: string
  readonly createElement?: never
}

/** Route that mounts the element its `createElement` returns. */
export type NaosCreateElementRoute<Path extends string = string> = NaosRouteBase<Path> & {
  readonly tag?: never
  createElement(match: NaosRouteMatch<NaosRoute<Path>>): HTMLElement
}

/** A route record: a {@link NaosTagRoute} or a {@link NaosCreateElementRoute}. */
export type NaosRoute<Path extends string = string> =
  NaosTagRoute<Path> | NaosCreateElementRoute<Path>

/** A route created by {@link route}, keeping its literal path and nested `children` tuple. */
export type NaosDefinedRoute<
  Path extends string = string,
  Children extends readonly NaosRoute[] = readonly [],
> = NaosRoute<Path> & {
  readonly children: Children
}

/** Child route helper passed to a {@link route} `children` callback, carrying parent path params. */
export type NaosChildRouteBuilder<ParentPath extends string = "/"> = <
  const Path extends string,
  const Children extends readonly NaosRoute[] = readonly [],
>(
  path: Path,
  definition: NaosRouteDefinition<Path, JoinRoutePath<ParentPath, Path>, Children>,
) => NaosDefinedRoute<Path, Children>

type NaosRouteDefinitionBase<
  Path extends string,
  FullPath extends string,
  Children extends readonly NaosRoute[],
> = {
  /**
   * Nested child routes. Pass an array of {@link route} calls, or a callback
   * `(child) => [...]` whose `child()` helper threads this route's path params
   * into child loaders, actions, guards and match callbacks.
   */
  readonly children?: Children | ((child: NaosChildRouteBuilder<FullPath>) => Children)
  /** Handle a `data-naos-action` form or `router.submit()`. Return {@link redirect} to redirect. */
  action?(args: NaosActionArgs<NaosRoute<Path>, FullPath>): Promise<unknown> | unknown
  /** Load data for the route. The result is `naosRoute.data`. Abort work on `navigation.signal`. */
  loader?(args: NaosLoaderArgs<NaosRoute<Path>, FullPath>): Promise<unknown> | unknown
  /**
   * Run this layout's loader on every navigation, for a loader that reads the
   * whole URL or whose data has to be fresh. Otherwise a layout that stays
   * mounted keeps its data until its own params or the search params change,
   * an action runs or the page reloads.
   */
  readonly revalidate?: boolean
  /** Load the route's module, usually `() => import("./route.js")`. */
  load?(navigation: NaosNavigation): Promise<unknown> | unknown
  /** Where focus goes after this route commits. */
  readonly focusTarget?: NaosFocusTarget
  /**
   * Explicit child outlet resolver. When absent, the router looks for
   * `[data-naos-router-outlet]` in the route element's light DOM, then in its
   * open shadow root.
   */
  outlet?(
    element: HTMLElement,
    match: NaosRouteMatch<NaosRoute<Path>, FullPath>,
  ): Element | null | undefined
  /** Properties to assign to the route element. */
  props?(match: NaosRouteMatch<NaosRoute<Path>, FullPath>): Record<string, unknown>
  /** Attributes to set on the route element. `null` removes one. */
  attrs?(match: NaosRouteMatch<NaosRoute<Path>, FullPath>): Record<string, string | null>
  /** Guard: `true` allows, `false` blocks, a URL or path redirects. */
  canEnter?(
    match: NaosRouteMatch<NaosRoute<Path>, FullPath>,
  ): boolean | string | URL | Promise<boolean | string | URL>
  /** Head metadata for this route. */
  readonly meta?:
    NaosRouteMeta | ((match: NaosRouteMatch<NaosRoute<Path>, FullPath>) => NaosRouteMeta)
  /** Document title for this route. */
  readonly title?: string | ((match: NaosRouteMatch<NaosRoute<Path>, FullPath>) => string)
}

/** Route definition accepted by {@link route}. */
export type NaosRouteDefinition<
  Path extends string = string,
  FullPath extends string = Path,
  Children extends readonly NaosRoute[] = readonly [],
> =
  | (NaosRouteDefinitionBase<Path, FullPath, Children> & {
      readonly tag: string
      readonly createElement?: never
    })
  | (NaosRouteDefinitionBase<Path, FullPath, Children> & {
      readonly tag?: never
      createElement(match: NaosRouteMatch<NaosRoute<Path>, FullPath>): HTMLElement
    })

/** A `notFound` or `error` route. Its `path` is optional. */
export type NaosFallbackRoute =
  | (Omit<NaosTagRoute, "path"> & { readonly path?: string })
  | (Omit<NaosCreateElementRoute, "path"> & { readonly path?: string })

/** Search and hash parts for `router.href()`. */
export type NaosHrefOptions = {
  readonly hash?: string
  readonly search?:
    URLSearchParams | Record<string, string | number | boolean | null | undefined> | string
}

/**
 * Per-navigation options. `focus` and `scroll` default to `true` (when the
 * router-wide restoration is on); `viewTransition` defaults to `false`.
 */
export type NaosNavigateOptions = {
  readonly focus?: boolean
  readonly replace?: boolean
  readonly scroll?: boolean
  readonly viewTransition?: boolean
}

/** Options for `router.submit()`. A `GET` submission navigates with the form data as search params. */
export type NaosSubmitOptions = {
  readonly focus?: boolean
  readonly form?: HTMLFormElement | null
  readonly formData?:
    | FormData
    | URLSearchParams
    | Record<string, FormDataEntryValue | boolean | number | null | undefined>
  readonly method?: string
  readonly replace?: boolean
  readonly scroll?: boolean
  readonly submitter?: HTMLElement | null
  readonly viewTransition?: boolean
}

/** Resource cache that can be serialized into and restored from an app snapshot. */
export type NaosSnapshotCache = {
  dehydrate(): ReadonlyArray<readonly [string, unknown]>
  hydrate(entries: ReadonlyArray<readonly [string, unknown]>): void
}

/** Server-rendered route state produced by {@link renderApp}. */
export type NaosAppSnapshot = {
  readonly version: 1
  readonly url: string
  readonly route: string
  readonly expiresAt: number
  readonly data: unknown
  readonly actionData: unknown
  readonly resources: ReadonlyArray<readonly [string, unknown]>
}

/** Why the client router discarded a snapshot and loaded the route itself. */
export type NaosSnapshotMismatchReason = "invalid" | "stale" | "url" | "route" | "shell" | "cache"

/** Options for {@link createRouter}. Only `outlet` and `routes` are required. */
export type NaosRouterOptions<Routes extends readonly NaosRoute[]> = {
  /** Snapshot from {@link renderApp}, to reuse the server-rendered route on start. */
  readonly snapshot?: unknown
  /** Cache to hydrate from the snapshot's resources. */
  readonly snapshotCache?: NaosSnapshotCache
  /** Called when the snapshot can't be used. */
  readonly onSnapshotMismatch?: (reason: NaosSnapshotMismatchReason) => void
  /** Path prefix the app is mounted under. Defaults to `"/"`. */
  readonly basePath?: string
  /** Move focus after route commits. Defaults to `true`. */
  readonly focusRestoration?: boolean | NaosFocusRestorationOptions
  /** Where links and action forms are intercepted. Defaults to `document`. */
  readonly linkRoot?: ParentNode & EventTarget
  /** Route mounted when nothing matches. */
  readonly notFound?: NaosFallbackRoute
  /** Route mounted when a navigation fails. */
  readonly error?: NaosFallbackRoute
  /** Element the matched route element mounts into. */
  readonly outlet: Element
  /**
   * Milliseconds a prefetched loader result stays reusable by the next
   * navigation to the same URL. `0` disables loader-data caching so
   * `prefetch()` only warms route modules. Defaults to 30 seconds.
   */
  readonly prefetchTtl?: number
  /** Route table, usually from {@link defineRoutes}. */
  readonly routes: Routes
  /** Restore scroll positions on back/forward and scroll to top or hash otherwise. Defaults to `true`. */
  readonly scrollRestoration?: boolean | NaosScrollRestorationOptions
}

/** The view transition in progress, from `router.activeViewTransition`. */
export type NaosViewTransitionState = {
  readonly navigation: NaosNavigation
  readonly url: URL
}

/** `detail` types of the events the router dispatches on itself and on the outlet. */
export type NaosRouterEventMap<Routes extends readonly NaosRoute[]> = {
  "naos:actioncommit": {
    readonly data: unknown
    readonly match: NaosRouteMatch<Routes[number]>
    readonly navigation: NaosNavigation
    readonly submission: NaosActionSubmission
  }
  "naos:actionerror": {
    readonly error: unknown
    readonly navigation: NaosNavigation
    readonly submission: NaosActionSubmission
  }
  "naos:actionstart": {
    readonly navigation: NaosNavigation
    readonly submission: NaosActionSubmission
  }
  "naos:navigationabort": {
    readonly navigation: NaosNavigation
    readonly reason: NaosNavigationAbortReason
  }
  "naos:navigationcommit": {
    readonly match: NaosRouteMatch<Routes[number]>
    readonly navigation: NaosNavigation
  }
  "naos:navigationerror": {
    readonly error: unknown
    readonly navigation: NaosNavigation
  }
  "naos:navigationstart": {
    readonly navigation: NaosNavigation
  }
  "naos:routechange": {
    readonly match: NaosRouteMatch<Routes[number]>
    readonly navigation: NaosNavigation
  }
  "naos:viewtransitionstart": {
    readonly navigation: NaosNavigation
    readonly url: URL
  }
  "naos:viewtransitionend": {
    readonly navigation: NaosNavigation
    readonly url: URL
  }
}

/** Name of a router event. */
export type NaosRouterEventName = keyof NaosRouterEventMap<readonly NaosRoute[]>

type InternalRouterOptions<Routes extends readonly NaosRoute[]> = NaosRouterOptions<Routes> & {
  readonly platform?: RouterPlatform
}

type StripTrailingSlash<Path extends string> = Path extends "/"
  ? "/"
  : Path extends `${infer Head}/`
    ? StripTrailingSlash<Head extends "" ? "/" : Head>
    : Path

type NormalizeRoutePath<Path extends string> = string extends Path
  ? string
  : Path extends "*"
    ? "*"
    : Path extends `/${string}`
      ? StripTrailingSlash<Path>
      : `/${StripTrailingSlash<Path>}`

type JoinRoutePath<Base extends string, Path extends string> = string extends Base
  ? string
  : string extends Path
    ? string
    : Path extends "*"
      ? NormalizeRoutePath<Base> extends "/"
        ? "*"
        : `${NormalizeRoutePath<Base>}/*`
      : NormalizeRoutePath<Path> extends "/"
        ? NormalizeRoutePath<Base>
        : NormalizeRoutePath<Base> extends "/"
          ? NormalizeRoutePath<Path>
          : `${NormalizeRoutePath<Base>}${NormalizeRoutePath<Path>}`

type NestedRoutePaths<
  Routes extends readonly NaosRoute[],
  Base extends string,
> = Routes extends readonly []
  ? never
  : number extends Routes["length"]
    ? Routes[number] extends infer Child extends NaosRoute
      ? Child extends { readonly path: infer ChildPath extends string }
        ? string extends ChildPath
          ? never
          : RouteEntryPath<Child, Base>
        : never
      : never
    : {
        [Index in keyof Routes]: Routes[Index] extends NaosRoute
          ? RouteEntryPath<Routes[Index], Base>
          : never
      }[number]

type RouteEntryPath<Route extends NaosRoute, Base extends string = "/"> = Route extends {
  readonly path: infer Path extends string
}
  ? string extends Path
    ? string
    : JoinRoutePath<Base, Path> extends infer FullPath extends string
      ? | FullPath
        | (Exclude<Route["children"], undefined> extends infer Children extends readonly NaosRoute[]
            ? NestedRoutePaths<Children, FullPath>
            : never)
      : never
  : never

type RoutePath<Routes extends readonly NaosRoute[]> = Routes extends readonly []
  ? never
  : number extends Routes["length"]
    ? RouteEntryPath<Routes[number]>
    : {
        [Index in keyof Routes]: Routes[Index] extends NaosRoute
          ? RouteEntryPath<Routes[Index]>
          : never
      }[number]

type SplitPathParam<Param extends string> = Param extends `${infer Name}?`
  ? Name
  : Param extends `${infer Name}*`
    ? Name
    : Param

type PathParamNames<Path extends string> = string extends Path
  ? string
  : Path extends `${string}:${infer Param}/${infer Rest}`
    ? SplitPathParam<Param> | PathParamNames<`/${Rest}`>
    : Path extends `${string}:${infer Param}`
      ? SplitPathParam<Param>
      : never

type PathParamValue = string | number | boolean

/** Params for `href()`: optional (`:name?`) and wildcard (`:name*`) ones may be left out. */
export type NaosPathParams<Path extends string> = [PathParamNames<Path>] extends [never]
  ? Record<string, never>
  : string extends Path
    ? Record<string, PathParamValue>
    : Record<RequiredPathParamName<PathParamSpec<Path>>, PathParamValue> &
        Partial<Record<OptionalPathParamName<PathParamSpec<Path>>, PathParamValue | null>>

type PathParamSpec<Path extends string> = Path extends `${string}:${infer Param}/${infer Rest}`
  ? Param | PathParamSpec<`/${Rest}`>
  : Path extends `${string}:${infer Param}`
    ? Param
    : never

type RequiredPathParamName<Spec extends string> = Spec extends `${string}?` | `${string}*`
  ? never
  : Spec

type OptionalPathParamName<Spec extends string> = Spec extends `${infer Name}?`
  ? Name
  : Spec extends `${infer Name}*`
    ? Name
    : never

/** Params parsed from a path template: `:name` is required, `:name?` and `:name*` are optional. */
export type NaosRouteParams<Path extends string> = string extends Path
  ? Readonly<Record<string, string>>
  : Readonly<
      Record<RequiredPathParamName<PathParamSpec<Path>>, string> &
        Partial<Record<OptionalPathParamName<PathParamSpec<Path>>, string>>
    >

type CompiledPath = {
  /** Non-null when the route path has no params or wildcards. */
  readonly staticPath: string | null
  exec(pathname: string): Readonly<Record<string, string>> | null
}

type RouteMatcher = {
  readonly route: NaosRoute
  /** Route chain from the outermost parent to the matched leaf. */
  readonly chain: readonly NaosRoute[]
  readonly staticPath: string | null
  exec(pathname: string): Readonly<Record<string, string>> | null
}

type CompiledRouteTable = {
  readonly matchers: readonly RouteMatcher[]
  readonly staticRoutes: ReadonlyMap<
    string,
    { readonly index: number; readonly matcher: RouteMatcher }
  >
  readonly dynamicMatchers: readonly { readonly index: number; readonly matcher: RouteMatcher }[]
}

type MatchedRoute = {
  readonly chain: readonly NaosRoute[]
  readonly params: Readonly<Record<string, string>>
  readonly route: NaosRoute
}

type RouteElement = HTMLElement & {
  naosRoute?: NaosRouteMatch
}

/** Loader results per route level, outermost layout first, and what they were loaded for. */
type LevelData = {
  readonly values: readonly unknown[]
  /** Which of `values` weren't loaded, because their layouts keep them while they stay mounted. */
  readonly kept: KeptData
  /** The router's `#dataGeneration` when the loaders started. */
  readonly generation: number
  // Copied, because apps can change a `URL` they navigated to.
  /** Without a slash at the end. */
  readonly pathname: string
  readonly search: string
}

/** The data of mounted layouts by level, for those whose loader doesn't run again. */
type KeptData = ReadonlyArray<{ readonly data: unknown } | undefined>

type MountedLevel = {
  readonly element: RouteElement
  readonly paramsKey: string
  readonly route: NaosRoute | NaosFallbackRoute
}

type RouterPlatform = {
  readonly document: Document
  readonly history: History
  readonly location: Location
  /** Keeps scroll positions across reloads; `null` when unavailable. */
  readonly storage?: Pick<Storage, "getItem" | "setItem"> | null
  addEventListener(name: "pagehide" | "popstate", listener: EventListener): void
  getScrollPosition(): NaosScrollPosition
  removeEventListener(name: "pagehide" | "popstate", listener: EventListener): void
  scrollTo(position: NaosScrollPosition): void
}

type ViewTransitionDocument = Document & {
  startViewTransition?: (callback: () => void) => {
    readonly finished?: Promise<unknown>
    readonly updateCallbackDone?: Promise<unknown>
    skipTransition?(): void
  }
}

/** What a navigation's `canEnter` guards decided, outermost layout first. */
type GuardOutcome = "allow" | "deny" | "superseded" | { readonly redirect: string | URL }

// Registered so a second copy of the router (another bundle) still recognizes
// redirects created by this one.
const REDIRECT_BRAND = Symbol.for("@naos-ui/router.redirect")

const ROUTER_EVENT_NAMES = new Set<string>([
  "naos:actioncommit",
  "naos:actionerror",
  "naos:actionstart",
  "naos:navigationabort",
  "naos:navigationcommit",
  "naos:navigationerror",
  "naos:navigationstart",
  "naos:routechange",
  "naos:viewtransitionstart",
  "naos:viewtransitionend",
])

const MAX_REDIRECTS = 10
const MAX_PARSED_HREF_CACHE = 1000
const MAX_COMPILED_PATH_CACHE = 1024
const COMPILED_PATH_CACHE = new Map<string, CompiledPath>()
const COMPILED_ROUTE_TABLE_CACHE = new WeakMap<readonly NaosRoute[], CompiledRouteTable>()
const SEEN_RENDER_ROUTE_ARRAYS = new WeakSet<readonly NaosRoute[]>()
const EMPTY_ROUTE_CHAIN: readonly NaosRoute[] = []
const NON_JSON_SNAPSHOT_ERROR = "App snapshot contains non-JSON data or an invalid expiry."
/** How long the pointer or focus rests on a link before it prefetches. */
const INTENT_PREFETCH_DELAY = 65
/** How long a link is in the viewport before it prefetches. */
const VIEWPORT_PREFETCH_DELAY = 150
const VIEWPORT_PREFETCH_SELECTOR = 'a[data-naos-prefetch="viewport"]'
const SHADOW_ROOT_EVENTS = ["submit", "pointerover", "focusin"] as const
/** What makes a link prefetch when it lasts for a moment. */
type PrefetchIntent = "focus" | "hover"
const HEADING_TAGS = new Set(["h1", "h2", "h3", "h4", "h5", "h6"])
const SCROLL_STATE_KEY = "__naosScrollKey"
/** sessionStorage item holding scroll positions per history entry. */
const SCROLL_STORAGE_KEY = "naos-router:scroll-positions"
/** History entries whose scroll position is remembered, most recent first. */
const MAX_SCROLL_POSITIONS = 200
const DEFAULT_PREFETCH_TTL = 30_000

/** One level of a match, ready to mount: every route callback already ran. */
type PreparedLevel = {
  readonly attrs: Record<string, string | null>
  readonly element: RouteElement
  /** Reused layout or adopted server element: updated where it already is. */
  readonly inPlace: boolean
  readonly match: NaosRouteMatch
  readonly paramsKey: string
  readonly props: Record<string, unknown>
  readonly route: NaosRoute | NaosFallbackRoute
}

/** Title and metadata of a match, resolved from its routes' callbacks. */
type ResolvedHead = {
  canonical?: string
  description?: string
  /** The leaf route's own `title` field, which wins over `meta.title`. */
  readonly leafTitle: string | undefined
  readonly tags: Array<Readonly<Record<string, string>>>
  title?: string
}

type ParsedLinkHref = {
  readonly internalPath: string
  readonly prefixPath: string
  readonly searchParams: URLSearchParams | null
}

/** A commit while it settles scroll, with the start() it belongs to. */
type ScrollSettleOwner = { readonly generation: number }

type PrefetchEntry = {
  readonly controller: AbortController
  /** Route module loads running alongside the loaders, if any. */
  readonly loadPromise: Promise<unknown> | null
  /** The loaders by route level, outermost layout first. Layouts that keep their data have none. */
  readonly levels: ReadonlyArray<
    { readonly controller: AbortController; readonly data: Promise<unknown> } | undefined
  >
  /** The data of `levels`. */
  readonly promise: Promise<unknown[]>
  expiresAt: number
  settled: boolean
}

/**
 * Declare one route with a literal path and typed nested `children`.
 *
 * Pass `children` as an array of `route()` calls, or as a callback
 * `(child) => [...]` so child `loader`, `action`, `canEnter`, `props`,
 * `attrs`, `outlet`, `createElement`, `meta`, and `title` callbacks receive
 * the merged parent and child path params.
 *
 * @example
 * ```ts
 * const routes = defineRoutes([
 *   route("/products/:id", {
 *     tag: "app-product",
 *     loader: ({ params }) => params.id,
 *     children: (child) => [
 *       child("/", { tag: "app-product-overview" }),
 *       child("/reviews/:reviewId", {
 *         tag: "app-product-reviews",
 *         loader: ({ params }) => [params.id, params.reviewId],
 *       }),
 *     ],
 *   }),
 * ])
 * ```
 */
export function route<
  const Path extends string,
  const Children extends readonly NaosRoute[] = readonly [],
>(
  path: Path,
  definition: NaosRouteDefinition<Path, NormalizeRoutePath<Path>, Children>,
): NaosDefinedRoute<Path, Children> {
  const { children, ...rest } = definition
  const resolvedChildren = (
    typeof children === "function"
      ? children(route as NaosChildRouteBuilder<NormalizeRoutePath<Path>>)
      : (children ?? [])
  ) as Children
  return {
    ...rest,
    path,
    children: resolvedChildren,
  } as NaosDefinedRoute<Path, Children>
}

// The mapped signature infers each route's path literal so loaders, actions,
// and match callbacks get typed params contextually, while preserving any
// `children` tuple built with `route()` for typed nested `href()`. Elements
// widen to NaosRoute<Path> in the return type; code that needs the
// tag/createElement subtype after defineRoutes narrows via "tag" in route.
/**
 * Declare a route table. Returns `routes` unchanged, but infers each path
 * literal so loaders, actions and match callbacks get typed params.
 *
 * @example
 * ```ts
 * const routes = defineRoutes([
 *   { path: "/", tag: "app-home" },
 *   {
 *     path: "/products/:id",
 *     tag: "app-product",
 *     load: () => import("./routes/app-product.js"),
 *     loader: ({ params, navigation }) =>
 *       fetch(`/api/products/${params.id}`, { signal: navigation.signal }).then((r) => r.json()),
 *   },
 * ])
 * ```
 */
export function defineRoutes<
  const Routes extends readonly NaosDefinedRoute<string, readonly NaosRoute[]>[],
>(routes: Routes): Routes
export function defineRoutes<const Paths extends readonly string[]>(routes: {
  readonly [Index in keyof Paths]: NaosRoute<Paths[Index]>
}): { readonly [Index in keyof Paths]: NaosRoute<Paths[Index]> }
export function defineRoutes(routes: readonly NaosRoute[]): readonly NaosRoute[] {
  return routes
}

/**
 * Create a router that mounts route elements into `options.outlet`. Call
 * `start()` to intercept links and forms and render the current URL.
 *
 * @example
 * ```ts
 * const router = createRouter({ outlet: document.querySelector("main")!, routes })
 * router.start()
 * ```
 */
export function createRouter<const Routes extends readonly NaosRoute[]>(
  options: NaosRouterOptions<Routes>,
): NaosRouter<Routes> {
  return new NaosRouter(options)
}

/**
 * Create a redirect result for a route `action`. Other action results,
 * including objects with a `to` field, become `actionData`.
 *
 * @param to - Target path or URL. Root-relative paths are inside `basePath`.
 * @param options - `replace: true` replaces the current history entry.
 */
export function redirect(
  to: string | URL,
  options: { readonly replace?: boolean } = {},
): NaosRedirect {
  // Only results of redirect() redirect: an action may return any data with a
  // `to` field (a message recipient, a transfer target) as its actionData.
  return Object.assign({ replace: options.replace, to }, { [REDIRECT_BRAND]: true })
}

/**
 * Router instance returned by {@link createRouter}. It is an `EventTarget`
 * that dispatches the events in {@link NaosRouterEventMap}.
 */
export class NaosRouter<
  Routes extends readonly NaosRoute[] = readonly NaosRoute[],
> extends EventTarget {
  /** Normalized base path, `"/"` when the app is at the root. */
  readonly basePath: string
  /** Element the route elements mount into. */
  readonly outlet: Element
  /** The route table. */
  readonly routes: Routes

  #activeController: AbortController | null = null
  #activeNavigation: NaosNavigation | null = null
  #currentMatch: NaosRouteMatch<Routes[number]> | null = null
  #currentScrollKey: string | null = null
  #focusRestoration: NaosFocusRestorationOptions | false
  #linkRoot: (ParentNode & EventTarget) | null
  /** Module loads per route, with the signal of the navigation that started each. */
  #loadPromises = new WeakMap<
    NaosRoute | NaosFallbackRoute,
    { readonly promise: Promise<unknown>; readonly signal: AbortSignal }
  >()
  #initialTitle: string | null = null
  #routeTable: CompiledRouteTable
  #mountedLevels: MountedLevel[] = []
  /** The data of `#mountedLevels`. */
  #mountedData: LevelData | null = null
  /** Counts the actions and reloads after which loaded data isn't trusted any more. */
  #dataGeneration = 0
  #navigationId = 0
  #notFound: NaosFallbackRoute | null
  #error: NaosFallbackRoute | null
  #platform: RouterPlatform
  #prefetchCache = new Map<string, PrefetchEntry>()
  /**
   * Back/forward moved the address bar to a URL whose view isn't mounted yet.
   * Until a navigation commits, one that ends without committing puts the
   * mounted view's URL back, whichever navigation (or redirect) it is.
   */
  #traversalPending = false
  /**
   * Counts history changes, by the router or by back/forward. A navigation
   * takes its own write back only if nothing changed history since.
   */
  #historyWrites = 0
  /** Prefetches still checking guards or loading modules, by URL. */
  #pendingPrefetches = new Map<AbortController, string>()
  #prefetchObserver: IntersectionObserver | null = null
  /** The links under the pointer and with the focus, and the timers that prefetch them. */
  #prefetchIntents: {
    [Trigger in PrefetchIntent]?: {
      readonly anchor: HTMLAnchorElement
      readonly timer: ReturnType<typeof setTimeout>
    }
  } = {}
  /** Links in the viewport that will prefetch if they stay there. */
  #viewportTimers = new Map<Element, ReturnType<typeof setTimeout>>()
  /** Watches the link root for inserted/removed content. */
  #domObserver: MutationObserver | null = null
  /** Shadow roots already scanned once for viewport-prefetch links. */
  #scannedViewportShadowRoots = new WeakSet<ShadowRoot>()
  /** Currently active anchors from the last commit, for incremental updates. */
  #activeLinks = new Set<HTMLAnchorElement>()
  #activeLinksInitialized = false
  #parsedHrefOrigin: string | null = null
  #parsedHrefCache = new Map<string, ParsedLinkHref | null>()
  #prefetchTtl: number
  #activeViewTransition: NaosViewTransitionState | null = null
  #previousNativeScrollRestoration: History["scrollRestoration"] | null = null
  #scrollKeyId = 0
  /**
   * Makes this document's scroll keys unique: after a reload the counter
   * starts over, while older history entries still carry their keys.
   */
  #scrollKeyPrefix = Math.random().toString(36).slice(2, 10)
  /**
   * Until the first commit after start(), nothing saves the scroll position:
   * the initial load still has to restore the stored one, and the page may
   * not show the entry the scroll key belongs to yet.
   */
  #scrollSavesPaused = true
  /** Counts start() calls: a commit only ends the pause of its own start(). */
  #startGeneration = 0
  /**
   * The commit whose view is mounting or mounted but whose scroll isn't
   * restored yet. Meanwhile `#currentScrollKey` still names the previous
   * entry, so nothing saves scroll and the address bar's entry isn't adopted.
   */
  #scrollSettling: ScrollSettleOwner | null = null
  /** Scroll position per history entry, least recently saved first. */
  #scrollPositions = new Map<string, NaosScrollPosition>()
  #scrollPositionsDirty = false
  #scrollRestoration: NaosScrollRestorationOptions | false
  #started = false
  #initialSnapshot: unknown
  #snapshotCache: NaosSnapshotCache | undefined
  #onSnapshotMismatch: ((reason: NaosSnapshotMismatchReason) => void) | undefined
  #hydrating = false
  /** Open shadow roots inside the link root. The router listens on each and observes it. */
  #shadowRoots = new Set<ShadowRoot>()
  /** Events already handled, so a shadow root and the link root never both act. */
  #handledEvents = new WeakSet<Event>()

  constructor(options: InternalRouterOptions<Routes>) {
    super()
    this.#initialSnapshot = options.snapshot
    this.#snapshotCache = options.snapshotCache
    this.#onSnapshotMismatch = options.onSnapshotMismatch
    this.basePath = normalizeBasePath(options.basePath ?? "/")
    this.outlet = options.outlet
    this.routes = options.routes
    this.#linkRoot = options.linkRoot ?? defaultLinkRoot()
    this.#notFound = options.notFound ?? null
    this.#error = options.error ?? null
    this.#platform = options.platform ?? defaultPlatform()
    this.#prefetchTtl = options.prefetchTtl ?? DEFAULT_PREFETCH_TTL
    this.#focusRestoration = normalizeFocusRestoration(options.focusRestoration)
    this.#scrollRestoration = normalizeScrollRestoration(options.scrollRestoration)
    this.#routeTable = getCompiledRouteTable(options.routes)
  }

  /** Match of the committed route, or `null` before the first commit. */
  get currentMatch(): NaosRouteMatch<Routes[number]> | null {
    return this.#currentMatch
  }

  /** The view transition in progress, or `null`. */
  get activeViewTransition(): NaosViewTransitionState | null {
    return this.#activeViewTransition
  }

  /** Start intercepting links, forms and history changes, and render the current URL. */
  start(): void {
    if (this.#started) return
    this.#started = true
    this.#linkRoot?.addEventListener("click", this.#onClick)
    this.#linkRoot?.addEventListener("submit", this.#onSubmit)
    this.#linkRoot?.addEventListener("pointerover", this.#onPointerOver)
    this.#linkRoot?.addEventListener("focusin", this.#onFocusIn)
    this.#platform.addEventListener("popstate", this.#onPopState)
    this.#startViewportPrefetch()
    this.#startDomObserver()
    this.#startGeneration += 1
    this.#scrollSavesPaused = true
    this.#startNativeScrollRestoration()
    this.#navigateToUrl(this.#currentUrl(), {
      detached: true,
      focus: false,
      history: "none",
      scroll: false,
      type: "load",
      viewTransition: false,
    }).catch(this.#reportDetachedFailure)
  }

  /** Remove the router's listeners and abort pending navigations and prefetches. Mounted elements stay. */
  stop(): void {
    if (!this.#started) return
    this.#started = false
    this.#linkRoot?.removeEventListener("click", this.#onClick)
    this.#linkRoot?.removeEventListener("submit", this.#onSubmit)
    this.#linkRoot?.removeEventListener("pointerover", this.#onPointerOver)
    this.#linkRoot?.removeEventListener("focusin", this.#onFocusIn)
    this.#platform.removeEventListener("popstate", this.#onPopState)
    for (const root of this.#shadowRoots) this.#unwatchShadowRoot(root)
    this.#stopViewportPrefetch()
    this.#domObserver?.disconnect()
    this.#domObserver = null
    this.#scannedViewportShadowRoots = new WeakSet()
    // A later start() restores this position like after a reload.
    this.#saveScrollBeforeLeaving()
    this.#persistScrollPositions()
    this.#stopNativeScrollRestoration()
    this.#forgetPrefetchIntent("hover")
    this.#forgetPrefetchIntent("focus")
    // What changes until a later start() is unknown.
    this.#dropLoadedData()
    this.#activeController?.abort()
    this.#activeController = null
    this.#activeNavigation = null
    this.#traversalPending = false
    // Counts as a newer navigation for work still in flight: a redirect
    // whose abort listener stopped the router doesn't start.
    this.#navigationId += 1
  }

  /** Build an href inside `basePath` from a route path template and its params. */
  href<Path extends RoutePath<Routes>>(
    path: Path,
    params?: NaosPathParams<Path>,
    options?: NaosHrefOptions,
  ): string {
    const resolvedPath = interpolatePath(String(path), params ?? {})
    const pathname = joinBasePath(this.basePath, resolvedPath)
    return appendUrlParts(pathname, options)
  }

  /** Match a URL against the route table without navigating. */
  match(to: string | URL): NaosRouteMatch<Routes[number]> | null {
    const url = this.#resolveUrl(to)
    const matched = this.#findRoute(url)
    if (!matched) return null
    return {
      route: matched.route as Routes[number],
      url,
      params: matched.params,
      search: url.searchParams,
      navigation: this.#activeNavigation ?? this.#createNavigation(url, "load"),
    }
  }

  /**
   * Navigate to `to`. Resolves to the committed match, or `null` when the
   * navigation didn't commit (superseded, blocked or not found).
   */
  navigate(
    to: string | URL,
    options: NaosNavigateOptions = {},
  ): Promise<NaosRouteMatch<Routes[number]> | null> {
    return this.#navigate(to, options, false)
  }

  #navigate(
    to: string | URL,
    options: NaosNavigateOptions,
    detached: boolean,
  ): Promise<NaosRouteMatch<Routes[number]> | null> {
    return this.#navigateToUrl(this.#resolveUrl(to), {
      detached,
      focus: options.focus ?? true,
      history: options.replace ? "replace" : "push",
      scroll: options.scroll ?? true,
      type: options.replace ? "replace" : "push",
      viewTransition: options.viewTransition ?? false,
    })
  }

  /** Navigate to `to`, replacing the current history entry. */
  replace(
    to: string | URL,
    options: Omit<NaosNavigateOptions, "replace"> = {},
  ): Promise<NaosRouteMatch<Routes[number]> | null> {
    return this.navigate(to, { ...options, replace: true })
  }

  /** Go back one history entry. */
  back(): void {
    this.#platform.history.back()
  }

  /** Go forward one history entry. */
  forward(): void {
    this.#platform.history.forward()
  }

  /** Navigate to the current URL again, re-running guards and loaders. */
  reload(
    options: Omit<NaosNavigateOptions, "replace"> = {},
  ): Promise<NaosRouteMatch<Routes[number]> | null> {
    // A reload asks for fresh data: like after an action, no loader result
    // (for this URL or any other) is trusted any more.
    this.#dropLoadedData()
    return this.replace(this.#currentUrl(), options)
  }

  /**
   * Warm the route module and loader data for `to` without committing UI.
   * Loader results are reused for `prefetchTtl` milliseconds.
   */
  async prefetch(to: string | URL): Promise<void> {
    const url = this.#resolveUrl(to)
    const matched = this.#findRoute(url)
    if (!matched) return

    const fresh = this.#prefetchCache.get(url.href)
    if (fresh && Date.now() < fresh.expiresAt) {
      await (fresh.loadPromise ? Promise.all([fresh.loadPromise, fresh.promise]) : fresh.promise)
      return
    }

    const controller = new AbortController()
    const navigation: NaosNavigation = {
      id: this.#navigationId,
      url,
      from: this.#currentMatch?.url ?? null,
      type: "load",
      signal: controller.signal,
    }
    const match = {
      route: matched.route as Routes[number],
      url,
      params: matched.params,
      search: url.searchParams,
      navigation,
    } satisfies NaosRouteMatch<Routes[number]>
    // Loaders often call APIs that assume the guard passed: a route the user
    // may not enter (or one that would redirect) is not warmed at all.
    // Until its loaders run (and it enters the cache), a superseding
    // navigation reaches this prefetch through the pending list.
    this.#pendingPrefetches.set(controller, url.href)
    let guard: GuardOutcome
    try {
      guard = hasGuards(matched.chain)
        ? await this.#runGuards(
            matched.chain,
            match,
            matched.route,
            () => !controller.signal.aborted,
          )
        : "allow"
    } catch (error) {
      this.#pendingPrefetches.delete(controller)
      throw error
    }
    if (guard !== "allow" || controller.signal.aborted) {
      this.#pendingPrefetches.delete(controller)
      return
    }

    const kept = this.#keptData(matched.chain, url, matched.params)
    const hasLoad = matched.chain.some((level) => level.load)
    const hasLoader = matched.chain.some((level, index) => level.loader && !kept[index])
    if (!hasLoader || this.#prefetchTtl <= 0) {
      try {
        await this.#loadRoutes(matched.chain, navigation)
      } finally {
        this.#pendingPrefetches.delete(controller)
      }
      return
    }

    this.#pendingPrefetches.delete(controller)
    // Re-check after any guard await. Rapid duplicate triggers that all
    // suspended above resume one at a time; the first continuation writes the
    // entry synchronously, so later ones dedup here.
    const existing = this.#prefetchCache.get(url.href)
    if (existing && Date.now() < existing.expiresAt) {
      await (existing.loadPromise
        ? Promise.all([existing.loadPromise, existing.promise])
        : existing.promise)
      return
    }

    this.#pruneExpiredPrefetches()
    let entry: PrefetchEntry | null = null
    // Start module loads synchronously before loaders so call-start order is
    // preserved while async network I/O overlaps.
    const loadPromise = this.#loadRoutes(matched.chain, navigation)
    const guardedLoad = hasLoad
      ? loadPromise.catch((error: unknown) => {
          controller.abort(error)
          if (entry && this.#prefetchCache.get(url.href) === entry) {
            this.#prefetchCache.delete(url.href)
          }
          throw error
        })
      : null
    const levels = matched.chain.map((level, index) => {
      if (!level.loader || kept[index]) return undefined
      const { controller: own } = createLinkedAbortController(controller.signal)
      const ownMatch = { ...match, navigation: { ...navigation, signal: own.signal } }
      const data = this.#runLoader(level, levelMatch(ownMatch, level, matched.route))
      return { controller: own, data }
    })
    const promise = Promise.all(
      levels.map((level) =>
        level?.data.catch((error: unknown) => {
          // Stopped on its own: the navigation doesn't need this level.
          if (level.controller.signal.aborted && !controller.signal.aborted) return
          throw error
        }),
      ),
    )
    entry = {
      controller,
      levels,
      loadPromise: guardedLoad,
      promise,
      expiresAt: Date.now() + this.#prefetchTtl,
      settled: false,
    }
    this.#prefetchCache.set(url.href, entry)
    promise.then(
      () => {
        entry.settled = true
      },
      () => {
        entry.settled = true
        if (this.#prefetchCache.get(url.href) === entry) {
          this.#prefetchCache.delete(url.href)
        }
      },
    )
    await (guardedLoad ? Promise.all([guardedLoad, promise]) : promise)
  }

  #consumePrefetchedData(url: URL): PrefetchEntry | null {
    const entry = this.#prefetchCache.get(url.href)
    if (!entry) return null
    this.#prefetchCache.delete(url.href)
    if (Date.now() >= entry.expiresAt || entry.controller.signal.aborted) {
      return null
    }
    return entry
  }

  /** Aborts every prefetch and trusts no loader result from before, also none of mounted layouts. */
  #dropLoadedData(): void {
    this.#abortPrefetches(null)
    this.#prefetchCache.clear()
    this.#dataGeneration += 1
  }

  /** Forgets finished prefetches nobody consumed in time. */
  #pruneExpiredPrefetches(): void {
    const now = Date.now()
    for (const [href, entry] of this.#prefetchCache) {
      if (entry.settled && now >= entry.expiresAt) this.#prefetchCache.delete(href)
    }
  }

  #abortPrefetches(except: URL | null): void {
    for (const [controller, href] of this.#pendingPrefetches) {
      if (except && href === except.href) continue
      controller.abort()
      this.#pendingPrefetches.delete(controller)
    }
    for (const [href, entry] of this.#prefetchCache) {
      if (except && href === except.href) continue
      if (!entry.settled) {
        entry.controller.abort()
        this.#prefetchCache.delete(href)
      }
    }
  }

  /**
   * Submit form data to the route at `to`, like a `data-naos-action` form.
   * `GET` navigates with the data as search params; other methods run the
   * route `action`.
   */
  submit(
    to: string | URL,
    options: NaosSubmitOptions = {},
  ): Promise<NaosRouteMatch<Routes[number]> | null> {
    return this.#submit(to, options, false)
  }

  #submit(
    to: string | URL,
    options: NaosSubmitOptions,
    detached: boolean,
  ): Promise<NaosRouteMatch<Routes[number]> | null> {
    const url = this.#resolveUrl(to)
    const submission = normalizeSubmission(options)
    if (submission.method === "GET") {
      const targetUrl = appendFormDataToUrl(url, submission.formData)
      return this.#navigateToUrl(targetUrl, {
        detached,
        focus: options.focus ?? true,
        history: options.replace ? "replace" : "push",
        scroll: options.scroll ?? true,
        type: options.replace ? "replace" : "push",
        viewTransition: options.viewTransition ?? false,
      })
    }

    return this.#submitToUrl(url, submission, {
      detached,
      focus: options.focus ?? true,
      replace: options.replace ?? false,
      scroll: options.scroll ?? true,
      viewTransition: options.viewTransition ?? false,
    })
  }

  #takeSnapshot(
    url: URL,
    matched: { route: NaosRoute; chain: readonly NaosRoute[] } | null,
  ): NaosAppSnapshot | null {
    let value = this.#initialSnapshot
    this.#initialSnapshot = undefined
    let parsedFromJson = false
    if (typeof value === "string") {
      try {
        value = JSON.parse(value)
        parsedFromJson = true
      } catch {
        value = null
      }
    }
    if (value === undefined) return null
    if (!isAppSnapshotEnvelope(value) || (!parsedFromJson && !isJson(value))) {
      this.#onSnapshotMismatch?.("invalid")
      return null
    }
    const reason: NaosSnapshotMismatchReason | null =
      value.expiresAt <= Date.now()
        ? "stale"
        : !this.#isSnapshotUrl(value.url, url)
          ? "url"
          : !matched || matched.chain.length !== 1 || matched.route.path !== value.route
            ? "route"
            : !matched.route.tag ||
                this.outlet.children.length !== 1 ||
                this.outlet.firstElementChild?.localName !== matched.route.tag
              ? "shell"
              : value.resources.length > 0 && !this.#snapshotCache
                ? "cache"
                : null
    if (reason) {
      this.#onSnapshotMismatch?.(reason)
      return null
    }
    this.#snapshotCache?.hydrate(value.resources)
    return value
  }

  /**
   * The server never sees the hash, and a trailing slash or base path resolves
   * to the same route: compare what the loader saw, the route path and query.
   */
  #isSnapshotUrl(snapshotUrl: string, url: URL): boolean {
    let parsed: URL
    try {
      parsed = new URL(snapshotUrl)
    } catch {
      return false
    }
    const path = this.#toInternalPath(parsed)
    return (
      parsed.origin === url.origin &&
      path !== null &&
      path === this.#toInternalPath(url) &&
      parsed.search === url.search
    )
  }

  #onClick = (event: Event): void => {
    this.#discoverShadowRoots(shadowRootsOnPath(event, this.#linkRoot))
    if (event.defaultPrevented || !isPlainLeftClick(event)) return
    const anchor = findEventAnchor(event)
    if (!anchor || !isRoutableAnchor(anchor)) return

    const currentUrl = this.#currentUrl()
    // An href that doesn't parse stays with the browser.
    const url = parseUrl(anchor.href, currentUrl)
    if (!url || this.#destinationOf(url) !== "app") return

    // `href="#"` has an empty `hash` but is still a fragment navigation.
    if (
      url.pathname === currentUrl.pathname &&
      url.search === currentUrl.search &&
      (url.hash || url.href.endsWith("#"))
    ) {
      return
    }

    // Without a matching route and no `notFound` fallback, let the browser
    // handle the link natively so server endpoints such as `/report.pdf` or
    // `/logout` still work instead of becoming a dead click.
    if (!this.#findRoute(url) && !this.#notFound) {
      return
    }

    event.preventDefault()
    // A DOM event has no caller to reject to: failures already dispatched as
    // naos:navigationerror are consumed, anything else (e.g. the error route
    // failing to render) is reported instead of becoming an unhandled rejection.
    // A link to the current URL replaces its entry (see #navigateToUrl).
    this.#navigate(
      url,
      { viewTransition: anchor.hasAttribute("data-naos-view-transition") },
      true,
    ).catch(this.#reportDetachedFailure)
  }

  #onSubmit = (event: Event): void => {
    if (event.defaultPrevented || !this.#claimEvent(event)) return
    const form = event.target instanceof HTMLFormElement ? event.target : null
    if (!form?.hasAttribute("data-naos-action")) return

    const submitter =
      typeof SubmitEvent !== "undefined" &&
      event instanceof SubmitEvent &&
      event.submitter instanceof HTMLElement
        ? event.submitter
        : null
    const target =
      submitter?.getAttribute("formtarget") ??
      form.getAttribute("target") ??
      form.ownerDocument.querySelector("base[target]")?.getAttribute("target")
    if (target && target.toLowerCase() !== "_self") return

    const formMethod = (
      submitter?.getAttribute("formmethod") ??
      form.getAttribute("method") ??
      "get"
    ).toLowerCase()
    if (formMethod === "dialog") return
    const method = formMethod === "post" ? "POST" : "GET"

    const currentUrl = this.#currentUrl()
    const action = submitter?.getAttribute("formaction") ?? form.getAttribute("action")
    let url: URL
    try {
      url = action ? new URL(action, form.ownerDocument.baseURI) : currentUrl
    } catch {
      return
    }
    if (this.#destinationOf(url) !== "app") return

    // A form the router can't handle submits natively instead of being
    // swallowed. GET renders `notFound` like a link; POST needs a real route,
    // since `notFound` has no action to run.
    if (!this.#findRoute(url) && (method === "POST" || !this.#notFound)) return

    const formData = formDataFromForm(form, submitter)
    event.preventDefault()
    // See #onClick for how detached failures are reported.
    this.#submit(
      url,
      {
        form,
        formData,
        method,
        submitter,
        viewTransition: form.hasAttribute("data-naos-view-transition"),
      },
      true,
    ).catch(this.#reportDetachedFailure)
  }

  // Detached navigations resolve instead of rethrowing errors they already
  // dispatched as naos:navigationerror, so anything arriving here (e.g. the
  // error route failing to render) was never surfaced and must be reported.
  #reportDetachedFailure = (error: unknown): void => {
    if (typeof globalThis.reportError === "function") globalThis.reportError(error)
    else console.error(error)
  }

  #claimEvent(event: Event): boolean {
    if (this.#handledEvents.has(event)) return false
    this.#handledEvents.add(event)
    return true
  }

  // Some events never reach the link root from inside a shadow root: `submit`
  // is not composed, and pointerover/focusin between two elements of the same
  // shadow tree stop at its root (target and relatedTarget retarget to the
  // same host). Composed events on their way up, plus a scan at every commit,
  // reveal the open shadow roots; the router listens on each of them too.
  #onShadowRootEvent = (event: Event): void => {
    const root = event.currentTarget
    if (!this.#started || !isShadowRoot(root)) return
    // A host moved out of the link root is no longer the router's business.
    if (!this.#isInsideLinkRoot(root.host)) {
      this.#unwatchShadowRoot(root)
      return
    }
    if (event.type === "submit") this.#onSubmit(event)
    else if (event.type === "pointerover") this.#onPointerOver(event)
    else if (event.type === "focusin") this.#onFocusIn(event)
  }

  /**
   * Starts handling open shadow roots inside the link root: event listeners,
   * insertion watching and viewport links. Roots are discovered by composed
   * events, by insertions into watched trees, and by the scan at each commit
   * (which also catches hosts that attached a shadow root after an upgrade).
   */
  #discoverShadowRoots(roots: readonly ShadowRoot[]): void {
    if (!this.#started) return
    for (const root of roots) {
      if (!this.#shadowRoots.has(root)) {
        for (const type of SHADOW_ROOT_EVENTS) root.addEventListener(type, this.#onShadowRootEvent)
        this.#domObserver?.observe(root, { childList: true, subtree: true })
        this.#shadowRoots.add(root)
      }
      if (this.#scannedViewportShadowRoots.has(root)) continue
      this.#scannedViewportShadowRoots.add(root)
      // Only newly seen roots are scanned, so links that were already
      // prefetched (and unobserved) are not fetched again on every commit.
      if (this.#prefetchObserver) {
        for (const anchor of root.querySelectorAll(VIEWPORT_PREFETCH_SELECTOR)) {
          this.#prefetchObserver.observe(anchor)
        }
      }
    }
  }

  #onDomMutations = (mutations: MutationRecord[]): void => {
    // A list adds its rows to one parent, with one record per row.
    let target: Node | null = null
    let isInside = false
    let hasRemovals = false
    for (const mutation of mutations) {
      if (mutation.target !== target) {
        target = mutation.target
        isInside = this.#isInsideLinkRoot(target)
      }
      if (!isInside) continue
      if (mutation.removedNodes.length > 0) hasRemovals = true
      for (const added of mutation.addedNodes) {
        // It may have been removed again since then, or moved on.
        if (!(added instanceof Element) || !this.#isInsideLinkRoot(added)) continue
        try {
          this.#discoverWithin(added)
        } catch (error) {
          // The other changes may come from unrelated components.
          this.#reportDetachedFailure(error)
        }
      }
    }
    // Removed component trees must not stay registered (and reachable)
    // until the next commit.
    if (hasRemovals) this.#pruneShadowRoots()
  }

  /** Finds viewport links and shadow roots in an element that was added. */
  #discoverWithin(added: Element): void {
    const hasChildren = Boolean(added.firstElementChild)
    if (this.#prefetchObserver) {
      // The fields of a form hide its methods of the same name.
      const { matches, querySelectorAll } = Element.prototype
      if (matches.call(added, VIEWPORT_PREFETCH_SELECTOR)) this.#prefetchObserver.observe(added)
      if (hasChildren) {
        for (const anchor of querySelectorAll.call(added, VIEWPORT_PREFETCH_SELECTOR)) {
          this.#prefetchObserver.observe(anchor)
        }
      }
    }
    if (hasChildren || openShadowRootOf(added)) {
      this.#discoverShadowRoots(openShadowRootsWithin(added))
    }
  }

  #startDomObserver(): void {
    const root = this.#linkRoot
    if (!root || typeof root.querySelectorAll !== "function") return
    if (typeof MutationObserver !== "undefined" && root instanceof Node) {
      // One observer for the link root and every shadow root inside it, so
      // changes in many components arrive together, in one callback.
      this.#domObserver = new MutationObserver(this.#onDomMutations)
      this.#domObserver.observe(root, { childList: true, subtree: true })
    }
    this.#discoverShadowRoots(openShadowRootsWithin(root))
  }

  /**
   * Drops roots whose host is no longer inside the link root. A link root that
   * is itself detached for a moment keeps its roots: they still belong to it.
   */
  #pruneShadowRoots(): void {
    for (const root of this.#shadowRoots) {
      if (!this.#isInsideLinkRoot(root.host)) this.#unwatchShadowRoot(root)
    }
  }

  #unwatchShadowRoot(root: ShadowRoot): void {
    // An observer can't leave a single target. It doesn't keep the root alive,
    // and changes outside the link root don't count.
    if (!this.#shadowRoots.delete(root)) return
    for (const type of SHADOW_ROOT_EVENTS) root.removeEventListener(type, this.#onShadowRootEvent)
  }

  #isInsideLinkRoot(node: Node): boolean {
    const linkRoot = this.#linkRoot
    if (!linkRoot || typeof (linkRoot as Node).contains !== "function") return false
    let current: Node | null = node
    while (current) {
      if ((linkRoot as Node).contains(current)) return true
      // Not from the node, which may be a form with a field of that name.
      const root: Node = Node.prototype.getRootNode.call(current)
      current = isShadowRoot(root) ? root.host : null
    }
    return false
  }

  #onPointerOver = (event: Event): void => {
    if (!this.#claimEvent(event)) return
    this.#discoverShadowRoots(shadowRootsOnPath(event, this.#linkRoot))
    this.#prefetchSoon(findEventAnchor(event), "hover")
  }

  #onFocusIn = (event: Event): void => {
    if (!this.#claimEvent(event)) return
    this.#discoverShadowRoots(shadowRootsOnPath(event, this.#linkRoot))
    this.#prefetchSoon(findEventAnchor(event), "focus")
  }

  /**
   * Prefetches a link once the pointer or focus has rested on it for a moment,
   * so crossing a list of links doesn't load all of them.
   */
  #prefetchSoon(anchor: HTMLAnchorElement | null, trigger: PrefetchIntent): void {
    // Still on the same link, over another element in it.
    if (anchor && this.#prefetchIntents[trigger]?.anchor === anchor) return
    this.#forgetPrefetchIntent(trigger)
    if (anchor?.getAttribute("data-naos-prefetch") !== trigger) return
    const timer = setTimeout(() => {
      // Nothing tells that the pointer or the focus left a link that was removed.
      if (this.#isInsideLinkRoot(anchor)) this.#prefetchFromTrigger(anchor, trigger)
    }, INTENT_PREFETCH_DELAY)
    this.#prefetchIntents[trigger] = { anchor, timer }
    const leave = (): void => {
      if (this.#prefetchIntents[trigger]?.anchor === anchor) this.#forgetPrefetchIntent(trigger)
    }
    anchor.addEventListener(trigger === "hover" ? "pointerleave" : "focusout", leave, {
      once: true,
    })
  }

  #forgetPrefetchIntent(trigger: PrefetchIntent): void {
    clearTimeout(this.#prefetchIntents[trigger]?.timer)
    this.#prefetchIntents[trigger] = undefined
  }

  /** Stops prefetches that didn't start yet. The links have to be left before they prefetch again. */
  #stopPrefetchIntents(): void {
    clearTimeout(this.#prefetchIntents.hover?.timer)
    clearTimeout(this.#prefetchIntents.focus?.timer)
  }

  #prefetchFromTrigger(
    anchor: HTMLAnchorElement | null,
    trigger: "focus" | "hover" | "viewport",
  ): void {
    if (!anchor || anchor.getAttribute("data-naos-prefetch") !== trigger) return
    if (!isRoutableAnchor(anchor)) return
    const url = parseUrl(anchor.href, this.#currentUrl())
    if (!url || this.#destinationOf(url) !== "app") return
    // Prefetch is a passive warm-up: failures surface on real navigation.
    void this.prefetch(url).catch(() => {})
  }

  #startViewportPrefetch(): void {
    const root = this.#linkRoot
    if (
      !root ||
      typeof root.querySelectorAll !== "function" ||
      typeof IntersectionObserver === "undefined"
    ) {
      return
    }

    const observer = new IntersectionObserver((entries) => {
      for (const { isIntersecting, target } of entries) {
        clearTimeout(this.#viewportTimers.get(target))
        this.#viewportTimers.delete(target)
        if (!isIntersecting) continue
        // Links that only pass by while scrolling don't load.
        const timer = setTimeout(() => {
          this.#viewportTimers.delete(target)
          if (this.#isOpenPage((target as HTMLAnchorElement).href)) return
          observer.unobserve(target)
          // A shadow host may have moved out of the link root since then.
          if (!this.#isInsideLinkRoot(target)) return
          this.#prefetchFromTrigger(findAnchor(target), "viewport")
        }, VIEWPORT_PREFETCH_DELAY)
        this.#viewportTimers.set(target, timer)
      }
    })
    this.#prefetchObserver = observer
    // Light DOM links; shadow roots are scanned as they are discovered, and
    // later insertions arrive through the DOM observer.
    for (const anchor of root.querySelectorAll(VIEWPORT_PREFETCH_SELECTOR)) {
      observer.observe(anchor)
    }
  }

  /** Whether a link goes to the page that is mounted, or to the one that is loading. */
  #isOpenPage(href: string): boolean {
    const url = parseUrl(href, this.#currentUrl())
    return [this.#currentMatch?.url, this.#activeNavigation?.url].some(
      (open) =>
        url !== null &&
        open !== undefined &&
        removeTrailingSlash(url.pathname) === removeTrailingSlash(open.pathname) &&
        url.search === open.search,
    )
  }

  #stopViewportPrefetch(): void {
    this.#prefetchObserver?.disconnect()
    this.#prefetchObserver = null
    for (const timer of this.#viewportTimers.values()) clearTimeout(timer)
    this.#viewportTimers.clear()
  }

  #onPopState = (): void => {
    this.#historyWrites += 1
    const url = this.#currentUrl()
    const current = this.#currentMatch
    // A native fragment navigation (or a traversal between entries that only
    // differ by hash) stays on the same route: keep the mounted view and its
    // data, and let the browser scroll to the fragment.
    if (
      current &&
      url.href !== current.url.href &&
      url.origin === current.url.origin &&
      url.pathname === current.url.pathname &&
      url.search === current.url.search
    ) {
      // Like any newer navigation, the fragment navigation supersedes a
      // navigation that is still loading. One that already mounted (its view
      // transition is still finishing) is the live route: keep its signal.
      let superseded: NaosNavigation | null = null
      if (
        this.#activeController &&
        this.#activeNavigation &&
        current.navigation !== this.#activeNavigation
      ) {
        superseded = this.#activeNavigation
        this.#activeController.abort()
        this.#activeController = null
        this.#activeNavigation = null
      }
      // The router is in sync with the address bar again before any listener
      // hears about the abort (and maybe navigates).
      this.#currentMatch = { ...current, url }
      this.#traversalPending = false
      // Mounted levels see the new URL too, without remounting or reloading.
      for (const level of this.#mountedLevels) {
        const mounted = level.element.naosRoute
        if (mounted) level.element.naosRoute = { ...mounted, url }
      }
      if (this.#scrollRestoration !== false) {
        this.#currentScrollKey = this.#resolveScrollKey(url, null)
      }
      if (superseded) {
        this.#dispatchRouterEvent("naos:navigationabort", {
          navigation: superseded,
          reason: "superseded",
        })
      }
      return
    }
    this.#navigateToUrl(url, {
      detached: true,
      focus: true,
      history: "none",
      scroll: true,
      type: "traverse",
      viewTransition: false,
    }).catch(this.#reportDetachedFailure)
  }

  async #navigateToUrl(
    url: URL,
    options: {
      // Started by the router itself (links, forms, popstate, start): nobody
      // awaits the promise, so errors already dispatched as
      // naos:navigationerror resolve to null instead of being rethrown.
      readonly detached?: boolean
      readonly history: "none" | "push" | "replace"
      readonly focus: boolean
      readonly redirectCount?: number
      readonly scroll: boolean
      readonly type: NaosNavigationType
      readonly viewTransition: boolean
    },
  ): Promise<NaosRouteMatch<Routes[number]> | null> {
    // Loads and traversals are already at their URL. A push or replace to a
    // URL outside the app (another origin, or outside basePath) is a document
    // navigation: no guard, loader or view of this app may run for it.
    if (options.history !== "none") {
      const destination = this.#destinationOf(url)
      if (destination !== "app") {
        this.#assertNavigable(url)
        return this.#leaveApp(url, options.history === "replace")
      }
    }
    this.#saveCurrentScrollPosition()
    // Set before any event, so a navigation a listener starts sees it too.
    if (options.type === "traverse") this.#traversalPending = true
    if (this.#activeController && this.#activeNavigation) {
      const previousNavigation = this.#activeNavigation
      this.#activeController.abort()
      this.#dispatchRouterEvent("naos:navigationabort", {
        navigation: previousNavigation,
        reason: "superseded",
      })
    }

    const controller = new AbortController()
    const navigation: NaosNavigation = {
      id: ++this.#navigationId,
      url,
      from: this.#currentMatch?.url ?? null,
      type: options.type,
      signal: controller.signal,
    }

    this.#activeController = controller
    this.#activeNavigation = navigation
    this.#dispatchRouterEvent("naos:navigationstart", { navigation })
    // A navigationstart listener may have replaced this navigation already;
    // the replacement owns prefetches, guards and history from here.
    if (!this.#isCurrent(navigation)) return null
    this.#stopPrefetchIntents()
    this.#abortPrefetches(url)

    // Moves history to the new URL once: a mount that fails after this ran
    // must not push the URL a second time for the error route.
    let historyAdvanced = false
    let previousEntry: { readonly state: unknown; readonly url: URL } | null = null
    let writtenAt = 0
    const advanceHistory = (): void => {
      if (historyAdvanced) return
      const previous = { state: this.#platform.history.state, url: this.#currentUrl() }
      // Like browsers, a push to the URL that is already current replaces its
      // entry instead of adding a duplicate Back step.
      if (options.history === "push" && previous.url.href !== url.href) {
        this.#platform.history.pushState(this.#historyStateFor(url, navigation, "push"), "", url)
      } else if (options.history !== "none") {
        this.#platform.history.replaceState(
          this.#historyStateFor(url, navigation, "replace"),
          "",
          url,
        )
      }
      // Recorded once written: a failed pushState left nothing to take back.
      if (options.history !== "none") {
        previousEntry = previous
        writtenAt = ++this.#historyWrites
      }
      historyAdvanced = true
    }
    // Takes back this navigation's own history write, unless something has
    // written history since.
    const revertOwnHistory = (): void => {
      if (!previousEntry || this.#historyWrites !== writtenAt) return
      this.#revertHistory(previousEntry)
      previousEntry = null
    }

    try {
      const matched = this.#findRoute(url)
      const route = matched?.route ?? this.#notFound
      if (!route) return this.#endWithoutCommit(navigation, controller, "not-found")

      const routeForMatch = normalizeFallbackRoute(route, matched?.route)
      const matchWithoutData = {
        route: routeForMatch as Routes[number],
        url,
        params: matched?.params ?? {},
        search: url.searchParams,
        navigation,
      } satisfies NaosRouteMatch<Routes[number]>

      const levels: ReadonlyArray<NaosRoute | NaosFallbackRoute> = matched?.chain ?? [route]
      const guard = hasGuards(levels)
        ? await this.#runGuards(levels, matchWithoutData, route, () => this.#isCurrent(navigation))
        : "allow"
      // Checked again: a newer navigation may start while the guards return.
      if (guard === "superseded" || !this.#isCurrent(navigation)) return null
      if (guard === "deny") {
        return this.#endWithoutCommit(navigation, controller, "blocked")
      }
      if (guard !== "allow") {
        const redirectCount = options.redirectCount ?? 0
        if (redirectCount >= MAX_REDIRECTS) {
          throw new Error(`Router redirect limit exceeded while navigating to "${url.pathname}".`)
        }
        // Resolved first: an unparsable or unsafe target fails this
        // navigation as an error while it is still the current one.
        const target = this.#assertNavigable(this.#resolveUrl(guard.redirect))
        if (!this.#endForRedirect(navigation, controller)) return null
        // A push hasn't pushed its URL yet: the redirect target becomes the
        // new entry, so Back still returns to the page the user came from.
        // Loads, replaces and traversals replace the entry they are on.
        const history = options.history === "push" ? "push" : "replace"
        return this.#navigateToUrl(target, {
          detached: options.detached,
          focus: options.focus,
          history,
          redirectCount: redirectCount + 1,
          scroll: options.scroll,
          type: history,
          viewTransition: options.viewTransition,
        })
      }

      const snapshot = options.type === "load" ? this.#takeSnapshot(url, matched) : null
      let levelData: LevelData
      if (snapshot) {
        const loadedFor = this.#loadedFor(url)
        await this.#loadRoutes(levels, navigation)
        if (!this.#isCurrent(navigation)) return null
        levelData = { values: [snapshot.data], kept: [], ...loadedFor }
      } else {
        const kept = this.#keptData(levels, url, matchWithoutData.params)
        const prefetched = matched ? this.#consumePrefetchedData(url) : null
        const abortPrefetch =
          prefetched && !prefetched.settled ? () => prefetched.controller.abort() : null
        if (abortPrefetch) {
          // A consumed prefetch keeps running on its own controller; forward the
          // consuming navigation's abort so superseding navigations cancel it.
          navigation.signal.addEventListener("abort", abortPrefetch, { once: true })
        }
        // Layouts that mounted since the prefetch started keep their data now.
        for (const [index, data] of kept.entries()) {
          if (data) prefetched?.levels[index]?.controller.abort()
        }
        const hasLoad = levels.some((level) => level.load)
        const hasLoader = levels.some(
          (level, index) => level.loader && !kept[index] && !prefetched?.levels[index],
        )
        const linked = hasLoad && hasLoader ? createLinkedAbortController(navigation.signal) : null
        try {
          if (!hasLoad) {
            levelData = await this.#loadLevels(levels, matchWithoutData, kept, prefetched?.levels)
          } else {
            const loaderMatch = linked
              ? ({
                  ...matchWithoutData,
                  navigation: { ...navigation, signal: linked.controller.signal },
                } satisfies NaosRouteMatch<Routes[number]>)
              : matchWithoutData
            // Start route module loads synchronously before loaders so call-start
            // order is preserved while async network I/O overlaps.
            const loadPromise = this.#loadRoutes(levels, navigation).catch((error: unknown) => {
              linked?.controller.abort(error)
              throw error
            })
            const dataPromise = this.#loadLevels(levels, loaderMatch, kept, prefetched?.levels)
            ;[, levelData] = await Promise.all([loadPromise, dataPromise])
          }
        } catch (error) {
          // Nobody waits for the rest of the prefetch any more.
          if (abortPrefetch) prefetched?.controller.abort(error)
          throw error
        } finally {
          linked?.dispose()
          if (abortPrefetch) navigation.signal.removeEventListener("abort", abortPrefetch)
        }
        if (!this.#isCurrent(navigation)) return null
      }

      let { viewTransition } = options
      for (;;) {
        const match = {
          ...matchWithoutData,
          data: levelData.values.at(-1),
          ...(snapshot ? { actionData: snapshot.actionData } : {}),
        } satisfies NaosRouteMatch<Routes[number]>
        this.#hydrating = Boolean(snapshot)

        const committed = await this.#commit(
          match,
          route,
          {
            focus: options.focus,
            scroll: options.scroll,
            viewTransition,
            updateHistory: advanceHistory,
            revertHistory: revertOwnHistory,
          },
          matched?.chain,
          levelData,
        )
        this.#hydrating = false
        // Superseded before its view transition mounted it: nothing committed.
        if (committed !== "outdated") return committed ? match : null
        if (!this.#isCurrent(navigation)) return null
        // A layout was removed that would have kept its data. It mounts again,
        // so everything loads again, too. The transition has already run.
        viewTransition = false
        levelData = await this.#loadLevels(levels, matchWithoutData)
        if (!this.#isCurrent(navigation)) return null
      }
    } catch (error) {
      this.#hydrating = false
      // Superseded (maybe by a callback of its own mount): the history this
      // navigation wrote doesn't belong to any view.
      if (!this.#isCurrent(navigation)) {
        revertOwnHistory()
        return null
      }
      this.#dispatchRouterEvent("naos:navigationerror", { error, navigation })
      // A navigationerror listener may start a new navigation synchronously;
      // the errored one must not advance history or commit past it.
      if (!this.#isCurrent(navigation)) {
        revertOwnHistory()
        return null
      }
      if (this.#error) {
        // The URL advances exactly like a successful navigation so the address
        // bar, reload, and back/forward reflect the URL whose load failed. It
        // advances with the error view's mount, so an error route whose own
        // callbacks start a newer navigation leaves no entry behind.
        // Awaited here, so the finally below runs once it settled.
        return await this.#commitErrorRoute(this.#error, url, navigation, {
          focus: options.focus,
          scroll: options.scroll,
          updateHistory: advanceHistory,
          revertHistory: revertOwnHistory,
        })
      }
      // The old view stays, so the address bar goes back to its URL: a failed
      // mount may have advanced history, and back/forward already showed it.
      if (this.#traversalPending) this.#restoreTraversedUrl()
      else revertOwnHistory()
      if (options.detached) return null
      throw error
    } finally {
      if (this.#activeNavigation?.id === navigation.id) {
        this.#activeController = null
        this.#activeNavigation = null
      }
    }
  }

  async #submitToUrl(
    url: URL,
    submission: NaosActionSubmission,
    options: {
      readonly detached?: boolean
      readonly focus: boolean
      readonly replace: boolean
      readonly scroll: boolean
      readonly viewTransition: boolean
    },
  ): Promise<NaosRouteMatch<Routes[number]> | null> {
    // Route actions only handle this app's own origin; a script can't post a
    // form to another one on the user's behalf.
    if (!this.#isSameOrigin(url)) {
      throw new Error(`Router actions only accept same-origin URLs, got "${url.href}".`)
    }
    this.#saveCurrentScrollPosition()
    if (this.#activeController && this.#activeNavigation) {
      const previousNavigation = this.#activeNavigation
      this.#activeController.abort()
      this.#dispatchRouterEvent("naos:navigationabort", {
        navigation: previousNavigation,
        reason: "superseded",
      })
    }

    const controller = new AbortController()
    const navigation: NaosNavigation = {
      id: ++this.#navigationId,
      url,
      from: this.#currentMatch?.url ?? null,
      type: "action",
      signal: controller.signal,
    }

    this.#activeController = controller
    this.#activeNavigation = navigation
    this.#dispatchRouterEvent("naos:navigationstart", { navigation })
    if (!this.#isCurrent(navigation)) return null
    this.#stopPrefetchIntents()
    // Dispatched once the guards let the submission in, so every actionstart
    // ends with an actioncommit or actionerror.
    let actionStarted = false

    // See #navigateToUrl: history advances at most once per submission.
    let historyAdvanced = false
    let previousEntry: { readonly state: unknown; readonly url: URL } | null = null
    let writtenAt = 0
    const advanceHistory = (): void => {
      if (historyAdvanced) return
      const previous = { state: this.#platform.history.state, url: this.#currentUrl() }
      if (options.replace) {
        this.#platform.history.replaceState(
          this.#historyStateFor(url, navigation, "replace"),
          "",
          url,
        )
        previousEntry = previous
        writtenAt = ++this.#historyWrites
      } else if (this.#currentUrl().href !== url.href) {
        this.#platform.history.pushState(this.#historyStateFor(url, navigation, "push"), "", url)
        previousEntry = previous
        writtenAt = ++this.#historyWrites
      }
      historyAdvanced = true
    }
    const revertOwnHistory = (): void => {
      if (!previousEntry || this.#historyWrites !== writtenAt) return
      this.#revertHistory(previousEntry)
      previousEntry = null
    }

    try {
      const matched = this.#findRoute(url)
      const route = matched?.route
      if (!route) return this.#endWithoutCommit(navigation, controller, "not-found")

      const matchWithoutData = {
        route: route as Routes[number],
        url,
        params: matched.params,
        search: url.searchParams,
        navigation,
      } satisfies NaosRouteMatch<Routes[number]>

      // A submission enters the route like a navigation does: its action and
      // loaders must not run for a user its guards keep out.
      const guard = hasGuards(matched.chain)
        ? await this.#runGuards(matched.chain, matchWithoutData, route, () =>
            this.#isCurrent(navigation),
          )
        : "allow"
      if (guard === "superseded" || !this.#isCurrent(navigation)) return null
      if (guard === "deny") return this.#endWithoutCommit(navigation, controller, "blocked")
      if (guard !== "allow") {
        const target = this.#assertNavigable(this.#resolveUrl(guard.redirect))
        if (!this.#endForRedirect(navigation, controller)) return null
        const history = options.replace ? "replace" : "push"
        return this.#navigateToUrl(target, {
          detached: options.detached,
          focus: options.focus,
          history,
          redirectCount: 1,
          scroll: options.scroll,
          type: history,
          viewTransition: options.viewTransition,
        })
      }

      actionStarted = true
      this.#dispatchRouterEvent("naos:actionstart", { navigation, submission })
      if (!this.#isCurrent(navigation)) return null

      if (!route.action) {
        throw new Error(`Route "${route.path}" does not define an action.`)
      }

      // Aborting can't undo a mutation, so an action only starts once every
      // route module loaded and the submission is still the current one.
      if (matched.chain.some((level) => level.load)) {
        await this.#loadRoutes(matched.chain, navigation)
        if (!this.#isCurrent(navigation)) return null
      }

      // An action may change what any loader returns (shared layouts
      // included), so data loaded before or during it is no longer
      // trustworthy: not for a navigation that supersedes the running action,
      // and not after an action that failed partway.
      this.#dropLoadedData()
      let actionData: unknown
      try {
        actionData = await route.action({
          ...this.#loaderArgs(route, matchWithoutData),
          request: createActionRequest(url, navigation, submission),
          ...submission,
        })
      } finally {
        this.#dropLoadedData()
      }
      if (!this.#isCurrent(navigation)) return null

      if (isRedirect(actionData)) {
        // Resolved before actioncommit: an unparsable or unsafe target is an
        // actionerror.
        const target = this.#assertNavigable(this.#resolveUrl(actionData.to))
        this.#dispatchRouterEvent("naos:actioncommit", {
          data: actionData,
          match: matchWithoutData,
          navigation,
          submission,
        })
        // An actioncommit listener may have navigated already.
        if (!this.#isCurrent(navigation)) return null
        if (!this.#endForRedirect(navigation, controller)) return null
        const replace = actionData.replace ?? options.replace
        return this.#navigateToUrl(target, {
          detached: options.detached,
          focus: options.focus,
          history: replace ? "replace" : "push",
          redirectCount: 1,
          scroll: options.scroll,
          type: replace ? "replace" : "push",
          viewTransition: options.viewTransition,
        })
      }

      const levelData = await this.#loadLevels(matched.chain, matchWithoutData)
      if (!this.#isCurrent(navigation)) return null

      const match = {
        ...matchWithoutData,
        actionData,
        data: levelData.values.at(-1),
      } satisfies NaosRouteMatch<Routes[number]>

      const committed = await this.#commit(
        match,
        route,
        {
          focus: options.focus,
          scroll: options.scroll,
          viewTransition: options.viewTransition,
          updateHistory: advanceHistory,
          revertHistory: revertOwnHistory,
          onCommit: () => {
            this.#dispatchRouterEvent("naos:actioncommit", {
              data: actionData,
              match,
              navigation,
              submission,
            })
          },
        },
        matched.chain,
        levelData,
      )
      return committed ? match : null
    } catch (error) {
      if (!this.#isCurrent(navigation)) {
        revertOwnHistory()
        return null
      }
      if (actionStarted) {
        this.#dispatchRouterEvent("naos:actionerror", { error, navigation, submission })
        // An actionerror listener may have navigated away: no second
        // terminal event for this navigation.
        if (!this.#isCurrent(navigation)) {
          revertOwnHistory()
          return null
        }
      }
      this.#dispatchRouterEvent("naos:navigationerror", { error, navigation })
      // Error listeners may start a new navigation synchronously; the errored
      // action must not advance history or commit past it.
      if (!this.#isCurrent(navigation)) {
        revertOwnHistory()
        return null
      }
      if (this.#error) {
        // Failed actions advance the URL with the same push/replace rules as
        // successful ones so the error view is reload- and deep-link-stable.
        // Awaited here, so the finally below runs once it settled.
        return await this.#commitErrorRoute(this.#error, url, navigation, {
          focus: options.focus,
          scroll: options.scroll,
          updateHistory: advanceHistory,
          revertHistory: revertOwnHistory,
        })
      }
      // The old view stays: a failed mount must not leave its URL behind.
      if (this.#traversalPending) this.#restoreTraversedUrl()
      else revertOwnHistory()
      if (options.detached) return null
      throw error
    } finally {
      this.#clearActiveNavigation(navigation)
    }
  }

  /**
   * Shows the error route for a navigation that failed. Its module loads
   * first, like any route's, so a lazy error view is defined when it mounts.
   */
  async #commitErrorRoute(
    errorRoute: NaosFallbackRoute,
    url: URL,
    navigation: NaosNavigation,
    options: {
      readonly focus: boolean
      readonly scroll: boolean
      readonly updateHistory: () => void
      readonly revertHistory: () => void
    },
  ): Promise<NaosRouteMatch<Routes[number]> | null> {
    const match = {
      route: normalizeFallbackRoute(errorRoute) as Routes[number],
      url,
      params: {} as NaosRouteParams<Routes[number]["path"]>,
      search: url.searchParams,
      navigation,
    } satisfies NaosRouteMatch<Routes[number]>
    try {
      await this.#loadRoute(errorRoute, navigation)
      // A newer navigation may have started while the module loaded.
      if (!this.#isCurrent(navigation)) {
        options.revertHistory()
        return null
      }
      const committed = await this.#commit(match, errorRoute, {
        focus: options.focus,
        scroll: options.scroll,
        viewTransition: false,
        updateHistory: options.updateHistory,
        revertHistory: options.revertHistory,
      })
      return committed ? match : null
    } catch (errorRouteFailure) {
      // Superseded while loading: the newer navigation owns the address bar.
      if (!this.#isCurrent(navigation)) {
        options.revertHistory()
        return null
      }
      // Not even the error view loaded or mounted: the old view stays, and
      // so does its URL.
      if (this.#traversalPending) this.#restoreTraversedUrl()
      else options.revertHistory()
      throw errorRouteFailure
    }
  }

  async #commit(
    match: NaosRouteMatch<Routes[number]>,
    route: NaosRoute | NaosFallbackRoute,
    options: {
      readonly focus: boolean
      readonly scroll: boolean
      readonly viewTransition: boolean
      /**
       * Moves history to the new URL. It runs with the mount, so a navigation
       * skipped by its view transition leaves no history entry behind.
       */
      readonly updateHistory?: () => void
      /** Takes back what updateHistory wrote, when the mount gets superseded. */
      readonly revertHistory?: () => void
      /** Runs right after naos:routechange, once the view is mounted. */
      readonly onCommit?: () => void
    },
    chain?: readonly NaosRoute[],
    levelData?: LevelData,
  ): Promise<boolean | "outdated"> {
    let committed = false
    let isOutdated = false
    let failed = false
    let failure: unknown
    // Set once #commit returned without committing: a view transition
    // callback that only runs after that must not mount anything.
    let abandoned = false
    // Set once the mount starts; the commit settles scroll through it.
    let scrollOwner: ScrollSettleOwner | null = null
    const commit = () => {
      // View transitions run this callback later; a navigation superseded in
      // the meantime must not mount over its successor. Whatever history its
      // navigation wrote (an error route's failed first mount) goes back.
      if (abandoned || match.navigation.signal.aborted) {
        options.revertHistory?.()
        return
      }
      let head: ResolvedHead
      try {
        // Every route callback runs before history or the DOM change, so a
        // throwing one leaves the previous view, URL and title in place.
        head = this.#resolveHead(match, route, chain)
        const levels = this.#prepareLevels(match, route, chain, levelData)
        if (!levels) {
          isOutdated = true
          return
        }
        // New elements are still detached: their property setters run now,
        // so one that throws fails the mount before anything visible changed.
        for (const level of levels) {
          if (!level.inPlace) configureRouteElement(level)
        }
        // Any of those callbacks may have started a newer navigation.
        if (match.navigation.signal.aborted) {
          options.revertHistory?.()
          return
        }
        options.updateHistory?.()
        this.#initialTitle ??= this.#platform.document.title
        // Reused layouts' setters and connected callbacks run while mounting;
        // one that starts a newer navigation rolls the mount back. The old
        // view is already gone by then, so a navigation or stop() started
        // there saves nothing over the previous entry's position.
        const previousOwner = this.#scrollSettling
        scrollOwner = { generation: this.#startGeneration }
        this.#scrollSettling = scrollOwner
        let mounted = false
        try {
          mounted = this.#mount(levels, levelData, () => !match.navigation.signal.aborted)
        } finally {
          if (!mounted) this.#scrollSettling = previousOwner
        }
        if (!mounted) {
          options.revertHistory?.()
          return
        }
      } catch (error) {
        // A view transition swallows errors from its callback; keep this one
        // and rethrow it below so the navigation fails as it would without.
        failed = true
        failure = error
        return
      }
      // Only a mount that went through counts as a commit. From here on the
      // navigation is done: a navigation started by a commit listener (or
      // during the rest of a view transition) replaces it without aborting it.
      committed = true
      this.#traversalPending = false
      // A commit owns the address bar now (even without writing history):
      // an older navigation must not take its own write back over it.
      this.#historyWrites += 1
      this.#clearActiveNavigation(match.navigation)
      this.#currentMatch = match
      try {
        this.#applyHead(head)
        this.#updateActiveLinks(match.url)
      } catch (error) {
        // The view is mounted and the navigation is done; this can't fail it.
        this.#reportDetachedFailure(error)
      }
      this.#dispatchRouterEvent("naos:navigationcommit", {
        match,
        navigation: match.navigation,
      })
      this.#dispatchRouterEvent("naos:routechange", {
        match,
        navigation: match.navigation,
      })
      options.onCommit?.()
    }

    const documentWithTransitions = this.#platform.document as ViewTransitionDocument
    if (
      options.viewTransition &&
      typeof documentWithTransitions.startViewTransition === "function" &&
      !prefersReducedMotion(this.#platform.document)
    ) {
      const state: NaosViewTransitionState = { navigation: match.navigation, url: match.url }
      this.#activeViewTransition = state
      this.#dispatchRouterEvent("naos:viewtransitionstart", state)
      // Settles as soon as the update callback ran, so a failed mount's
      // history write isn't held open while the animation runs.
      let callbackRan: () => void = () => {}
      const ran = new Promise<void>((resolve) => (callbackRan = resolve))
      try {
        // A viewtransitionstart listener may have navigated or stopped the
        // router: no transition for a navigation that already ended.
        if (match.navigation.signal.aborted) {
          options.revertHistory?.()
          return false
        }
        const transition = documentWithTransitions.startViewTransition(() => {
          try {
            commit()
          } finally {
            callbackRan()
          }
        })
        // The DOM update settles the navigation: its errors take the normal
        // error path, and scroll and focus land in the transition's new state
        // instead of jumping once the animation is over. A transition without
        // either promise (a minimal shim) is waited on through the callback.
        const settled = (transition.updateCallbackDone ?? transition.finished)?.catch(() => {})
        await (settled ? Promise.race([ran, settled]) : ran)
        if (failed) {
          transition.skipTransition?.()
          throw failure
        }
        if (!committed) {
          // Superseded or stopped before its view mounted: nobody wants this
          // animation, and the navigation ends now rather than after it.
          abandoned = true
          transition.skipTransition?.()
          transition.finished?.catch(() => {})
          return isOutdated && "outdated"
        }
        this.#restoreAfterCommit(match, route, options, committed ? scrollOwner : null)
        await transition.finished?.catch(() => {})
      } finally {
        // A later transition may have started meanwhile; it owns the state.
        if (this.#activeViewTransition === state) this.#activeViewTransition = null
        this.#dispatchRouterEvent("naos:viewtransitionend", state)
      }
      return committed
    }

    commit()
    if (failed) throw failure
    if (isOutdated) return "outdated"
    this.#restoreAfterCommit(match, route, options, committed ? scrollOwner : null)
    return committed
  }

  /**
   * Runs once per commit, when its view had its scroll restored (or skipped).
   * Until then, commit listeners that navigate or stop the router save
   * nothing over the previous entry's position, or over the position the
   * initial load is about to restore. It only clears what this commit owns:
   * a newer commit may be settling, and a stop() and start() from one of
   * this commit's callbacks pauses saves until the new start's load.
   */
  #settleScroll(owner: ScrollSettleOwner): void {
    if (this.#scrollSettling === owner) this.#scrollSettling = null
    if (owner.generation === this.#startGeneration) this.#scrollSavesPaused = false
  }

  #restoreAfterCommit(
    match: NaosRouteMatch<Routes[number]>,
    route: NaosRoute | NaosFallbackRoute,
    options: { readonly focus: boolean; readonly scroll: boolean },
    scrollOwner: ScrollSettleOwner | null,
  ): void {
    // Not committed.
    if (!scrollOwner) return
    // A newer navigation (or a fragment navigation, which replaces the current
    // match) may have superseded this one while its view transition ran; it
    // owns scroll and focus now.
    if (match.navigation.signal.aborted || this.#currentMatch !== match) {
      this.#settleScroll(scrollOwner)
      return
    }
    try {
      try {
        this.#currentScrollKey = this.#resolveScrollKey(match.url, match.navigation)
        if (options.scroll) this.#restoreScroll(match)
        else if (match.navigation.type === "load") this.#restoreInitialScroll()
      } finally {
        // Before focus: the scroll key and position belong to this view now,
        // so a focus target or listener that navigates or stops saves them.
        this.#settleScroll(scrollOwner)
      }
      if (options.focus) this.#restoreFocus(match, route)
    } catch (error) {
      // The navigation already committed, so it doesn't turn into a failure;
      // a throwing focusTarget or scroll key callback is reported instead.
      this.#reportDetachedFailure(error)
    }
  }

  /**
   * How many of the outermost `levels` stay mounted for `params`: layouts whose
   * route and own params are unchanged. The leaf always remounts fresh,
   * matching flat behavior.
   */
  #countMounted(
    levels: ReadonlyArray<NaosRoute | NaosFallbackRoute>,
    params: Readonly<Record<string, string>>,
  ): number {
    let count = 0
    while (count < levels.length - 1) {
      const level = levels[count]!
      const mounted = this.#mountedLevels[count]
      if (
        mounted?.route !== level ||
        mounted.paramsKey !== routeParamsKey(level, params) ||
        mounted.element.parentNode === null
      ) {
        break
      }
      count += 1
    }
    return count
  }

  /**
   * The loader data, by level, that mounted layouts keep when the router goes to
   * `url`. Going to the page that is open loads everything again, and so do
   * other search params, which any loader may read.
   */
  #keptData(
    levels: ReadonlyArray<NaosRoute | NaosFallbackRoute>,
    url: URL,
    params: Readonly<Record<string, string>>,
  ): KeptData {
    const mounted = this.#mountedData
    if (
      mounted?.generation !== this.#dataGeneration ||
      mounted.pathname === removeTrailingSlash(url.pathname) ||
      mounted.search !== url.search
    ) {
      return []
    }
    return levels
      .slice(0, this.#countMounted(levels, params))
      .map((level, index) =>
        level.loader && !(level as NaosRoute).revalidate
          ? { data: mounted.values[index] }
          : undefined,
      )
  }

  /**
   * Decides, per level, which element shows it and runs the route callbacks
   * that create or configure it (`createElement`, `props`, `attrs`). Nothing is
   * mounted or changed yet, so a throwing callback leaves the current view,
   * reused layouts included, as it was.
   *
   * Returns `null` if a layout has to mount again whose data was only kept for
   * the element that is gone.
   */
  #prepareLevels(
    match: NaosRouteMatch<Routes[number]>,
    route: NaosRoute | NaosFallbackRoute,
    chain?: readonly NaosRoute[],
    levelData?: LevelData,
  ): PreparedLevel[] | null {
    const routes: ReadonlyArray<NaosRoute | NaosFallbackRoute> = chain ?? [route]
    const prepared: PreparedLevel[] = []
    let isReused = true

    for (let index = 0; index < routes.length; index += 1) {
      // Counted for every level, because the callbacks can remove layouts, or
      // put one back. Nothing inside a new layout is reused.
      isReused &&= index < this.#countMounted(routes, match.params)
      const mounted = isReused ? this.#mountedLevels[index] : undefined
      if (!mounted && levelData?.kept[index]) return null
      const level = routes[index]!
      const isLeaf = index === routes.length - 1
      // Layout levels get a match describing their own route and loader data;
      // the leaf keeps the full navigation match (including actionData).
      const ownMatch = isLeaf
        ? match
        : ({
            ...levelMatch(match, level, route),
            data: levelData?.values[index],
          } as NaosRouteMatch<Routes[number]>)

      // Hydration adopts the server-rendered element of a flat route.
      const serverElement =
        index === 0 &&
        this.#hydrating &&
        "tag" in level &&
        level.tag &&
        this.outlet.children.length === 1 &&
        this.outlet.firstElementChild?.localName === level.tag
          ? (this.outlet.firstElementChild as RouteElement)
          : null

      const element =
        serverElement ??
        mounted?.element ??
        createRouteElement(this.#platform.document, level, ownMatch)
      prepared.push({
        attrs: level.attrs?.(ownMatch) ?? {},
        element,
        inPlace: mounted !== undefined || serverElement !== null,
        match: ownMatch,
        paramsKey: routeParamsKey(level, match.params),
        props: level.props?.(ownMatch) ?? {},
        route: level,
      })
    }
    return prepared
  }

  #mount(
    levels: readonly PreparedLevel[],
    levelData: LevelData | undefined,
    isWanted: () => boolean,
  ): boolean {
    const nextLevels: MountedLevel[] = []
    let container: Element = this.outlet
    // The first container whose content this mount replaced, and that
    // content: a child outlet failing below it puts the previous view back.
    let replaced: { readonly container: Element; readonly children: Node[] } | null = null

    try {
      for (const [index, level] of levels.entries()) {
        const { element } = level
        if (level.inPlace) configureRouteElement(level)
        if (!level.inPlace) {
          replaced ??= { container, children: [...container.childNodes] }
          container.replaceChildren(element)
        }
        nextLevels.push({ element, paramsKey: level.paramsKey, route: level.route })

        // Stop at the first level whose setters or connected callback
        // started a newer navigation; the check below rolls it back.
        if (!isWanted()) break
        if (index < levels.length - 1) {
          container = this.#resolveChildOutlet(element, level.route, level.match)
          // An outlet() resolver is a route callback too.
          if (!isWanted()) break
        }
      }
    } catch (error) {
      if (replaced) replaced.container.replaceChildren(...replaced.children)
      throw error
    }
    if (!isWanted()) {
      if (replaced) replaced.container.replaceChildren(...replaced.children)
      return false
    }

    // Navigating from a child to a shorter chain always remounts the new
    // leaf fresh (the leaf never reuses), so stale outlet content is
    // replaced by that remount; no extra clearing pass is needed.
    this.#mountedLevels = nextLevels
    this.#mountedData = levelData ?? null
    return true
  }

  #resolveChildOutlet(
    element: RouteElement,
    route: NaosRoute | NaosFallbackRoute,
    match: NaosRouteMatch<Routes[number]>,
  ): Element {
    const outlet = this.#tryResolveChildOutlet(element, route, match)
    if (!outlet) {
      throw new Error(
        `Route "${route.path ?? "*"}" matched a child route but exposes no child outlet. ` +
          `Add [data-naos-router-outlet] to its element or define outlet() on the route.`,
      )
    }
    return outlet
  }

  #tryResolveChildOutlet(
    element: RouteElement,
    route: NaosRoute | NaosFallbackRoute,
    match: NaosRouteMatch<Routes[number]>,
  ): Element | null {
    if (route.outlet) {
      return route.outlet(element, match) ?? null
    }
    return (
      element.querySelector("[data-naos-router-outlet]") ??
      element.shadowRoot?.querySelector("[data-naos-router-outlet]") ??
      null
    )
  }

  /**
   * Runs the route's `title` and `meta` callbacks. Called before the mount, so
   * a throwing callback fails the navigation before anything changed.
   */
  #resolveHead(
    match: NaosRouteMatch<Routes[number]>,
    route: NaosRoute | NaosFallbackRoute,
    chain?: readonly NaosRoute[],
  ): ResolvedHead {
    const levels: ReadonlyArray<NaosRoute | NaosFallbackRoute> = chain ?? [
      normalizeFallbackRoute(route),
    ]
    const leaf = chain?.at(-1) ?? route
    const merged: ResolvedHead = {
      leafTitle: leaf.title
        ? typeof leaf.title === "function"
          ? leaf.title(match)
          : leaf.title
        : undefined,
      tags: [],
    }
    for (const route of levels) {
      const meta = typeof route.meta === "function" ? route.meta(match) : route.meta
      if (!meta) continue
      if (meta.title !== undefined) merged.title = meta.title
      if (meta.description !== undefined) merged.description = meta.description
      if (meta.canonical !== undefined) merged.canonical = meta.canonical
      if (meta.tags) merged.tags.push(...meta.tags)
    }
    return merged
  }

  #applyHead(merged: ResolvedHead): void {
    const documentRef = this.#platform.document
    // The leaf route's `title` field stays authoritative over meta titles.
    // Routes without any title source restore the pre-router document title,
    // keeping title handling symmetric with the other managed metadata.
    if (merged.leafTitle !== undefined) {
      documentRef.title = merged.leafTitle
    } else if (merged.title !== undefined) {
      documentRef.title = merged.title
    } else if (this.#initialTitle !== null) {
      documentRef.title = this.#initialTitle
    }

    for (const managed of documentRef.querySelectorAll("[data-naos-router-meta]")) {
      managed.remove()
    }

    const head = documentRef.head
    if (!head) return
    if (merged.description !== undefined) {
      const description = documentRef.createElement("meta")
      description.setAttribute("name", "description")
      description.setAttribute("content", merged.description)
      description.setAttribute("data-naos-router-meta", "")
      head.append(description)
    }
    if (merged.canonical !== undefined) {
      const canonical = documentRef.createElement("link")
      canonical.setAttribute("rel", "canonical")
      canonical.setAttribute("href", merged.canonical)
      canonical.setAttribute("data-naos-router-meta", "")
      head.append(canonical)
    }
    for (const tag of merged.tags) {
      const metaElement = documentRef.createElement("meta")
      for (const [name, value] of Object.entries(tag)) {
        metaElement.setAttribute(name, value)
      }
      metaElement.setAttribute("data-naos-router-meta", "")
      head.append(metaElement)
    }
  }

  #findRoute(url: URL): MatchedRoute | null {
    // Only pathnames are matched: a URL on another origin must not run this
    // app's guards and loaders.
    if (!this.#isSameOrigin(url)) return null
    const pathname = this.#toInternalPath(url)
    if (pathname === null) return null
    return matchRouteTable(this.#routeTable, pathname)
  }

  /** Loads every level's route module in parallel (layouts must be defined too). */
  #loadRoutes(
    levels: ReadonlyArray<NaosRoute | NaosFallbackRoute>,
    navigation: NaosNavigation,
  ): Promise<unknown> {
    if (levels.length === 1) return this.#loadRoute(levels[0]!, navigation)
    return Promise.all(levels.map((level) => this.#loadRoute(level, navigation)))
  }

  #loadRoute(route: NaosRoute | NaosFallbackRoute, navigation: NaosNavigation): Promise<unknown> {
    if (!route.load) return Promise.resolve()
    const cached = this.#loadPromises.get(route)
    if (cached) {
      if (cached.signal === navigation.signal) return cached.promise
      // The shared load got the signal of the navigation (or prefetch) that
      // started it. If that one was cancelled and the load gave up with it,
      // this navigation still needs the module: load it again on its own.
      return cached.promise.catch((error: unknown) => {
        if (!cached.signal.aborted || navigation.signal.aborted) throw error
        return this.#loadRoute(route, navigation)
      })
    }
    // A synchronous throw becomes a rejection, so parallel loads of a nested
    // chain all settle through Promise.all.
    const entry = {
      promise: new Promise((resolve) => resolve(route.load?.(navigation))).catch(
        (error: unknown) => {
          if (this.#loadPromises.get(route) === entry) this.#loadPromises.delete(route)
          throw error
        },
      ),
      signal: navigation.signal,
    }
    this.#loadPromises.set(route, entry)
    return entry.promise
  }

  async #runLoader<Route extends NaosRoute | NaosFallbackRoute>(
    route: Route,
    match: NaosRouteMatch,
  ): Promise<unknown> {
    if (!route.loader) return undefined
    return route.loader(this.#loaderArgs(route, match))
  }

  /**
   * Loads the data of every level in parallel, except for `kept` data and
   * levels a prefetch loads already.
   */
  async #loadLevels(
    levels: ReadonlyArray<NaosRoute | NaosFallbackRoute>,
    leafMatch: NaosRouteMatch,
    kept: KeptData = [],
    prefetched: PrefetchEntry["levels"] = [],
  ): Promise<LevelData> {
    const loadedFor = this.#loadedFor(leafMatch.url)
    const leaf = levels.at(-1)
    const load = (level: NaosRoute | NaosFallbackRoute, index: number): unknown => {
      const own = kept[index]
      if (own) return own.data
      return prefetched[index]?.data ?? this.#runLoader(level, levelMatch(leafMatch, level, leaf))
    }
    // Flat routes keep the single-loader path (and its timing) unchanged.
    const values =
      levels.length === 1 ? [await load(levels[0]!, 0)] : await Promise.all(levels.map(load))
    return { values, kept, ...loadedFor }
  }

  #loadedFor({ pathname, search }: URL): Omit<LevelData, "kept" | "values"> {
    return { generation: this.#dataGeneration, pathname: removeTrailingSlash(pathname), search }
  }

  #loaderArgs<Route extends NaosRoute | NaosFallbackRoute>(
    route: Route,
    match: NaosRouteMatch,
  ): NaosLoaderArgs {
    return {
      navigation: match.navigation,
      params: match.params,
      request: createLoaderRequest(match.url, match.navigation),
      route: normalizeFallbackRoute(route),
      search: match.search,
      url: match.url,
    }
  }

  #dispatchRouterEvent<Name extends NaosRouterEventName>(
    name: Name,
    detail: NaosRouterEventMap<Routes>[Name],
  ): void {
    if (!ROUTER_EVENT_NAMES.has(name)) return
    const event = new CustomEvent(name, {
      bubbles: false,
      cancelable: false,
      composed: false,
      detail,
    })
    this.dispatchEvent(event)

    const outletEvent = new CustomEvent(name, {
      bubbles: true,
      cancelable: false,
      composed: true,
      detail,
    })
    this.outlet.dispatchEvent(outletEvent)
  }

  #parseLinkHref(href: string, base: URL): ParsedLinkHref | null {
    if (base.origin !== this.#parsedHrefOrigin) {
      this.#parsedHrefOrigin = base.origin
      this.#parsedHrefCache.clear()
    }
    const cacheable = isCacheableLinkHref(href)
    if (cacheable) {
      const cached = this.#parsedHrefCache.get(href)
      if (cached !== undefined) return cached
    }
    // A malformed href is the page's problem, not a reason to fail a commit.
    const linkUrl = parseUrl(href, base)
    let parsed: ParsedLinkHref | null = null
    if (linkUrl && linkUrl.origin === base.origin) {
      const internalPath = this.#toInternalPath(linkUrl)
      if (internalPath !== null) {
        parsed = {
          internalPath,
          prefixPath: `${removeTrailingSlash(internalPath)}/`,
          searchParams: linkUrl.search ? linkUrl.searchParams : null,
        }
      }
    }
    if (cacheable) {
      if (this.#parsedHrefCache.size >= MAX_PARSED_HREF_CACHE) this.#parsedHrefCache.clear()
      this.#parsedHrefCache.set(href, parsed)
    }
    return parsed
  }

  #updateActiveLinks(url: URL): void {
    if (!this.#linkRoot || typeof this.#linkRoot.querySelectorAll !== "function") return
    const currentPath = this.#toInternalPath(url)
    if (currentPath === null) return

    const shadowRoots = openShadowRootsWithin(this.#linkRoot)
    // The same scan also covers forms in components that were just mounted,
    // and drops roots whose host has left the link root.
    if (this.#shadowRoots.size > 0) this.#pruneShadowRoots()
    this.#discoverShadowRoots(shadowRoots)

    const nextActive = new Set<HTMLAnchorElement>()
    const cleanUnseen = !this.#activeLinksInitialized
    const updateRoot = (root: ParentNode) => {
      for (const anchor of root.querySelectorAll("a[href]")) {
        const href = anchor.getAttribute("href")
        if (!href) continue
        const parsed = this.#parseLinkHref(href, url)
        if (!parsed) continue

        const matchMode =
          anchor.getAttribute("data-naos-active-match") === "prefix" ? "prefix" : "exact"
        // An exact link with a query (`/orders?status=open`) is only the
        // current page while the URL has those parameters too, so two filters
        // of one page don't both get aria-current. Prefix links mark sections.
        const active =
          matchMode === "prefix"
            ? currentPath === parsed.internalPath || currentPath.startsWith(parsed.prefixPath)
            : currentPath === parsed.internalPath &&
              (parsed.searchParams === null ||
                hasSearchParams(url.searchParams, parsed.searchParams))

        if (active) {
          nextActive.add(anchor as HTMLAnchorElement)
          if (!anchor.hasAttribute("data-active")) anchor.setAttribute("data-active", "")
          if (matchMode === "exact" && anchor.getAttribute("aria-current") !== "page") {
            anchor.setAttribute("aria-current", "page")
          }
        } else if (cleanUnseen) {
          if (anchor.hasAttribute("data-active")) anchor.removeAttribute("data-active")
          if (anchor.getAttribute("aria-current") === "page") {
            anchor.removeAttribute("aria-current")
          }
        }
      }
    }

    updateRoot(this.#linkRoot)
    for (const root of shadowRoots) updateRoot(root)

    for (const anchor of this.#activeLinks) {
      if (nextActive.has(anchor)) continue
      anchor.removeAttribute("data-active")
      if (anchor.getAttribute("aria-current") === "page") {
        anchor.removeAttribute("aria-current")
      }
    }
    this.#activeLinks = nextActive
    this.#activeLinksInitialized = true
  }

  /**
   * Strings with one leading slash are app paths and get `basePath` in front,
   * unless they already start with it (like the hrefs `href()` returns).
   * `//host` and `/\host` are protocol-relative URLs, so they never do.
   */
  #resolveUrl(to: string | URL): URL {
    if (to instanceof URL) return to
    return resolveAppUrl(to, this.basePath, this.#currentUrl())
  }

  #isSameOrigin(url: URL): boolean {
    const current = this.#currentUrl()
    // Opaque origins all serialize as "null": compare scheme and host too.
    return (
      url.origin === current.origin &&
      url.protocol === current.protocol &&
      url.host === current.host
    )
  }

  /**
   * Navigations and redirects leave the app's origin only for http(s) URLs.
   * `javascript:` and `data:` URLs have an opaque origin, so an origin check
   * alone would hand them to `location.assign()` and run them (think of a
   * `?next=` parameter).
   */
  #assertNavigable(url: URL): URL {
    if (this.#isSameOrigin(url) || url.protocol === "http:" || url.protocol === "https:") {
      return url
    }
    throw new Error(`Router refused to navigate to a "${url.protocol}" URL.`)
  }

  /** Whether a URL belongs to this router or is a document navigation. */
  #destinationOf(url: URL): "app" | "document" {
    return this.#isSameOrigin(url) && this.#toInternalPath(url) !== null ? "app" : "document"
  }

  /**
   * Hands a URL the app doesn't own to the browser. The page is about to
   * unload, so a navigation still in flight ends as superseded.
   */
  #leaveApp(url: URL, replace: boolean): null {
    // Counts as a newer navigation for work still in flight (a redirect
    // waiting on an abort listener), and tells whether a listener below
    // navigated or stopped the router in turn.
    const id = ++this.#navigationId
    const previousController = this.#activeController
    const previousNavigation = this.#activeNavigation
    // Cleared first, so an abort listener that navigates doesn't see (and
    // abort) it a second time.
    this.#activeController = null
    this.#activeNavigation = null
    if (previousController && previousNavigation) {
      previousController.abort()
      this.#dispatchRouterEvent("naos:navigationabort", {
        navigation: previousNavigation,
        reason: "superseded",
      })
    }
    if (this.#navigationId !== id) return null
    if (replace) this.#platform.location.replace(url.href)
    else this.#platform.location.assign(url.href)
    return null
  }

  #toInternalPath(url: URL): string | null {
    return toInternalPath(url, this.basePath)
  }

  #currentUrl(): URL {
    return new URL(this.#platform.location.href)
  }

  #createNavigation(url: URL, type: NaosNavigationType): NaosNavigation {
    return {
      id: this.#navigationId,
      url,
      from: this.#currentMatch?.url ?? null,
      type,
      signal: this.#activeController?.signal ?? new AbortController().signal,
    }
  }

  #isCurrent(navigation: NaosNavigation): boolean {
    return this.#activeNavigation?.id === navigation.id && !navigation.signal.aborted
  }

  #clearActiveNavigation(navigation: NaosNavigation): void {
    if (this.#activeNavigation?.id === navigation.id) {
      this.#activeController = null
      this.#activeNavigation = null
    }
  }

  /**
   * Runs every level's `canEnter`, from the outermost layout down to the leaf,
   * so a guard on a layout protects its whole subtree. The first denial or
   * redirect wins; deeper guards don't run once `isWanted()` turns false.
   */
  async #runGuards(
    levels: ReadonlyArray<NaosRoute | NaosFallbackRoute>,
    leafMatch: NaosRouteMatch<Routes[number]>,
    leaf: NaosRoute | NaosFallbackRoute,
    isWanted: () => boolean,
  ): Promise<GuardOutcome> {
    for (const level of levels) {
      const guard = level.canEnter ? await level.canEnter(levelMatch(leafMatch, level, leaf)) : true
      if (!isWanted()) return "superseded"
      if (guard === false) return "deny"
      if (typeof guard === "string" || guard instanceof URL) return { redirect: guard }
    }
    return "allow"
  }

  /**
   * Ends a navigation that a guard or action redirects. It is cleared before
   * its navigationabort, so a listener that navigates starts the only
   * navigation left; the redirect then doesn't run (false).
   */
  #endForRedirect(navigation: NaosNavigation, controller: AbortController): boolean {
    this.#clearActiveNavigation(navigation)
    controller.abort()
    const lastId = this.#navigationId
    this.#dispatchRouterEvent("naos:navigationabort", { navigation, reason: "superseded" })
    // A listener navigated (even one that already ended, e.g. not-found).
    return this.#navigationId === lastId
  }

  /**
   * Ends the active navigation without committing anything. Back/forward has
   * already moved the address bar to the target URL, so a traversal puts the
   * URL of the view that stays mounted back into that history entry.
   */
  #endWithoutCommit(
    navigation: NaosNavigation,
    controller: AbortController,
    reason: Exclude<NaosNavigationAbortReason, "superseded">,
  ): null {
    // Superseded already (e.g. by a navigationstart listener): it got its
    // terminal event then.
    if (!this.#isCurrent(navigation)) return null
    if (this.#traversalPending) this.#restoreTraversedUrl()
    // Cleared first, so a listener that navigates doesn't abort it twice.
    this.#clearActiveNavigation(navigation)
    controller.abort()
    this.#dispatchRouterEvent("naos:navigationabort", { navigation, reason })
    return null
  }

  /**
   * Puts back the entry a failed commit moved history away from. A push can't
   * be taken back without a popstate, so its entry gets the previous URL.
   */
  #revertHistory(previous: { readonly state: unknown; readonly url: URL }): void {
    this.#platform.history.replaceState(previous.state, "", previous.url)
    this.#historyWrites += 1
  }

  #restoreTraversedUrl(): void {
    this.#traversalPending = false
    const current = this.#currentMatch
    if (!current) return
    const key = this.#currentScrollKey
    const state =
      key && this.#scrollRestoration !== false && !this.#scrollRestoration.getKey
        ? addScrollKeyToState(null, key)
        : null
    this.#platform.history.replaceState(state, "", current.url)
    this.#historyWrites += 1
  }

  #historyStateFor(url: URL, navigation: NaosNavigation, mode: "push" | "replace"): unknown {
    if (this.#scrollRestoration === false || this.#scrollRestoration.getKey) {
      return null
    }

    const existing =
      mode === "replace" ? readScrollKeyFromState(this.#platform.history.state) : null
    const key = existing ?? this.#createScrollKey(url, navigation)
    return addScrollKeyToState(mode === "replace" ? this.#platform.history.state : null, key)
  }

  #restoreFocus(match: NaosRouteMatch<Routes[number]>, route: NaosRoute | NaosFallbackRoute): void {
    if (this.#focusRestoration === false) return
    const target = findFocusTarget(this.outlet, match, route, this.#focusRestoration)
    focusElement(target)
  }

  #restoreScroll(match: NaosRouteMatch<Routes[number]>): void {
    if (this.#scrollRestoration === false) return

    if (match.navigation.type === "traverse") {
      const key = this.#resolveScrollKey(match.url, match.navigation)
      const position = this.#scrollPositions.get(key)
      this.#platform.scrollTo(position ?? { x: 0, y: 0 })
      return
    }

    const target = findHashTarget(this.#platform.document, match.url)
    if (target && typeof target.scrollIntoView === "function") {
      target.scrollIntoView()
      return
    }

    this.#platform.scrollTo({ x: 0, y: 0 })
  }

  /**
   * Native restoration is off while the router runs, so a reload or a Back
   * from another document gets the position saved on pagehide instead. A
   * first visit stays where the browser put it.
   */
  #restoreInitialScroll(): void {
    if (this.#scrollRestoration === false || this.#currentScrollKey === null) return
    const position = this.#scrollPositions.get(this.#currentScrollKey)
    if (position) this.#platform.scrollTo(position)
  }

  #resolveScrollKey(url: URL, navigation: NaosNavigation | null): string {
    if (this.#scrollRestoration && this.#scrollRestoration.getKey) {
      return this.#scrollRestoration.getKey({
        navigation,
        state: this.#platform.history.state,
        url,
      })
    }

    const stateKey = readScrollKeyFromState(this.#platform.history.state)
    if (stateKey) return stateKey
    return `${url.pathname}${url.search}${url.hash}`
  }

  #saveCurrentScrollPosition(): void {
    // While a committed view waits for its scroll restore, `#currentScrollKey`
    // still names the previous entry but the page already shows the new view
    // (maybe clamped to its height). That entry was saved when the navigation
    // started, so a save now could only overwrite it with a wrong position.
    if (
      this.#scrollRestoration === false ||
      this.#scrollSavesPaused ||
      this.#scrollSettling !== null ||
      !this.#currentMatch
    ) {
      return
    }
    const url = this.#currentMatch.url
    const key = this.#currentScrollKey ?? this.#resolveScrollKey(url, this.#activeNavigation)
    this.#currentScrollKey = key
    // Re-inserted, so the map stays ordered by when each entry was saved.
    this.#scrollPositions.delete(key)
    this.#scrollPositions.set(key, this.#platform.getScrollPosition())
    for (const oldest of this.#scrollPositions.keys()) {
      if (this.#scrollPositions.size <= MAX_SCROLL_POSITIONS) break
      this.#scrollPositions.delete(oldest)
    }
    this.#scrollPositionsDirty = true
  }

  /** The document is about to unload (reload, or a visit elsewhere). */
  #onPageHide = (): void => {
    this.#saveScrollBeforeLeaving()
    this.#persistScrollPositions()
  }

  /** The tab moved to the background: flush scroll positions before eviction. */
  #onVisibilityChange = (): void => {
    if (this.#platform.document.visibilityState === "hidden") {
      this.#saveScrollBeforeLeaving()
      this.#persistScrollPositions()
    }
  }

  /**
   * Saves the position for a later document (or start()) to restore. An
   * entry a native fragment link created has no key yet, so it gets one the
   * next document finds. Only when the entry shows the mounted view: during
   * back/forward or a navigation that wrote history but hasn't committed,
   * the entry belongs to another page.
   */
  #saveScrollBeforeLeaving(): void {
    const current = this.#currentMatch
    if (this.#scrollRestoration === false || this.#scrollSavesPaused || !current) return
    const url = this.#currentUrl()
    if (
      !this.#traversalPending &&
      this.#scrollSettling === null &&
      url.origin === current.url.origin &&
      url.pathname === current.url.pathname &&
      url.search === current.url.search
    ) {
      this.#currentScrollKey = this.#ensureCurrentHistoryScrollKey()
    }
    this.#saveCurrentScrollPosition()
  }

  #persistScrollPositions(): void {
    if (!this.#scrollPositionsDirty) return
    this.#scrollPositionsDirty = false
    const storage = this.#platform.storage
    if (!storage) return
    try {
      storage.setItem(SCROLL_STORAGE_KEY, JSON.stringify([...this.#scrollPositions]))
    } catch {
      // Storage full or blocked: positions just don't survive a reload.
    }
  }

  /** Positions an earlier document of this tab saved, under their keys. */
  #readPersistedScrollPositions(): void {
    const storage = this.#platform.storage
    if (!storage) return
    let entries: unknown
    try {
      entries = JSON.parse(storage.getItem(SCROLL_STORAGE_KEY) ?? "[]")
    } catch {
      return
    }
    if (!Array.isArray(entries)) return
    const restored = new Map<string, NaosScrollPosition>()
    for (const entry of entries.slice(-MAX_SCROLL_POSITIONS)) {
      if (!Array.isArray(entry) || typeof entry[0] !== "string" || !isRecord(entry[1])) continue
      const { x, y } = entry[1]
      if (typeof x === "number" && typeof y === "number") restored.set(entry[0], { x, y })
    }
    // Positions this document saved already are newer.
    for (const [key, position] of this.#scrollPositions) {
      restored.delete(key)
      restored.set(key, position)
    }
    this.#scrollPositions = restored
  }

  #createScrollKey(url: URL, navigation: NaosNavigation | null): string {
    if (this.#scrollRestoration && this.#scrollRestoration.getKey) {
      return this.#scrollRestoration.getKey({
        navigation,
        state: this.#platform.history.state,
        url,
      })
    }
    this.#scrollKeyId += 1
    return `${url.pathname}${url.search}${url.hash}:${this.#scrollKeyPrefix}.${this.#scrollKeyId}`
  }

  #startNativeScrollRestoration(): void {
    if (this.#scrollRestoration === false) return
    // The router restores positions itself, reloads included.
    this.#readPersistedScrollPositions()
    this.#platform.addEventListener("pagehide", this.#onPageHide)
    this.#platform.document.addEventListener("visibilitychange", this.#onVisibilityChange)
    if (!("scrollRestoration" in this.#platform.history)) return
    this.#previousNativeScrollRestoration = this.#platform.history.scrollRestoration
    this.#platform.history.scrollRestoration = "manual"
    this.#currentScrollKey = this.#ensureCurrentHistoryScrollKey()
  }

  #stopNativeScrollRestoration(): void {
    this.#platform.removeEventListener("pagehide", this.#onPageHide)
    this.#platform.document.removeEventListener("visibilitychange", this.#onVisibilityChange)
    if (
      this.#previousNativeScrollRestoration === null ||
      !("scrollRestoration" in this.#platform.history)
    )
      return
    this.#platform.history.scrollRestoration = this.#previousNativeScrollRestoration
    this.#previousNativeScrollRestoration = null
  }

  #ensureCurrentHistoryScrollKey(): string {
    const url = this.#currentUrl()
    if (this.#scrollRestoration && this.#scrollRestoration.getKey) {
      return this.#scrollRestoration.getKey({
        navigation: null,
        state: this.#platform.history.state,
        url,
      })
    }

    const existing = readScrollKeyFromState(this.#platform.history.state)
    if (existing) return existing

    const key = this.#createScrollKey(url, null)
    this.#platform.history.replaceState(
      addScrollKeyToState(this.#platform.history.state, key),
      "",
      url,
    )
    return key
  }
}

function prefersReducedMotion(document: Document): boolean {
  const matchMedia = document.defaultView?.matchMedia
  if (typeof matchMedia !== "function") return false
  try {
    return matchMedia.call(document.defaultView, "(prefers-reduced-motion: reduce)").matches
  } catch {
    return false
  }
}

function defaultPlatform(): RouterPlatform {
  return {
    document: window.document,
    history: window.history,
    location: window.location,
    storage: sessionStorageOrNull(),
    addEventListener: (name, listener) => window.addEventListener(name, listener),
    getScrollPosition: () => ({ x: window.scrollX, y: window.scrollY }),
    removeEventListener: (name, listener) => window.removeEventListener(name, listener),
    scrollTo: (position) => window.scrollTo(position.x, position.y),
  }
}

function sessionStorageOrNull(): Storage | null {
  try {
    // Reading the property throws where storage is blocked.
    return window.sessionStorage
  } catch {
    return null
  }
}

function defaultLinkRoot(): (ParentNode & EventTarget) | null {
  return typeof document === "undefined" ? null : document
}

function normalizeFocusRestoration(
  value: boolean | NaosFocusRestorationOptions | undefined,
): NaosFocusRestorationOptions | false {
  if (value === false) return false
  if (value === true || value === undefined) return {}
  return value
}

function normalizeScrollRestoration(
  value: boolean | NaosScrollRestorationOptions | undefined,
): NaosScrollRestorationOptions | false {
  if (value === false) return false
  if (value === true || value === undefined) return {}
  return value
}

function readScrollKeyFromState(state: unknown): string | null {
  if (!isRecord(state)) return null
  const key = state[SCROLL_STATE_KEY]
  return typeof key === "string" ? key : null
}

function addScrollKeyToState(state: unknown, key: string): Record<string, unknown> {
  return isRecord(state) ? { ...state, [SCROLL_STATE_KEY]: key } : { [SCROLL_STATE_KEY]: key }
}

function findHashTarget(document: Document, url: URL): Element | null {
  if (!url.hash) return null
  const id = decodeHash(url.hash)
  if (!id) return null
  return document.getElementById(id) ?? document.getElementsByName(id)[0] ?? null
}

function decodeHash(hash: string): string {
  try {
    return decodeURIComponent(hash.slice(1))
  } catch {
    return hash.slice(1)
  }
}

function findFocusTarget(
  outlet: Element,
  match: NaosRouteMatch,
  route: NaosRoute | NaosFallbackRoute,
  options: NaosFocusRestorationOptions,
): Element | null {
  const routeElement = outlet.firstElementChild ?? outlet
  return (
    resolveFocusTarget(route.focusTarget, match, routeElement) ??
    resolveFocusTarget(options.target, match, routeElement) ??
    findDefaultFocusTarget(routeElement) ??
    outlet
  )
}

/**
 * Single-pass priority-aware search for `[autofocus]` > `main` > `h1..h6`
 * across `root`, its own open shadow root, its light DOM, and nested open
 * shadow roots. Short-circuits immediately on `[autofocus]`.
 */
function findDefaultFocusTarget(root: Element): Element | null {
  let mainCandidate: Element | null = null
  let headingCandidate: Element | null = null

  if (root.hasAttribute("autofocus")) return root
  if (root.localName === "main") mainCandidate = root
  else if (HEADING_TAGS.has(root.localName)) headingCandidate = root

  const doc = root.ownerDocument
  const showElement = typeof NodeFilter !== "undefined" ? NodeFilter.SHOW_ELEMENT : 1
  const canWalk = Boolean(doc && typeof doc.createTreeWalker === "function")

  const scanScope = (node: ParentNode, nestedShadows: ShadowRoot[]): Element | null => {
    if (!node.firstElementChild) return null
    if (canWalk && node instanceof Node) {
      const walker = doc.createTreeWalker(node, showElement)
      let current = walker.nextNode()
      while (current) {
        const element = current as Element
        if (element.hasAttribute("autofocus")) return element
        if (!mainCandidate) {
          if (element.localName === "main") mainCandidate = element
          else if (!headingCandidate && HEADING_TAGS.has(element.localName)) {
            headingCandidate = element
          }
        }
        if (element.shadowRoot) nestedShadows.push(element.shadowRoot)
        current = walker.nextNode()
      }
      return null
    }
    for (const element of node.querySelectorAll("*")) {
      if (element.hasAttribute("autofocus")) return element
      if (!mainCandidate) {
        if (element.localName === "main") mainCandidate = element
        else if (!headingCandidate && HEADING_TAGS.has(element.localName)) {
          headingCandidate = element
        }
      }
      if (element.shadowRoot) nestedShadows.push(element.shadowRoot)
    }
    return null
  }

  const scanNestedDepthFirst = (shadows: ShadowRoot[]): Element | null => {
    for (const shadowRoot of shadows) {
      const deeper: ShadowRoot[] = []
      const found = scanScope(shadowRoot, deeper)
      if (found) return found
      if (deeper.length > 0) {
        const nestedFound = scanNestedDepthFirst(deeper)
        if (nestedFound) return nestedFound
      }
    }
    return null
  }

  const ownNested: ShadowRoot[] = []
  if (root.shadowRoot) {
    const found = scanScope(root.shadowRoot, ownNested)
    if (found) return found
  }

  const lightNested: ShadowRoot[] = []
  const foundInLight = scanScope(root, lightNested)
  if (foundInLight) return foundInLight

  const foundInOwnNested = scanNestedDepthFirst(ownNested)
  if (foundInOwnNested) return foundInOwnNested

  const foundInLightNested = scanNestedDepthFirst(lightNested)
  if (foundInLightNested) return foundInLightNested

  return mainCandidate ?? headingCandidate
}

function resolveFocusTarget(
  target: NaosFocusTarget | undefined,
  match: NaosRouteMatch,
  root: Element,
): Element | null {
  if (!target) return null
  if (typeof target === "function") return target(match) ?? null
  return queryWithin(root, target)
}

/**
 * The first match at or below `root`, open shadow roots included: route
 * elements usually render their content into their own shadow root. The
 * route's own shadow root is searched first, then its light DOM, then the
 * shadow roots of nested components.
 */
function queryWithin(root: Element, selector: string): Element | null {
  try {
    if (root.matches(selector)) return root
    const own = root.shadowRoot
    const found = own?.querySelector(selector) ?? root.querySelector(selector)
    if (found) return found
    for (const shadowRoot of openShadowRootsWithin(root)) {
      if (shadowRoot === own) continue
      const nested = shadowRoot.querySelector(selector)
      if (nested) return nested
    }
    return null
  } catch {
    return null
  }
}

function focusElement(element: Element | null): void {
  if (!element || typeof (element as HTMLElement).focus !== "function") return
  const focusTarget = element as HTMLElement
  if (!focusTarget.hasAttribute("tabindex") && !isNaturallyFocusable(focusTarget)) {
    focusTarget.tabIndex = -1
  }
  try {
    focusTarget.focus({ preventScroll: true })
  } catch {
    focusTarget.focus()
  }
}

function isNaturallyFocusable(element: HTMLElement): boolean {
  return element.matches("a[href],button,input,select,textarea,summary,iframe,[tabindex]")
}

/** Whether `current` has every name/value pair of `required`. */
function hasSearchParams(current: URLSearchParams, required: URLSearchParams): boolean {
  for (const [name, value] of required) {
    if (!current.getAll(name).includes(value)) return false
  }
  return true
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value))
}

function createRouteElement(
  document: Document,
  route: NaosRoute | NaosFallbackRoute,
  match: NaosRouteMatch,
): RouteElement {
  if ("createElement" in route && route.createElement) {
    return route.createElement(match) as RouteElement
  }
  if ("tag" in route && route.tag) {
    return document.createElement(route.tag) as RouteElement
  }
  throw new Error("Route must define either tag or createElement.")
}

function normalizeFallbackRoute(
  route: NaosRoute | NaosFallbackRoute,
  matchedRoute?: NaosRoute,
): NaosRoute {
  if (matchedRoute) return matchedRoute
  return { ...route, path: route.path ?? "*" } as NaosRoute
}

function configureRouteElement(level: PreparedLevel): void {
  const { element } = level
  for (const [name, value] of Object.entries(level.props)) {
    ;(element as unknown as Record<string, unknown>)[name] = value
  }
  element.naosRoute = level.match
  for (const [name, value] of Object.entries(level.attrs)) {
    if (value === null) element.removeAttribute(name)
    else element.setAttribute(name, value)
  }
}

function parseUrl(href: string, base: URL): URL | null {
  try {
    return new URL(href, base)
  } catch {
    return null
  }
}

// Unguarded routes skip the guard step entirely, so they start loading in the
// same microtask as before guards were checked here.
function hasGuards(levels: ReadonlyArray<NaosRoute | NaosFallbackRoute>): boolean {
  return levels.some((level) => level.canEnter)
}

/**
 * The match a nested level sees: the leaf's URL, params and navigation, with
 * `route` pointing at the level itself and no leaf-only data attached.
 */
function levelMatch<Match extends NaosRouteMatch>(
  leafMatch: Match,
  level: NaosRoute | NaosFallbackRoute,
  leaf: NaosRoute | NaosFallbackRoute | undefined,
): Match {
  if (level === leaf) return leafMatch
  return {
    // Only the leaf of a chain can be a fallback route; layouts are real routes.
    route: level as NaosRoute,
    url: leafMatch.url,
    params: leafMatch.params,
    search: leafMatch.search,
    navigation: leafMatch.navigation,
  } as Match
}

function isPlainLeftClick(event: Event): boolean {
  if (!(event instanceof MouseEvent)) return true
  return event.button === 0 && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey
}

function findAnchor(target: EventTarget | null): HTMLAnchorElement | null {
  let current = target
  while (current && current instanceof Element) {
    if (current.tagName.toLowerCase() === "a") return current as HTMLAnchorElement
    current = current.parentElement
  }
  return null
}

/**
 * The anchor an event came from, looking through open shadow roots: events are
 * retargeted to the shadow host, so the composed path is the only way to see
 * an `<a>` rendered inside a component.
 */
function findEventAnchor(event: Event): HTMLAnchorElement | null {
  const path = typeof event.composedPath === "function" ? event.composedPath() : []
  if (path.length === 0) return findAnchor(event.target)
  for (const target of path) {
    if (target instanceof Element && target.tagName.toLowerCase() === "a") {
      return target as HTMLAnchorElement
    }
  }
  return null
}

// Not with `instanceof`: a component made in an iframe and moved here keeps the
// classes of the iframe.
function isShadowRoot(value: unknown): value is ShadowRoot {
  const node = value as Partial<ShadowRoot> | null | undefined
  return node?.nodeType === 11 && Boolean(node.host)
}

/** Open shadow roots on an event's path below (inside) the router's link root. */
function shadowRootsOnPath(event: Event, linkRoot: EventTarget | null): ShadowRoot[] {
  if (typeof event.composedPath !== "function") return []
  const roots: ShadowRoot[] = []
  for (const target of event.composedPath()) {
    if (target === linkRoot) break
    if (isShadowRoot(target)) roots.push(target)
  }
  return roots
}

/** Whether `href` resolves independently of the current URL's pathname and query. */
function isCacheableLinkHref(href: string): boolean {
  const first = href.charCodeAt(0)
  // Root-relative path ("/foo", excluding protocol-relative "//host" and "/\host").
  if (first === 47) {
    const second = href.charCodeAt(1)
    return second !== 47 && second !== 92
  }
  return (
    href.startsWith("http://") ||
    href.startsWith("https://") ||
    href.startsWith("HTTP://") ||
    href.startsWith("HTTPS://")
  )
}

let nativeShadowRoot: ((this: Element) => ShadowRoot | null) | undefined

/**
 * The open shadow root of `element`, from the native getter: the fields of a
 * form hide its properties of the same name, and custom elements can override
 * them.
 */
function openShadowRootOf(element: Element): ShadowRoot | null {
  nativeShadowRoot ??= Object.getOwnPropertyDescriptor(Element.prototype, "shadowRoot")!.get!
  return nativeShadowRoot.call(element)
}

/** Every open shadow root hosted at or below `root`, including nested ones. */
function openShadowRootsWithin(root: ParentNode): ShadowRoot[] {
  const roots: ShadowRoot[] = []
  if (!(root instanceof Node)) return roots
  const collect = (element: Element) => {
    const shadowRoot = openShadowRootOf(element)
    if (!shadowRoot) return
    roots.push(shadowRoot)
    visit(shadowRoot)
  }
  const visit = (node: ParentNode & Node) => {
    if (!node.firstElementChild) return
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_ELEMENT)
    while (walker.nextNode()) collect(walker.currentNode as Element)
  }
  if (root instanceof Element) collect(root)
  visit(root)
  return roots
}

function isRoutableAnchor(anchor: HTMLAnchorElement): boolean {
  return (
    // `<a>` without href is a placeholder (often a script-driven toggle), not
    // a link: its empty `anchor.href` would resolve to the current URL.
    anchor.hasAttribute("href") &&
    !anchor.target &&
    !anchor.hasAttribute("download") &&
    !anchor.getAttribute("rel")?.split(/\s+/).includes("external")
  )
}

function normalizeSubmission(options: NaosSubmitOptions): NaosActionSubmission {
  return {
    form: options.form ?? null,
    formData: normalizeFormData(options.formData ?? options.form ?? new FormData()),
    method: normalizeMethod(options.method ?? options.form?.method ?? "post"),
    submitter: options.submitter ?? null,
  }
}

function normalizeFormData(
  value: NonNullable<NaosSubmitOptions["formData"]> | HTMLFormElement,
): FormData {
  if (typeof HTMLFormElement !== "undefined" && value instanceof HTMLFormElement)
    return formDataFromForm(value, null)
  if (value instanceof FormData) return value

  const formData = new FormData()
  if (value instanceof URLSearchParams) {
    for (const [name, entryValue] of value) {
      formData.append(name, entryValue)
    }
    return formData
  }

  for (const [name, entryValue] of Object.entries(value)) {
    if (entryValue === null || entryValue === undefined) continue
    const isFile = typeof File !== "undefined" && entryValue instanceof File
    formData.append(
      name,
      typeof entryValue === "string" || isFile ? entryValue : String(entryValue),
    )
  }
  return formData
}

function formDataFromForm(form: HTMLFormElement, submitter: HTMLElement | null): FormData {
  if (!submitter) return new FormData(form)
  try {
    return new FormData(form, submitter)
  } catch {
    return new FormData(form)
  }
}

function normalizeMethod(method: string): string {
  return method.trim().toUpperCase() || "GET"
}

function appendFormDataToUrl(url: URL, formData: FormData): URL {
  const next = new URL(url)
  const params = new URLSearchParams()
  for (const [name, value] of formData) {
    params.append(name, typeof value === "string" ? value : value.name)
  }
  next.search = params.toString()
  return next
}

function createLinkedAbortController(parent: AbortSignal): {
  readonly controller: AbortController
  dispose(): void
} {
  const controller = new AbortController()
  if (parent.aborted) {
    controller.abort(parent.reason)
    return { controller, dispose: () => {} }
  }
  const onAbort = () => controller.abort(parent.reason)
  parent.addEventListener("abort", onAbort, { once: true })
  return {
    controller,
    dispose: () => parent.removeEventListener("abort", onAbort),
  }
}

function createLoaderRequest(url: URL, navigation: NaosNavigation): Request {
  return new Request(url, {
    method: "GET",
    signal: navigation.signal,
  })
}

function createActionRequest(
  url: URL,
  navigation: NaosNavigation,
  submission: NaosActionSubmission,
): Request {
  return new Request(url, {
    body:
      submission.method === "GET" || submission.method === "HEAD" ? undefined : submission.formData,
    method: submission.method,
    signal: navigation.signal,
  })
}

function isRedirect(value: unknown): value is NaosRedirect {
  return isRecord(value) && (value as Record<PropertyKey, unknown>)[REDIRECT_BRAND] === true
}

function compileRouteMatchers(routes: readonly NaosRoute[]): RouteMatcher[] {
  const matchers: RouteMatcher[] = []
  const visit = (route: NaosRoute, parents: readonly NaosRoute[], basePath: string) => {
    const fullPath = joinRoutePaths(basePath, route.path)
    const chain = [...parents, route]
    // Children register before their own route so deeper matches win over a
    // wildcard or param segment on the parent.
    for (const child of route.children ?? []) {
      visit(child, chain, fullPath)
    }
    const compiled = getCompiledRoutePath(fullPath)
    matchers.push({
      chain,
      exec: compiled.exec,
      route,
      staticPath: compiled.staticPath,
    })
  }
  for (const route of routes) {
    visit(route, EMPTY_ROUTE_CHAIN, "/")
  }
  return matchers
}

function getCompiledRouteTable(routes: readonly NaosRoute[]): CompiledRouteTable {
  const cached = COMPILED_ROUTE_TABLE_CACHE.get(routes)
  if (cached) return cached
  const matchers = compileRouteMatchers(routes)
  const staticRoutes = new Map<string, { readonly index: number; readonly matcher: RouteMatcher }>()
  const dynamicMatchers: Array<{ readonly index: number; readonly matcher: RouteMatcher }> = []
  for (let index = 0; index < matchers.length; index += 1) {
    const matcher = matchers[index]!
    if (matcher.staticPath !== null) {
      if (!staticRoutes.has(matcher.staticPath)) {
        staticRoutes.set(matcher.staticPath, { index, matcher })
      }
    } else {
      dynamicMatchers.push({ index, matcher })
    }
  }
  const table: CompiledRouteTable = { matchers, staticRoutes, dynamicMatchers }
  COMPILED_ROUTE_TABLE_CACHE.set(routes, table)
  return table
}

function matchRouteTable(table: CompiledRouteTable, pathname: string): MatchedRoute | null {
  const staticHit = table.staticRoutes.get(pathname)
  if (staticHit) {
    for (const entry of table.dynamicMatchers) {
      if (entry.index > staticHit.index) break
      const params = entry.matcher.exec(pathname)
      if (params) return { chain: entry.matcher.chain, params, route: entry.matcher.route }
    }
    return { chain: staticHit.matcher.chain, params: {}, route: staticHit.matcher.route }
  }
  for (const entry of table.dynamicMatchers) {
    const params = entry.matcher.exec(pathname)
    if (params) return { chain: entry.matcher.chain, params, route: entry.matcher.route }
  }
  return null
}

function matchRoutesShortCircuit(
  routes: readonly NaosRoute[],
  pathname: string,
): MatchedRoute | null {
  const visit = (
    route: NaosRoute,
    parents: readonly NaosRoute[],
    basePath: string,
  ): MatchedRoute | null => {
    const fullPath = joinRoutePaths(basePath, route.path)
    const chain = parents.length === 0 ? [route] : [...parents, route]
    const children = route.children
    if (children) {
      for (let i = 0; i < children.length; i += 1) {
        const childMatch = visit(children[i]!, chain, fullPath)
        if (childMatch) return childMatch
      }
    }
    const compiled = getCompiledRoutePath(fullPath)
    const params =
      compiled.staticPath !== null
        ? pathname === compiled.staticPath
          ? {}
          : null
        : compiled.exec(pathname)
    if (params) return { chain, params, route }
    return null
  }
  for (let i = 0; i < routes.length; i += 1) {
    const hit = visit(routes[i]!, EMPTY_ROUTE_CHAIN, "/")
    if (hit) return hit
  }
  return null
}

function matchRoutesForRender(routes: readonly NaosRoute[], pathname: string): MatchedRoute | null {
  const cached = COMPILED_ROUTE_TABLE_CACHE.get(routes)
  if (cached) return matchRouteTable(cached, pathname)
  if (SEEN_RENDER_ROUTE_ARRAYS.has(routes)) {
    return matchRouteTable(getCompiledRouteTable(routes), pathname)
  }
  SEEN_RENDER_ROUTE_ARRAYS.add(routes)
  return matchRoutesShortCircuit(routes, pathname)
}

function joinRoutePaths(basePath: string, path: string): string {
  const normalizedBase = normalizeRoutePath(basePath)
  // A wildcard child stays scoped to its parent prefix instead of becoming a
  // global catch-all; a top-level "*" keeps its match-everything meaning.
  if (path === "*") return normalizedBase === "/" ? path : `${normalizedBase}/*`
  const normalizedPath = normalizeRoutePath(path)
  if (normalizedPath === "/") return normalizedBase
  if (normalizedBase === "/") return normalizedPath
  return `${normalizedBase}${normalizedPath}`
}

function routeParamsKey(
  route: NaosRoute | NaosFallbackRoute,
  params: Readonly<Record<string, string>>,
): string {
  const names = [...(route.path ?? "").matchAll(/:([A-Za-z0-9_]+)/gu)]
    .map((match) => match[1])
    .sort()
  return JSON.stringify(names.map((name) => [name, params[name ?? ""] ?? null]))
}

function getCompiledRoutePath(path: string): CompiledPath {
  const normalized = normalizeRoutePath(path)
  const cached = COMPILED_PATH_CACHE.get(normalized)
  if (cached) return cached

  let compiled: CompiledPath
  if (normalized === "*") {
    compiled = { staticPath: null, exec: () => ({}) }
  } else {
    const segments = normalized.split("/").filter(Boolean)
    if (segments.length === 0) {
      compiled = {
        staticPath: "/",
        exec: (pathname) => (pathname === "/" ? {} : null),
      }
    } else if (
      !segments.some((segment) => segment === "*" || /^:([A-Za-z0-9_]+)([?*]?)$/u.test(segment))
    ) {
      const staticPath = `/${segments.join("/")}`
      compiled = {
        staticPath,
        exec: (pathname) => (pathname === staticPath ? {} : null),
      }
    } else {
      // A regex matcher in every environment: one matching syntax, whatever
      // URLPattern support the browser has.
      const fallback = compileFallbackRoutePath(normalized)
      compiled = {
        staticPath: null,
        exec: (pathname) => {
          const match = fallback.regex.exec(pathname)
          if (!match?.groups) return match ? {} : null
          return normalizeGroups(match.groups)
        },
      }
    }
  }

  if (COMPILED_PATH_CACHE.size >= MAX_COMPILED_PATH_CACHE) COMPILED_PATH_CACHE.clear()
  COMPILED_PATH_CACHE.set(normalized, compiled)
  return compiled
}

function compileFallbackRoutePath(path: string): { readonly regex: RegExp } {
  if (path === "*") return { regex: /^.*$/u }
  const segments = normalizeRoutePath(path).split("/").filter(Boolean)
  if (segments.length === 0) return { regex: /^\/$/u }

  const pattern = segments
    .map((segment) => {
      if (segment === "*") return "/.*"

      const param = /^:([A-Za-z0-9_]+)([?*]?)$/u.exec(segment)
      if (param) {
        const [, name, modifier] = param
        if (modifier === "?") return `(?:/(?<${name}>[^/]+))?`
        if (modifier === "*") return `(?:/(?<${name}>.*))?`
        return `/(?<${name}>[^/]+)`
      }

      return `/${escapeRegExp(segment)}`
    })
    .join("")
  return { regex: new RegExp(`^${pattern}$`, "u") }
}

/** Decoded params, or null (no match) when a value isn't valid percent-encoding. */
function normalizeGroups(
  groups: Record<string, string | undefined>,
): Readonly<Record<string, string>> | null {
  const normalized: Record<string, string> = {}
  for (const [name, value] of Object.entries(groups)) {
    if (value === undefined) continue
    try {
      normalized[name] = decodeURIComponent(value)
    } catch {
      return null
    }
  }
  return normalized
}

function normalizeRoutePath(path: string): string {
  if (path === "*") return path
  return path.startsWith("/") ? removeTrailingSlash(path) : `/${removeTrailingSlash(path)}`
}

function normalizeBasePath(path: string): string {
  const withLeadingSlash = path.startsWith("/") ? path : `/${path}`
  return removeTrailingSlash(withLeadingSlash) || "/"
}

/** The route path of a URL inside `basePath`, without trailing slash; `null` outside it. */
function toInternalPath(url: URL, basePath: string): string | null {
  const pathname = removeTrailingSlash(url.pathname) || "/"
  if (basePath === "/") return pathname
  if (pathname === basePath) return "/"
  if (pathname.startsWith(`${basePath}/`)) {
    return pathname.slice(basePath.length) || "/"
  }
  return null
}

function removeTrailingSlash(path: string): string {
  return path.length > 1 ? path.replace(/\/+$/u, "") : path
}

/** Whether an app path string already starts with the (non-root) base path. */
function hasBasePath(basePath: string, path: string): boolean {
  if (basePath === "/") return false
  const pathname = path.replace(/[?#].*$/su, "")
  return pathname === basePath || pathname.startsWith(`${basePath}/`)
}

/**
 * Resolves a navigation target string. One leading slash marks an app path:
 * it gets `basePath` in front unless it already starts with it. Only the path
 * is normalized; the query and hash stay as written. `//host` and `/\host`
 * are protocol-relative URLs, and anything else resolves against `base`.
 */
function resolveAppUrl(to: string, basePath: string, base: URL): URL {
  if (!/^\/(?![/\\])/u.test(to) || hasBasePath(basePath, to)) return new URL(to, base)
  const split = to.search(/[?#]/u)
  const path = split === -1 ? to : to.slice(0, split)
  const rest = split === -1 ? "" : to.slice(split)
  return new URL(`${joinBasePath(basePath, path)}${rest}`, base)
}

function joinBasePath(basePath: string, path: string): string {
  const normalizedPath = normalizeRoutePath(path)
  return basePath === "/" ? normalizedPath : `${basePath}${normalizedPath}`
}

function appendUrlParts(pathname: string, options: NaosHrefOptions | undefined): string {
  if (!options) return pathname
  const search = formatSearch(options.search)
  const hash = options.hash
    ? options.hash.startsWith("#")
      ? options.hash
      : `#${options.hash}`
    : ""
  return `${pathname}${search}${hash}`
}

function formatSearch(search: NaosHrefOptions["search"]): string {
  if (!search) return ""
  if (typeof search === "string") return search.startsWith("?") ? search : `?${search}`
  const params = search instanceof URLSearchParams ? search : objectToSearchParams(search)
  const serialized = params.toString()
  return serialized ? `?${serialized}` : ""
}

function objectToSearchParams(
  record: Record<string, string | number | boolean | null | undefined>,
): URLSearchParams {
  const params = new URLSearchParams()
  for (const [name, value] of Object.entries(record)) {
    if (value !== null && value !== undefined) params.set(name, String(value))
  }
  return params
}

/**
 * Fills `:name`, `:name?` and `:name*` params. An optional or wildcard param
 * that is missing (or empty) drops its segment, and a wildcard value keeps its
 * slashes.
 */
function interpolatePath(
  path: string,
  params: Readonly<Record<string, string | number | boolean | null | undefined>>,
): string {
  return path.replace(
    /(\/?):([A-Za-z0-9_]+)([?*]?)/gu,
    (_segment, slash: string, name: string, modifier: string) => {
      const value = Object.hasOwn(params, name) ? params[name] : undefined
      // An empty required value would leave "//" (a protocol-relative URL)
      // or point at the parent path, so it counts as missing.
      if (value === undefined || value === null || value === "") {
        if (modifier) return ""
        throw new Error(`Missing route param "${name}" for path "${path}".`)
      }
      // A wildcard value's leading slashes would make "//host" hrefs.
      const text = modifier === "*" ? String(value).replace(/^\/+/u, "") : String(value)
      if (modifier && text === "") return ""
      const segments = text.split("/")
      // Dot segments would be resolved away by URL parsing ("a/../b" is "b"),
      // so such a value stays one encoded segment.
      const encoded =
        modifier === "*" && !segments.some((segment) => segment === "." || segment === "..")
          ? segments.map(encodeURIComponent).join("/")
          : encodeURIComponent(text)
      // A lone dot segment can't be written in a path at all ("%2E" is one
      // too): the href would point at the parent instead.
      if (encoded === "." || encoded === "..") {
        throw new Error(`Route param "${name}" can't be "${encoded}" in path "${path}".`)
      }
      return `${slash}${encoded}`
    },
  )
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")
}

/**
 * Why `renderApp` didn't render a request, as the HTTP status to answer with:
 * `404` when no route matches the URL (or it is outside `basePath`), `403`
 * when a `canEnter` guard denies it, `302` when a guard redirects (see
 * `location`) and `405` for a request that isn't a GET.
 */
export type NaosRenderErrorStatus = 302 | 403 | 404 | 405

/** Thrown by `renderApp` for requests a server should answer with `status`. */
export class NaosRenderError extends Error {
  readonly status: NaosRenderErrorStatus
  /** The absolute URL a guard redirected to; set for status `302`. */
  readonly location: string | undefined

  constructor(status: NaosRenderErrorStatus, message: string, location?: string) {
    super(message)
    this.name = "NaosRenderError"
    this.status = status
    this.location = location
  }
}

// Counts the renderApp calls in progress. `@naos-ui/data` reads it (without a
// package dependency) to refuse its process-wide default cache meanwhile:
// concurrent server requests would share fetches and data through it.
const ACTIVE_RENDERS = Symbol.for("@naos-ui/router.activeRenders")

type RenderGlobals = { [ACTIVE_RENDERS]?: number }

/** Options for {@link renderApp}. */
export type NaosRenderAppOptions<Cache extends NaosSnapshotCache> = {
  /** The incoming request. Only `GET` is rendered. */
  request: Request
  /** Cache class; one fresh instance is created per request. */
  Cache: new () => Cache
  /** Build the route table around this request's cache. */
  routes(cache: Cache): readonly NaosRoute[]
  /** Render the matched route to HTML. */
  render(match: NaosRouteMatch, cache: Cache): string | Promise<string>
  /** Epoch milliseconds after which the client discards the snapshot as stale. */
  expiresAt: number
  /** Action result to expose as `actionData`, for a render after a POST. */
  actionData?: unknown
  /** The client router's `basePath`; URLs outside it are not found. */
  basePath?: string
  /**
   * Picks the cache entries the client needs, by normalized resource key.
   * Without it no resources are serialized: everything in the snapshot is
   * readable in the page source, including data that guards and loaders
   * fetched only to decide or compute something on the server.
   */
  dehydrate?(key: string, data: unknown): boolean
}

/** Result of {@link renderApp}. */
export type NaosRenderAppResult = {
  /** The rendered route HTML. */
  html: string
  /** Snapshot for `createRouter({ snapshot })`. */
  snapshot: NaosAppSnapshot
  /** The snapshot as JSON with `<` escaped, safe to inline in a `<script>`. */
  serializedSnapshot: string
}

/**
 * Render a single matched route with a fresh resource cache for this request.
 * Throws a `NaosRenderError` for requests to answer with another status.
 *
 * Supports one flat, tagged route per request. Only cache entries that
 * `dehydrate(key, data)` accepts are serialized into the snapshot.
 *
 * @example
 * ```ts
 * const { html, serializedSnapshot } = await renderApp({
 *   request,
 *   Cache: NaosResourceCache,
 *   routes: (cache) => createRoutes(cache),
 *   render: (match) => renderPage(match),
 *   expiresAt: Date.now() + 30_000,
 *   // Keys arrive normalized, for example '~["product","42"]'.
 *   dehydrate: (key) => key.startsWith('~["product",'),
 * })
 * ```
 */
export async function renderApp<Cache extends NaosSnapshotCache>(
  options: NaosRenderAppOptions<Cache>,
): Promise<NaosRenderAppResult> {
  const globals = globalThis as RenderGlobals
  globals[ACTIVE_RENDERS] = (globals[ACTIVE_RENDERS] ?? 0) + 1
  try {
    return await renderAppRequest(options)
  } finally {
    globals[ACTIVE_RENDERS] = (globals[ACTIVE_RENDERS] ?? 1) - 1
  }
}

async function renderAppRequest<Cache extends NaosSnapshotCache>(
  options: NaosRenderAppOptions<Cache>,
): Promise<NaosRenderAppResult> {
  if (options.request.method !== "GET")
    throw new NaosRenderError(405, "App rendering requires a GET request.")
  const cache = new options.Cache()
  const url = new URL(options.request.url)
  const basePath = normalizeBasePath(options.basePath ?? "/")
  const pathname = toInternalPath(url, basePath)
  const matched = pathname === null ? null : matchRoutesForRender(options.routes(cache), pathname)
  if (!matched) throw new NaosRenderError(404, `No route matches ${url.pathname}.`)
  if (matched.chain.length !== 1) throw new Error("App rendering requires one matching flat route.")
  const route = matched.route
  if (!route.tag) throw new Error("App rendering requires a tagged route.")
  const navigation: NaosNavigation = {
    id: 0,
    url,
    from: null,
    type: "load",
    signal: options.request.signal,
  }
  const match: NaosRouteMatch = {
    route,
    url,
    params: matched.params,
    search: url.searchParams,
    navigation,
  }
  // The same decisions as the client router's guards.
  const guard = await route.canEnter?.(match)
  if (guard === false)
    throw new NaosRenderError(403, "App rendering route guard did not allow the request.")
  if (typeof guard === "string" || guard instanceof URL) {
    throw new NaosRenderError(
      302,
      "App rendering route guard redirected the request.",
      resolveRenderRedirect(guard, basePath, url),
    )
  }
  let data: unknown
  if (route.load && route.loader) {
    const linked = createLinkedAbortController(navigation.signal)
    const loaderNavigation: NaosNavigation = { ...navigation, signal: linked.controller.signal }
    const loaderRequest = new Request(options.request, { signal: linked.controller.signal })
    const loadFn = route.load
    const loaderFn = route.loader
    // Start module load synchronously before loader so call-start order is
    // preserved while async network I/O overlaps.
    const loadPromise = new Promise((resolve) => resolve(loadFn(navigation))).catch(
      (error: unknown) => {
        linked.controller.abort(error)
        throw error
      },
    )
    const loaderPromise = new Promise((resolve) =>
      resolve(loaderFn({ ...match, navigation: loaderNavigation, request: loaderRequest })),
    )
    try {
      ;[, data] = await Promise.all([loadPromise, loaderPromise])
    } finally {
      linked.dispose()
    }
  } else {
    await route.load?.(navigation)
    data = await route.loader?.({ ...match, request: options.request })
  }
  const result = { ...match, data: data ?? null, actionData: options.actionData ?? null }
  const html = await options.render(result, cache)
  const dehydrate = options.dehydrate
  const snapshot: NaosAppSnapshot = {
    version: 1,
    url: url.href,
    route: route.path,
    expiresAt: options.expiresAt,
    data: data ?? null,
    actionData: options.actionData ?? null,
    resources: dehydrate ? cache.dehydrate().filter(([key, value]) => dehydrate(key, value)) : [],
  }
  const serializedSnapshot = serializeAppSnapshot(snapshot)
  return { html, snapshot, serializedSnapshot }
}

/**
 * Resolves a guard redirect like the client router: a root-relative path is
 * inside `basePath`. The query and hash stay as written, and a
 * protocol-relative URL keeps its host.
 */
function resolveRenderRedirect(to: string | URL, basePath: string, url: URL): string {
  if (to instanceof URL) return to.href
  return resolveAppUrl(to, basePath, url).href
}

/**
 * Serializes `snapshot` to script-safe JSON while validating JSON-safety in a
 * single pass (rejecting non-plain objects, `toJSON()` coercions, symbols,
 * non-finite numbers, sparse/extra-keyed arrays, undefined/functions/bigints,
 * and circular references).
 */
function serializeAppSnapshot(snapshot: NaosAppSnapshot): string {
  if (typeof snapshot.expiresAt !== "number" || !Number.isFinite(snapshot.expiresAt)) {
    throw new Error(NON_JSON_SNAPSHOT_ERROR)
  }
  try {
    const json = JSON.stringify(snapshot, function (key, value) {
      const raw = (this as Record<string, unknown>)[key]
      if (raw === null || typeof raw === "string" || typeof raw === "boolean") return value
      if (typeof raw === "number") {
        if (!Number.isFinite(raw)) throw new Error(NON_JSON_SNAPSHOT_ERROR)
        return value
      }
      if (typeof raw !== "object" || raw !== value) {
        throw new Error(NON_JSON_SNAPSHOT_ERROR)
      }
      if (Array.isArray(raw)) {
        if (Object.keys(raw).length !== raw.length) {
          throw new Error(NON_JSON_SNAPSHOT_ERROR)
        }
      } else {
        const prototype = Object.getPrototypeOf(raw)
        if (prototype !== Object.prototype && prototype !== null) {
          throw new Error(NON_JSON_SNAPSHOT_ERROR)
        }
      }
      if (Object.getOwnPropertySymbols(raw).length > 0) {
        throw new Error(NON_JSON_SNAPSHOT_ERROR)
      }
      return value
    })
    return json.replace(/</gu, "\\u003c")
  } catch {
    throw new Error(NON_JSON_SNAPSHOT_ERROR)
  }
}

function isJson(value: unknown, seen = new Set<object>()): boolean {
  if (value === null || typeof value === "string" || typeof value === "boolean") return true
  if (typeof value === "number") return Number.isFinite(value)
  if (typeof value !== "object" || seen.has(value)) return false
  const prototype = Object.getPrototypeOf(value)
  if (!Array.isArray(value) && prototype !== Object.prototype && prototype !== null) return false
  seen.add(value)
  const keys = Object.keys(value)
  const valid =
    Object.getOwnPropertySymbols(value).length === 0 &&
    (!Array.isArray(value) || keys.length === value.length) &&
    Object.values(value).every((entry) => isJson(entry, seen))
  seen.delete(value)
  return valid
}

function isAppSnapshotEnvelope(value: unknown): value is NaosAppSnapshot {
  return (
    isRecord(value) &&
    value.version === 1 &&
    typeof value.url === "string" &&
    typeof value.route === "string" &&
    typeof value.expiresAt === "number" &&
    Number.isFinite(value.expiresAt) &&
    "data" in value &&
    "actionData" in value &&
    Array.isArray(value.resources) &&
    value.resources.every(
      (entry: unknown) =>
        Array.isArray(entry) && entry.length === 2 && typeof entry[0] === "string",
    )
  )
}
