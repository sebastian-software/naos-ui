# Compiler Diagnostics

Naos compiler failures are exposed as structured `diagnostics[]` entries from
the native compiler API and rendered by the CLI and Vite plugin. Each diagnostic
has a stable `code`, `severity`, `message`, `filename`, optional `span`,
optional `loc`, optional `hint`, and a `docsUrl` that links to the code's row
in the catalog below (`#` plus the lowercased code, for example
`compiler-diagnostics.md#naos_unsupported_syntax`). The CLI, the Vite and
unplugin errors, and the playground print that link.

Source spans are part of the public diagnostic shape. AST-owned authoring
failures report spans for the precise offending node, and template/codegen
failures report the span of the nearest enclosing JSX element or list
expression. JSX inside an expression child (conditional JSX, for example)
reports the expression itself. Parse failures report one
`NAOS_PARSE_MODULE_SOURCE` diagnostic per parser error, each with the parser's
span and help text. Module-level diagnostics (missing component, non-source
inputs such as package metadata or an unknown `domBackend`) may still report
`span: null`. Component options (`NAOS_UNSUPPORTED_COMPONENT_OPTIONS`) also
report `span: null` today even though they point at source. Those render
without a code frame.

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
| `NAOS_PARSE_MODULE_SOURCE` <a name="naos_parse_module_source"></a> | OXC could not parse the module as TypeScript or TSX. | Fix TypeScript/TSX syntax before Naos analysis runs. |
| `NAOS_COMPONENT_NOT_FOUND` <a name="naos_component_not_found"></a> | The module did not export a supported PascalCase function component. | Export a PascalCase function component declaration; arrow functions and `export const` components are not supported. |
| `NAOS_COMPONENT_TEMPLATE_REQUIRED` <a name="naos_component_template_required"></a> | A supported function component did not return a TSX template. | Return a parenthesized TSX template from the component. |
| `NAOS_INVALID_COMPONENT_NAME` <a name="naos_invalid_component_name"></a> | The component name derives a tag name that is not a valid custom element name, for example `Foo$Bar` gives `acme-foo$bar`, so `customElements.define()` would throw when the module loads. | Name the component with ASCII letters and digits, for example `FooBar`. |
| `NAOS_REMOVED_AUTHORING_API` <a name="naos_removed_authoring_api"></a> | Removed legacy authoring APIs such as `component()`, `signal()`, `prop()`, or `useHost()` were used. | Export a PascalCase function component and use `state()`, `computed()`, and `event()` from `@naos-ui/core`. See [compiler limitations](compiler-limitations.md#supported-shape). |
| `NAOS_UNSUPPORTED_COMPONENT_OPTIONS` <a name="naos_unsupported_component_options"></a> | Component options include an unsupported field or a nonliteral registration, focus, or `reflect` option. | Use `styles` and the optional static `define`, `delegatesFocus`, and `reflect` options. |
| `NAOS_INVALID_REFLECT_PROP` <a name="naos_invalid_reflect_prop"></a> | `options.reflect` names a prop the component does not declare, or a rich (non-primitive) prop that cannot reflect to an HTML attribute. | List only declared string, boolean, or number prop names in `options.reflect`, or pass a boolean literal. |
| `NAOS_UNSUPPORTED_FUNCTION_PROPS` <a name="naos_unsupported_function_props"></a> | Function props were not one destructured object of plain bindings: a `props` identifier, rest props, nested or computed keys, a prop name that is not an ASCII identifier, or extra parameters. | Declare explicit destructured props with defaults. |
| `NAOS_PROP_TYPE_MISMATCH` <a name="naos_prop_type_mismatch"></a> | A prop's TypeScript annotation and its default literal disagree (for example `count: number` defaulted to a string). | Align the annotation and the default literal; string, boolean, and number props observe HTML attributes while other types stay property-only. |
| `NAOS_PROP_NAME_CONFLICT` <a name="naos_prop_name_conflict"></a> | A prop is named like an `HTMLElement` member whose DOM type doesn't accept the prop's type (a number `id`, a string `style`, a method such as `addEventListener`), like a member of the generated element class (`constructor` or a custom element callback such as `connectedCallback`), or, on a `formControl()` component, like its form API (`form`, `validity`, `checkValidity`, ...). | Rename the prop (for example `itemId` instead of `id`), or give it a type the HTMLElement member accepts. |
| `NAOS_RESERVED_NAME` <a name="naos_reserved_name"></a> | A variable, function, parameter, or import has a name that starts with `__naos`. Generated code uses that prefix for its own helpers and locals. Strings, object properties, and exported names can still contain it. | Rename it, for example by dropping the prefix. |
| `NAOS_UNSUPPORTED_COMPUTED_CALLBACK` <a name="naos_unsupported_computed_callback"></a> | `computed()` did not use the supported arrow-expression callback form. | Pass a synchronous arrow with no parameters and an expression body, for example `computed(() => count() * 2)`. |
| `NAOS_UNSUPPORTED_EFFECT_CALLBACK` <a name="naos_unsupported_effect_callback"></a> | `effect()` did not use the supported arrow callback shape. | Pass an arrow function with no parameters, for example `effect(() => { ... })`. |
| `NAOS_UNSUPPORTED_SETUP_STATEMENT` <a name="naos_unsupported_setup_statement"></a> | A component setup statement would not be kept in the generated element: a helper function or arrow, a plain `const`, a `let` that is not the ref of an element or a virtual `<For>`, destructuring, React hooks, a bare expression, an `if`/early return, a second `formControl()`, or a second `return`. The same code reports `state()`, `effect()` and the other setup helpers in a callback, in the template or in another call, and code that assigns a ref variable, which only the compiler may do. | Keep `state()`, `computed()`, `event()`, `formControl()`, `effect()`, `inspect()`, lifecycle callbacks, `let el = null` refs, and one JSX return; inline handlers in JSX attributes. |
| `NAOS_UNSUPPORTED_FACTORY_RENDER` <a name="naos_unsupported_factory_render"></a> | A component returned a JSX-producing render callback such as `return () => <button />`. | Return a single JSX template from the component setup function. |
| `NAOS_UNSUPPORTED_LIST_RENDERER` <a name="naos_unsupported_list_renderer"></a> | A list expression did not match the supported `<For>`, `<Index>`, or keyed `.map()` shape, or a virtual `<For>` has an option or a container that the compiler can't use. | Return one JSX element from a simple arrow callback, and include a root `key` for item-keyed lists. For `virtual`, see [compiler limitations](compiler-limitations.md#template-support). |
| `NAOS_UNSUPPORTED_CONDITIONAL_JSX` <a name="naos_unsupported_conditional_jsx"></a> | Conditional JSX was authored outside the explicit control-flow primitive. | Use `<Show when={...} fallback={...}>` or `<Switch>/<Match>`; see [compiler limitations](compiler-limitations.md#template-support). |
| `NAOS_UNSUPPORTED_SHOW_FALLBACK` <a name="naos_unsupported_show_fallback"></a> | `<Show fallback>` was present without a value. | Provide a static, expression, or JSX fallback value. |
| `NAOS_UNSUPPORTED_SWITCH_MATCH` <a name="naos_unsupported_switch_match"></a> | `<Switch>` / `<Match>` did not match the static first-match-wins shape. | Use direct static `<Match when={...}>` children and one optional trailing default `<Match>`. |
| `NAOS_UNSUPPORTED_EVENT_HANDLER` <a name="naos_unsupported_event_handler"></a> | An event attribute used an unsupported handler: the removed `on(eventName, handler)` form, an empty or unbraced value, a spread argument, or `on()` without a handler. | Use a bare handler or `on(handler, options?)`; the JSX attribute supplies the event name. |
| `NAOS_INVALID_DOM_BACKEND` <a name="naos_invalid_dom_backend"></a> | The `domBackend` option was not `auto`, `imperative`, or `template`. | Pass one of the three supported backend names. |
| `NAOS_TEMPLATE_BACKEND_INELIGIBLE` <a name="naos_template_backend_ineligible"></a> | `domBackend: "template"` was forced for a component the template backend cannot build yet, such as one with control flow, dynamic lists, or parser-sensitive HTML. | Use `domBackend: "auto"` (which falls back per component) or `"imperative"`. |
| `NAOS_INVALID_PACKAGE_CONTEXT` <a name="naos_invalid_package_context"></a> | The native compiler received an empty package name, a component name that yields no valid tag, or an invalid or reserved tag prefix. | Pass a package name and a valid package-derived tag prefix. The Node wrapper validates `package.json` first, so this usually shows up only when calling the native binding directly. |
| `NAOS_TEMPLATE_PARSE` <a name="naos_template_parse"></a> | Reserved legacy code from the removed template source parser; no new compiler path emits it. | Recompile with the current compiler; see [compiler limitations](compiler-limitations.md#template-support). |
| `NAOS_DSD_INPUT` <a name="naos_dsd_input"></a> | Declarative Shadow DOM props or inline styles were not valid JSON objects. | Pass JSON objects for DSD props and inline styles. |
| `NAOS_UNSUPPORTED_SYNTAX` <a name="naos_unsupported_syntax"></a> | A syntax boundary is unsupported but not yet assigned a narrower catalog code. | Rewrite the code with a supported pattern from [compiler limitations](compiler-limitations.md#unsupported-patterns). A component must return a single root element, not a fragment. |
| `NAOS_INTERNAL_PATTERN` <a name="naos_internal_pattern"></a> | A compiler-internal pattern failed. | Report this as an Naos compiler bug. |
| `NAOS_NESTING_TOO_DEEP` <a name="naos_nesting_too_deep"></a> | Markup or expressions nest more than 1000 syntax-tree levels deep. The compiler recurses once per level, so it rejects deeper input instead of overflowing the stack. | Split deeply nested markup or expressions into smaller components or helper values. |
| `NAOS_WASM_TRAP` <a name="naos_wasm_trap"></a> | The WebAssembly compiler (`@naos-ui/compiler-wasm` or the playground) trapped, usually because the parser ran out of host stack on extremely deep nesting. The instance is reset, and the next compile works. | Reduce the nesting depth; the native compiler reports such input as `NAOS_NESTING_TOO_DEEP`. |
| `NAOS_INTERNAL_ERROR` <a name="naos_internal_error"></a> | The native compiler panicked. The Node binding catches the panic and reports it instead of exiting the process. | Report this as a Naos compiler bug, with the source file that triggers it. |

### Package And Manifest Codes

The Node wrapper in `@naos-ui/compiler` resolves the owning `package.json`
before every transform and builds the Vite manifest. Those steps report these
codes, with the `package.json` (or component) path as `filename` and no span:

| Code | Meaning | Hint direction |
| --- | --- | --- |
| `NAOS_PACKAGE_FILE_NOT_FOUND` <a name="naos_package_file_not_found"></a> | No `package.json` with a `name` was found above the component. | Add a `package.json` to the owning package, or pass `packageJsonPath` for virtual sources. |
| `NAOS_PACKAGE_FILE_INVALID` <a name="naos_package_file_invalid"></a> | The `package.json` could not be read or is not valid JSON. | Fix the JSON syntax and make sure the file is readable. |
| `NAOS_PACKAGE_NAME_INVALID` <a name="naos_package_name_invalid"></a> | `package.json` has no non-empty string `name`. | Set `name` to the stable package identity that owns the components. |
| `NAOS_PACKAGE_VERSION_INVALID` <a name="naos_package_version_invalid"></a> | `package.json` has a `version` that is not a string. | Use a semantic version string, or omit `version` for a private app. |
| `NAOS_PACKAGE_CONFIG_INVALID` <a name="naos_package_config_invalid"></a> | The `naos` field in `package.json` is not an object. | Use an object such as `{ "naos": { "tagPrefix": "acme" } }`. |
| `NAOS_TAG_PREFIX_INVALID` <a name="naos_tag_prefix_invalid"></a> | `naos.tagPrefix` is not a string, or the resolved prefix (configured or derived from the package name) is invalid or reserved. | Use lowercase words separated by single hyphens; prefixes starting with `xml` are reserved. |
| `NAOS_MANIFEST_DUPLICATE_TAG` <a name="naos_manifest_duplicate_tag"></a> | Two components in one build resolve to the same tag. | Rename one component or choose a prefix that produces unique tags. |
| `NAOS_MANIFEST_MIXED_PACKAGE_CONTEXT` <a name="naos_manifest_mixed_package_context"></a> | One manifest received components from different `package.json` roots. | Emit one manifest per package root. |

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
