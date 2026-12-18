# Troubleshooting

Use this page when a local Naos project fails before the demo or package build
is healthy.

## Native Compiler Does Not Load

Run:

```sh
naos info
```

Published installs should load the matching `@naos-ui/compiler-*` optional
package. Repository development uses the local native binding:

```sh
pnpm build:native
```

See [Native distribution](native-distribution.md) for package names, loader
order, supported platforms, and the `NAOS_NATIVE_BINDING_PATH` override.

## `.wc.tsx` File Is Not Transformed

Check that:

* the file extension is `.wc.tsx`;
* `@naos-ui/vite` is installed and `naos()` is in the Vite plugin list;
* the plugin `include` and `exclude` options still match the file;
* the file is imported by the app or by a build entry.

## Unsupported TSX Diagnostics

Naos intentionally accepts a narrow TSX subset. Common unsupported patterns are
fragments, multiple root elements, unkeyed `.map()` children, block-bodied
`.map()` callbacks, conditional JSX outside `<Show>`, spread attributes on
child components, rest props, nested lists inside list rows, and callback
expression returns such as `() => <button />`.

Use [Compiler limitations](compiler-limitations.md) as the source of truth for
accepted and rejected syntax.

## Tag Names And Package Errors

Naos derives every Custom Element tag from the nearest `package.json` that has
a `name`, plus the component's export name (ADR 0022). The prefix is
`naos.tagPrefix` when set, otherwise the package name with the leading `@`
dropped, a hyphen inserted where a lowercase letter or digit meets an uppercase
letter, separators
turned into single hyphens, and the result lowercased (`@acme/widgets` becomes
`acme-widgets`, `@Acme/designSystem` becomes `acme-design-system`).
`package.json` files without a `name` are skipped, so a nested
`{ "type": "module" }` manifest never sets the prefix. API callers can pass
`packageJsonPath` to `transformComponent()` or `renderDeclarativeShadowDom()`
to use a specific `package.json` instead of the nearest one. The export
name is kebab-cased and appended, and a leading copy of the prefix is not
repeated: with prefix `acme`, both `Button` and `AcmeButton` become
`<acme-button>`. File names and package versions never change a tag.

Common failures:

* `NAOS_PACKAGE_FILE_NOT_FOUND` or `NAOS_PACKAGE_NAME_INVALID`: the component
  has no named `package.json` above it. Add one, or set `name`.
* `NAOS_TAG_PREFIX_INVALID`: `naos.tagPrefix` (or the prefix derived from the
  package name) is not lowercase words separated by single hyphens, or starts
  with the reserved `xml`. Set an explicit prefix such as
  `"naos": { "tagPrefix": "acme" }`.
* `NAOS_MANIFEST_DUPLICATE_TAG`: two components in one build resolve to the
  same tag, for example two files that both export `Button`, or `Button` and
  `AcmeButton` under the prefix `acme`. Rename one of them.

See [Compiler diagnostics](compiler-diagnostics.md#package-and-manifest-codes)
for the full list.

## Declarative Shadow DOM Looks Empty

Declarative Shadow DOM is emitted only through explicit prerendering:

```sh
naos prerender src/counter.wc.tsx --props '{"label":"Static"}'
```

The normal Vite transform emits a client Custom Element module. The Vite plugin
emits a `naos-manifest.json` artifact so static site builds can discover Naos
components, but it never writes HTML. Call `renderDeclarativeShadowDom()` from
a build script to produce it (see
[Styling and DSD](styling-and-dsd.md#declarative-shadow-dom)).

If the HTML is there but text is missing, check where the text comes from. The
prerenderer evaluates static expressions only, so text produced by `computed()`
or effects stays empty until the element hydrates. The quickstart counter
renders `{text()}` from a `computed()`, so its prerendered button is empty;
render `{label}: {count()}` directly when the static HTML should show it.

## CSS Is Missing In Prerendered HTML

Public component CSS should use Vite `?inline` imports:

```tsx
import css from "./counter.wc.css?inline"

export const options = {
  styles: [css],
}
```

When calling `renderDeclarativeShadowDom()` directly, pass resolved CSS text via
`inlineStyles` keyed by local import name. The CLI resolves local `?inline` CSS
imports before prerendering.

## Local Verification

From the workspace root:

```sh
pnpm install
pnpm build:native
pnpm check-types
pnpm test
pnpm --filter @naos-ui/example-counter type-check
pnpm --filter @naos-ui/example-counter build
pnpm --filter @naos-ui/example-counter test
```

Use [MVP verification](mvp-verification.md) for the full health checklist.
