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
order, supported platforms, and the `NAOS_NATIVE_BINDING_PATH` override. The
exact loader errors are listed under
[Error messages](#error-messages) below.

## `.wc.tsx` File Is Not Transformed

Check that:

* the file extension is `.wc.tsx`;
* `@naos-ui/vite` is installed and `naos()` is in the Vite plugin list;
* the plugin `include` and `exclude` options still match the file;
* the file is imported by the app or by a build entry.

An untransformed file fails at runtime with
`Naos state() can only be used in source files transformed by the Naos
compiler.` (or the same message for another authoring API). See
[Error messages](#error-messages).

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

```ts
import { type ComponentOptions } from "@naos-ui/core"
import css from "./counter.wc.css?inline"

export const options = {
  styles: [css],
} satisfies ComponentOptions
```

When calling `renderDeclarativeShadowDom()` directly, pass resolved CSS text via
`inlineStyles` keyed by local import name. The CLI resolves local `?inline` CSS
imports before prerendering.

## Error Messages

Each entry quotes the message as Naos prints it, so searching for the text
finds it here. `…` marks a part that varies.

### `Naos state() can only be used in source files transformed by the Naos compiler.`

The same message appears with `computed()`, `effect()`, `event()`, `host()`,
`on()`, `onConnected()`, `onDisconnected()` and the other authoring APIs from
`@naos-ui/core`. They are stubs that only the compiler replaces, so the module
ran untransformed.

Common causes:

* the file isn't named `.wc.tsx`, or a custom `include` doesn't match it;
* the file sits under `node_modules`, which the Vite plugin and
  `@naos-ui/unplugin` exclude by default;
* the code runs under a tool without the `naos()` plugin, for example a
  `vitest.config.ts` without it, and calls the component function directly.
  Importing an untransformed component only leaves its tag unregistered (see
  [Testing components](testing.md));
* the code imports the authoring API from a plain `.ts` helper module.

Fix the file name or the `include`/`exclude` options, add `naos()` to the
config that runs the code, or move authoring calls into the component file.

### `Naos hydration mismatch for <…>: …`

Thrown in development when a component hydrates Declarative Shadow DOM that
doesn't match its compiled template. The reason names the marker:
`missing [data-naos-node="…"]`, `missing [data-naos-text="…"]`,
`expected text for [data-naos-text="…"]`, or
`expected one text child in <…>` for a text-only element such as
`<textarea>` or `<style>`.

Common causes are prerendered HTML built from an older version of the
component or with another compiler version, HTML that something rewrote
between prerender and hydration (a minifier, a CMS, or a script that edits the
shadow root), or prerendering with props whose markup differs from what the
client renders. The prerender only marks the nodes the client reads after
mount, so HTML and client code from different compiler versions can disagree
about which nodes carry a marker.

Rebuild the prerendered HTML with the same component build that the page
loads. Production builds don't throw: they discard the shadow root content and
mount the component again. See
[Styling and DSD](styling-and-dsd.md#hydration-markers).

### `naos-ui: <…> is already registered by …@… (attempted: …@…). Running two versions of the same package on one page is not supported; the first registration wins.`

A console warning, not an error. Two different versions (or two copies) of a
package defined the same tag, and the browser kept the first definition. Naos
logs this once per page, for the first conflict.

Deduplicate the package so the page loads one version, for example with your
package manager's `dedupe` command or an override. See
[Authoring](authoring.md#function-components) for how tags and registration
work.

### `Naos: effect update loop stopped`

Reported through the host's `naos-error` event and the platform
`reportError()` (so it shows up in the console as an uncaught error) when
an `effect()` keeps scheduling another update: more than 100 update turns in a
row each left a new one queued. The usual cause is an effect that writes state
it also reads, such as `effect(() => count.set(count() + 1))`, or a loop
through `host().queueTask()`. Naos stops scheduling instead of freezing the
page; the state that changed stays marked and renders with the next update.

Make the write conditional, so it stops once the value is settled, or derive
the value with `computed()` instead of writing it from an effect. See
[Runtime errors](authoring.md#runtime-errors).

### `Naos form submitted before its action was ready`

An uncaught error in the console when someone submits a prerendered
`<form action={…}>` before its component upgraded, for example while its
script is still loading. The prerender gives such forms a guard
`javascript:` action so a native submit sends nothing; this message is that
guard firing. On a page whose Content Security Policy blocks inline script,
the browser reports a blocked `javascript:` URL instead. Either way, no data
was sent.

Load the component module earlier, or give the form a string action with
`method="post"` and a server endpoint if it has to work before the upgrade.
See
[Actions: Before the element upgrades](actions.md#before-the-element-upgrades).

### `Naos could not initialize a template. If this application enforces Trusted Types, call configureTemplateHtmlPolicy() with an application-owned policy that uses verifyTemplateHtml before connecting template-backend components.`

A component compiled with the template DOM backend couldn't parse its static
template, usually because the page enforces
`require-trusted-types-for 'script'` and no policy is configured. Naos never
creates a Trusted Types policy itself. Create one with `verifyTemplateHtml` as
its `createHTML` and pass it to `configureTemplateHtmlPolicy()` from
`@naos-ui/runtime` before any such component connects; see
[Security](security.md#trusted-types). The original error is attached as
`cause`.

### `Naos template policies only accept HTML that Naos is initializing for a compiled component.`

`verifyTemplateHtml` was called outside a Naos template initialization, for
example because the same Trusted Types policy is used for other HTML. Give
that other code its own policy.

### `createTemplate() only accepts a tagged template literal without substitutions. Recompile the component with the current Naos compiler.`

The component was compiled with an older compiler than the
`@naos-ui/runtime` the page loads. Rebuild it with matching `@naos-ui/*`
versions.

### `No Naos native compiler package is available for …`

`@naos-ui/compiler` has no native package for this platform and architecture
(and, on Linux, C library), and the WebAssembly fallback didn't load either.
The message lists the supported packages.

Install `@naos-ui/compiler-wasm` for a slower but portable compiler, or run on
a supported platform. See [Native distribution](native-distribution.md).

### `Failed to load Naos native compiler binding for …`

The platform is supported, but its `@naos-ui/compiler-*` package, the
workspace binding, and the WebAssembly fallback all failed to load. The
message lists every attempt and the original load errors.

Common causes:

* optional dependencies were skipped (`npm install --omit=optional`,
  `--no-optional`, or a package manager configured to ignore them);
* the lockfile or `node_modules` came from another operating system or CPU
  architecture, for example a macOS lockfile installed in a Linux container,
  so the matching platform package was never installed;
* on Linux, the C library couldn't be detected; the message then names both
  the glibc and the musl target, and the package for this system is missing.

Reinstall with optional dependencies on the machine that runs the build, then
run `naos info`, which prints the platform and compiler metadata once a
binding loads. In this repository, run
`pnpm build:native` (or `pnpm fetch:native`). `NAOS_NATIVE_BINDING_PATH`
points the loader at a specific `.node` file for debugging.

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

See [CONTRIBUTING.md](../CONTRIBUTING.md#command-vocabulary) for the full set of
checks CI runs, including `pnpm check` and `pnpm lint`.
