# Security of Bound Data

This page describes what Naos does with values you bind in JSX, prerender, or
pass to the router, and where you still have to validate input yourself. To
report a vulnerability, see [SECURITY.md](../SECURITY.md).

## Text

Dynamic text such as `{name}` is written to a DOM `Text` node (`node.data`).
The browser never parses it as HTML, so text bindings can't inject markup.
Static JSX text is HTML-escaped when the compiler builds a component's
template.

Naos has no `innerHTML` or `dangerouslySetInnerHTML` style API in the
authoring surface.

## Attributes and URLs

Dynamic attributes are set with `setAttribute(name, String(value))`. `null`
and `undefined` remove the attribute, and so does `false` except on `aria-*`
attributes, where it becomes `"false"`. JSX attributes named `on…` compile to
event listeners, never to inline-handler attributes.

Naos does **not** sanitize URLs. `href={url}`, `src={url}`, `action={url}` and
similar bindings pass the value through unchanged, including `javascript:` and
`data:` URLs. Validate untrusted URLs before binding them, for example by
parsing with `new URL()` and allowing only `https:` (and `http:` or `mailto:`
where you need them).

## Spread Attributes

JSX spreads (`<a {...attrs}>`) work on lowercase element tags, including
custom elements such as `<my-widget {...attrs}>`; the compiler rejects them on
PascalCase child components and control-flow elements. Because spread objects often carry outside
data, the runtime filters their keys:

- `onClick`-style keys (`on` plus an uppercase letter) add a listener only
  when the value is a function. Every other key starting with `on`, such as
  `onclick`, is skipped, so a string never becomes an inline event handler.
- `innerHTML`, `outerHTML`, `srcdoc`, `__proto__`, `constructor` and
  `prototype` are skipped with a console warning.
- Other keys become attributes. On native elements, only a short list of live
  properties such as `value` and `checked` is also assigned as a property. On
  custom elements, a key the element itself defines as a field or accessor,
  such as a Naos prop, is assigned as a property with the raw value instead.

[Compiler limitations](compiler-limitations.md#spread-attributes) has the full
rules. Spreads still don't check URL values, so the advice above applies to
`href` or `src` keys in a spread too. Prefer copying the keys you expect into
a new object over spreading an untrusted one. Declarative Shadow DOM
prerendering skips spreads entirely.

## Prerendered HTML

`renderDeclarativeShadowDom()` and `naos prerender` escape the
values they serialize:

- text content escapes `&`, `<` and `>`;
- attribute values escape the same characters plus `"`, and are always
  written in double quotes;
- event handlers, `ref` and `key` are never serialized, and rich
  (property-only) props are skipped.

Raw-text elements (`<style>`, `<script>` and the like) can't use entities, so
bound values there are written as they are, except that `</` before a letter
becomes `<\/` and `<!--` is escaped too (`\u003C!--` in `<script>`). A value
therefore can't end its element, or any element the HTML parser reads around
it. Component CSS is written into a `<style>` element the same way, so CSS
syntax such as `>` stays intact.

A `<form action={…}>` whose action the prerender can't read as a string
literal, such as a form action object, gets
`action="javascript:throw new Error('Naos form submitted before its action was ready')"`
(plus `method="post"` when you wrote no method), so a submit before the
element upgrades sends no field values anywhere. Under a Content Security
Policy that blocks inline script, the browser blocks that URL instead, with
the same result. See
[Actions](actions.md#before-the-element-upgrades).

## Server Rendering With the Router

`renderApp()` returns `serializedSnapshot`, which is
`JSON.stringify(snapshot)` with every `<` replaced by `\u003c`. Embed it as
the text of a `<script type="application/json">` element; a value containing
`</script>` can't close the element early. `renderApp()` rejects snapshots
that aren't plain JSON.

The `html` that `renderApp()` returns is whatever your `render()` callback
produced. The router doesn't escape it, so escape any value you interpolate
into that HTML yourself, and use the compiler to serialize component props.

The snapshot holds the loader's complete return value and only the cached
resources that the `dehydrate(key, data)` option accepts; without `dehydrate`
it holds none. Return a view model from loaders rather than full records, and
accept only the keys the client reads again. While `renderApp()` runs, using a
resource on the default cache throws, so requests can't share data through it.
Apply the same HTTP caching and privacy rules to the snapshot as to the page;
see [App rendering](app-rendering.md).

## Router Redirects and Metadata

- `redirect()` targets, `canEnter` redirects and `navigate()` arguments are
  resolved against the current URL (plain app paths get the `basePath` in
  front). Same-origin URLs under `basePath` stay in the app. Any other
  `http:` or `https:` URL is handed to the browser with `location.assign()`
  (or `location.replace()`), so a redirect can leave the site. Other
  schemes, such as `javascript:` and `data:`, are refused with an error and
  never run, and `router.submit()` only posts to the page's own origin.
  Validate redirect targets taken from user input, such as a `?next=`
  parameter, against your own routes or origin before navigating.
- That scheme check is the browser router's. `renderApp()` turns a
  `canEnter` redirect into a `NaosRenderError` with status 302 and the
  resolved URL as `location`, without checking its scheme or origin, so
  validate `location` before you send it as a `Location` header.
- Link and form interception only handles same-origin URLs under `basePath`;
  everything else stays with the browser.
- Route `meta` is applied with `document.title` and `setAttribute()` on new
  `<meta>` and `<link rel="canonical">` elements. The values aren't parsed as
  HTML, but they aren't validated either: don't put untrusted input in
  `canonical` or in the attribute names of `meta.tags`.
- Route `props` are assigned directly as element properties, and `attrs` are
  written with `setAttribute()` (`null` removes one). Unlike spreads, neither
  filters keys: `innerHTML`, `srcdoc` or `onclick` go through as given. Build
  both from keys you control, and validate URL values.

## Trusted Types

Some compiled components parse static HTML once with `template.innerHTML`:
every component built with the template DOM backend, and, with the default
imperative backend, every component with a static subtree of three or more
elements. Generated code passes that HTML to
`createTemplate()` as a tagged template literal without substitutions, and the
runtime rejects plain strings, so runtime data can't reach the parser this
way. Dynamic values fill holes later as text nodes or attributes.

On pages that enforce `require-trusted-types-for 'script'`, create an
application-owned policy with `verifyTemplateHtml` as its `createHTML` and
pass it to `configureTemplateHtmlPolicy()` before any such component
connects:

```ts
import { configureTemplateHtmlPolicy, verifyTemplateHtml } from "@naos-ui/runtime"

configureTemplateHtmlPolicy(
  trustedTypes.createPolicy("app-naos", { createHTML: verifyTemplateHtml }),
)
```

`verifyTemplateHtml` only accepts the HTML Naos is initializing at that moment,
so the policy can't be used as a general string-to-HTML conversion. Naos never
creates a policy itself. See
[Troubleshooting](troubleshooting.md#error-messages) for the errors you get
otherwise.
