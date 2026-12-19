# Compiler Diagnostics

Naos compiler failures are exposed as structured `diagnostics[]` entries from
the native compiler API and rendered by the CLI and Vite plugin. Each diagnostic
has a stable `code`, `severity`, `message`, `filename`, optional `span`,
optional `loc`, and optional `hint`.

Source spans are part of the public diagnostic shape. AST-owned authoring
failures report spans for the precise offending node, and template/codegen
failures report the span of the nearest enclosing JSX element or list
expression. Module-level diagnostics (missing component, parse failures,
non-source inputs such as package metadata or an unknown `domBackend`) may
still report `span: null`. A few authoring checks also report `span: null`
today even though they point at source: fragment returns
(`NAOS_UNSUPPORTED_SYNTAX`) and component options
(`NAOS_UNSUPPORTED_COMPONENT_OPTIONS`). Those render without a code frame.

## Line And Column

When a diagnostic carries a `span`, the native boundary also resolves `loc`:

```ts
type NaosDiagnosticLocation = {
  startLine: number   // one-based
  startColumn: number // one-based, counted in Unicode scalar values
  endLine: number
  endColumn: number
}
```

The CLI renders spanned diagnostics as `filename:line:column`, and the Vite
plugin passes a structured `{ id, loc, frame }` error to Vite so the dev
overlay shows a clickable location with a code frame
(`formatNaosCodeFrame()` in `@naos-ui/compiler` renders the frame).

## Catalog

| Code | Meaning | Hint direction |
| --- | --- | --- |
| `NAOS_PARSE_MODULE_SOURCE` | OXC could not parse the module as TypeScript or TSX. | Fix TypeScript/TSX syntax before Naos analysis runs. |
| `NAOS_COMPONENT_NOT_FOUND` | The module did not export a supported PascalCase function component. | Export a PascalCase function component declaration; arrow functions and `export const` components are not supported. |
| `NAOS_COMPONENT_TEMPLATE_REQUIRED` | A supported function component did not return a TSX template. | Return a parenthesized TSX template from the component. |
| `NAOS_REMOVED_AUTHORING_API` | Removed v0.1 APIs such as `component()`, `signal()`, `prop()`, or `useHost()` were used. | Use the v0.1 function component authoring API. |
| `NAOS_UNSUPPORTED_COMPONENT_OPTIONS` | Component options include an unsupported field or a nonliteral registration or focus option. | Use `styles` and the optional boolean literals `define` and `delegatesFocus`. |
| `NAOS_UNSUPPORTED_FUNCTION_PROPS` | Function props were not one destructured object of plain bindings: a `props` identifier, rest props, nested or computed keys, a prop name that is not an ASCII identifier, or extra parameters. | Declare explicit destructured props with defaults. |
| `NAOS_PROP_TYPE_MISMATCH` | A prop's TypeScript annotation and its default literal disagree (for example `count: number` defaulted to a string). | Align the annotation and the default literal; string, boolean, and number reflect to attributes while other types stay property-only. |
| `NAOS_PROP_NAME_CONFLICT` | A prop is named like an `HTMLElement` member whose DOM type doesn't accept the prop's type (a number `id`, a string `style`, a method such as `addEventListener`). | Rename the prop (for example `itemId` instead of `id`), or give it a type the HTMLElement member accepts. |
| `NAOS_UNSUPPORTED_COMPUTED_CALLBACK` | `computed()` did not use the supported arrow-expression callback form. | Check the v0.1 authoring limitations. |
| `NAOS_UNSUPPORTED_EFFECT_CALLBACK` | `effect()` did not use the supported arrow callback shape. | Check the v0.1 authoring limitations. |
| `NAOS_UNSUPPORTED_SETUP_STATEMENT` | A component setup statement would not be kept in the generated element: a helper function or arrow, a plain `const`, a `let` that is not an element ref, destructuring, React hooks, a bare expression, an `if`/early return, or a second `return`. | Keep `state()`, `computed()`, `event()`, `formControl()`, `effect()`, `inspect()`, lifecycle callbacks, `let el = null` element refs, and one JSX return; inline handlers in JSX attributes. |
| `NAOS_UNSUPPORTED_FACTORY_RENDER` | A component returned a JSX-producing render callback such as `return () => <button />`. | Return a single JSX template from the component setup function. |
| `NAOS_UNSUPPORTED_LIST_RENDERER` | A list expression did not match the supported `<For>`, `<Index>`, or keyed `.map()` shape. | Return one JSX element from a simple arrow callback, and include a root `key` for item-keyed lists. |
| `NAOS_UNSUPPORTED_CONDITIONAL_JSX` | Conditional JSX was authored outside the explicit control-flow primitive. | Use `<Show when={...} fallback={...}>` or `<Switch>/<Match>`. |
| `NAOS_UNSUPPORTED_SHOW_FALLBACK` | `<Show fallback>` was present without a value. | Provide a static, expression, or JSX fallback value. |
| `NAOS_UNSUPPORTED_SWITCH_MATCH` | `<Switch>` / `<Match>` did not match the static first-match-wins shape. | Use direct static `<Match when={...}>` children and one optional trailing default `<Match>`. |
| `NAOS_UNSUPPORTED_EVENT_HANDLER` | An event attribute used an unsupported handler: the removed `on(eventName, handler)` form, an empty or unbraced value, a spread argument, or `on()` without a handler. | Use a bare handler or `on(handler, options?)`; the JSX attribute supplies the event name. |
| `NAOS_INVALID_DOM_BACKEND` | The `domBackend` option was not `auto`, `imperative`, or `template`. | Pass one of the three supported backend names. |
| `NAOS_TEMPLATE_BACKEND_INELIGIBLE` | `domBackend: "template"` was forced for a component the template backend cannot build yet, such as one with control flow, dynamic lists, or parser-sensitive HTML. | Use `domBackend: "auto"` (which falls back per component) or `"imperative"`. |
| `NAOS_INVALID_PACKAGE_CONTEXT` | The native compiler received an empty package name, a component name that yields no valid tag, or an invalid or reserved tag prefix. | Pass a package name and a valid package-derived tag prefix. The Node wrapper validates `package.json` first, so this usually shows up only when calling the native binding directly. |
| `NAOS_TEMPLATE_PARSE` | Reserved legacy code from the removed template source parser; no new compiler path emits it. | Check the v0.1 authoring limitations. |
| `NAOS_DSD_INPUT` | Declarative Shadow DOM props or inline styles were not valid JSON objects. | Pass JSON objects for DSD props and inline styles. |
| `NAOS_UNSUPPORTED_SYNTAX` | A syntax boundary is unsupported but not yet assigned a narrower catalog code. | Check the v0.1 authoring limitations. |
| `NAOS_INTERNAL_PATTERN` | A compiler-internal pattern failed. | Report this as an Naos compiler bug. |

### Package And Manifest Codes

The Node wrapper in `@naos-ui/compiler` resolves the owning `package.json`
before every transform and builds the Vite manifest. Those steps report these
codes, with the `package.json` (or component) path as `filename` and no span:

| Code | Meaning | Hint direction |
| --- | --- | --- |
| `NAOS_PACKAGE_FILE_NOT_FOUND` | No `package.json` with a `name` was found above the component. | Add a `package.json` to the owning package, or pass `packageJsonPath` for virtual sources. |
| `NAOS_PACKAGE_FILE_INVALID` | The `package.json` could not be read or is not valid JSON. | Fix the JSON syntax and make sure the file is readable. |
| `NAOS_PACKAGE_NAME_INVALID` | `package.json` has no non-empty string `name`. | Set `name` to the stable package identity that owns the components. |
| `NAOS_PACKAGE_VERSION_INVALID` | `package.json` has a `version` that is not a string. | Use a semantic version string, or omit `version` for a private app. |
| `NAOS_PACKAGE_CONFIG_INVALID` | The `naos` field in `package.json` is not an object. | Use an object such as `{ "naos": { "tagPrefix": "acme" } }`. |
| `NAOS_TAG_PREFIX_INVALID` | `naos.tagPrefix` is not a string, or the resolved prefix (configured or derived from the package name) is invalid or reserved. | Use lowercase words separated by single hyphens; prefixes starting with `xml` are reserved. |
| `NAOS_MANIFEST_DUPLICATE_TAG` | Two components in one build resolve to the same tag. | Rename one component or choose a prefix that produces unique tags. |
| `NAOS_MANIFEST_MIXED_PACKAGE_CONTEXT` | One manifest received components from different `package.json` roots. | Emit one manifest per package root. |

See [Troubleshooting](troubleshooting.md#tag-names-and-package-errors) for how
tags are derived.

Every code that authored source can trigger is regression-guarded by a
rejected conformance fixture; spanned fixtures also pin the offending source
range and its resolved line/column. `NAOS_TEMPLATE_PARSE` and
`NAOS_INTERNAL_PATTERN` are not reachable from parseable source today;
`NAOS_DSD_INPUT`, `NAOS_TEMPLATE_BACKEND_INELIGIBLE`, and
`NAOS_INVALID_PACKAGE_CONTEXT` are covered through API-input tests instead of
source fixtures. `NAOS_INVALID_DOM_BACKEND` has no rejection test yet. A repository test
checks that every code the compiler sources emit is listed on this page.

## Compatibility

Callers should switch on `code` for control flow and render `message` plus
`hint` for humans. The `message` text may become more specific over time, but a
cataloged `code` should remain stable for the represented boundary.
