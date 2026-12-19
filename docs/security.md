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

JSX spreads (`<a {...attrs}>`) work on native elements only; the compiler
rejects them on component elements. At runtime each key of the spread object
is applied like this:

- Keys matching `on` + uppercase letter (`onClick`) become event listeners when
  the value is a function. Other values are ignored.
- `style` is applied as a style object.
- Every other key is set as an attribute with `String(value)` (`className` and
  `htmlFor` become `class` and `for`). A lowercase key such as `onclick`
  becomes an inline event-handler attribute.
- When the key also names a property of the element (other than `aria-*` and
  `data-*`), the value is assigned to that property too. A key named
  `innerHTML` therefore parses its value as HTML.

**Never spread an object that contains untrusted keys.** Copy the keys you
expect into a new object instead. Declarative Shadow DOM prerendering skips
spreads entirely.

## Prerendered HTML

`renderDeclarativeShadowDom()` and `naos prerender` escape the
values they serialize:

- text content escapes `&`, `<` and `>`;
- attribute values escape the same characters plus `"`, and are always
  written in double quotes;
- event handlers, `ref` and `key` are never serialized, and rich
  (property-only) props are skipped.

Component CSS is written into a `<style>` element with the same text escaping.

## Server Rendering With the Router

`renderApp()` returns `serializedSnapshot`, which is
`JSON.stringify(snapshot)` with every `<` replaced by `\u003c`. Embed it as
the text of a `<script type="application/json">` element; a value containing
`</script>` can't close the element early. `renderApp()` rejects snapshots
that aren't plain JSON.

The `html` that `renderApp()` returns is whatever your `render()` callback
produced. The router doesn't escape it, so escape any value you interpolate
into that HTML yourself, and use the compiler to serialize component props.

The snapshot contains the same data as the rendered page. Apply the same HTTP
caching and privacy rules to it; see [App rendering](app-rendering.md).

## Router Redirects and Metadata

- `redirect()` targets, `canEnter` redirects and `navigate()` arguments are
  resolved with `new URL(to, location.href)`. The router doesn't check their
  scheme or origin. It changes the URL only through
  `history.pushState()`/`replaceState()`, never by assigning `location`, so
  the browser refuses cross-origin targets and a `javascript:` URL is never
  run. It still follows any same-origin path, so validate redirect targets
  taken from user input, such as a `?next=` parameter, against your own
  routes.
- Link and form interception only handles same-origin URLs under `basePath`;
  everything else stays with the browser.
- Route `meta` is applied with `document.title` and `setAttribute()` on new
  `<meta>` and `<link rel="canonical">` elements. The values aren't parsed as
  HTML, but they aren't validated either: don't put untrusted input in
  `canonical` or in the attribute names of `meta.tags`.
- Route `props` are assigned as element properties and `attrs` with
  `setAttribute()`, with the same rules as component bindings.

## Trusted Types

Components compiled with the template DOM backend parse their static template
once with `template.innerHTML`. The template comes from the compiler, and
dynamic values fill holes later as text nodes or attributes. On pages that
enforce `require-trusted-types-for 'script'`, pass an application-owned
policy to `configureTemplateHtmlPolicy()` from `@naos-ui/runtime` before any
such component connects. Naos never creates a policy itself. See
[Troubleshooting](troubleshooting.md#error-messages) for the error you get
without one.
