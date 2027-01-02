# CLI

`@naos-ui/cli` publishes the `naos` binary. It is a thin command-line surface
over the same native compiler API used by `@naos-ui/vite`.

## Commands

```sh
naos compile <input> [--dom-backend auto|imperative|template] [--mode development|production|auto] [-o output] [--dts] [--stdout] [--json] [--pretty]
naos compile <input...> --out-dir <dir> [--dom-backend auto|imperative|template] [--mode development|production|auto] [--dts] [--json] [--pretty]
naos prerender <input> [-o output] [--props json] [--stdout] [--json] [--pretty]
naos info [--json] [--pretty]
naos help [command]
naos --version
```

`naos <command> --help` and `naos help <command>` print the options of one
command. `naos --version` (or `-v`) prints the versions of the CLI, the
compiler wrapper, and the native compiler. When a command is called with a
missing input, an unknown option, or conflicting options, the CLI prints the
error followed by that command's usage and exits with status `1`.

`compile` transforms one `.wc.tsx` module and writes a plain JavaScript ES
module (see [Ship to a plain HTML page](#ship-to-a-plain-html-page)). With `-o`, the
CLI also writes a sibling `.map` file when the compiler returns a source map.
The map's `file` and `sources` are relative to the output file, so committed or
deployed maps don't contain the build machine's absolute paths.
Without `-o`, compiled JavaScript is printed to stdout. `-o` and `--stdout`
can't be combined, and the CLI refuses an output path that would overwrite the
input module.
`--dts` also writes the element's type declarations next to `-o`
(`counter.js` gets `counter.d.ts`, `.mjs` gets `.d.mts`, `.cjs` gets
`.d.cts`): the element class with typed properties and events, and its
`HTMLElementTagNameMap` entry, unless the component sets `define: false`. It
requires `-o` or `--out-dir`.
Use `--json` with `-o` or `--out-dir` to print a deterministic operation summary
to stdout while keeping generated JavaScript in files. `--pretty` pretty-prints
that JSON summary.

`--out-dir` compiles one or more modules in one run. Each output keeps its path
below the deepest folder all inputs share: `src/a/one.wc.tsx` and
`src/b/two.wc.tsx` become `a/one.js` and `b/two.js` in the output folder, each
with its source map. Two inputs that would write the same file are an error.
`--out-dir` can't be combined with `-o` or `--stdout`. With `--json`, the summary
has the `outDir` and a `files` array with one entry per module.

`--mode` decides whether the output contains the development checks, such as the
error for a hydration mismatch and the warning for duplicate list keys.
`development` keeps them, `production` leaves them out. `auto`, the default,
writes both and picks one at run time through `import.meta.env.DEV`, which a
bundler replaces.

`--dom-backend` controls how the compiler constructs client DOM. It defaults to
`imperative`, the established semantic reference. `template` requires a
parser-safe complete component shape and reports a diagnostic when that is not
available. `auto` compares both emitted modules and selects the template
candidate only when it is at least 5% smaller before minification; otherwise it
keeps the complete component on the imperative path.

`prerender` emits static host HTML with Declarative Shadow DOM by default.
`--props` must be a JSON object. CSS uses the same flat `?inline` import
convention as Vite, and the CLI resolves those CSS files before calling the
native prerender workflow. Only imports the compiler parses from the module
count, so commented-out imports are ignored. Relative specifiers resolve
against the importing file; package specifiers such as
`some-pkg/theme.css?inline` use Node's `require` resolution from the importing
file, including package `exports` (`require`/`default` conditions). Bundler
aliases such as `@/x.css` are not supported by the CLI.
Use `--json` with `-o` to print a deterministic prerender summary while writing
HTML to a file.

`info` prints Node platform metadata and native compiler version metadata as
JSON. It defaults to pretty-printed JSON; pass `--json` without `--pretty` for
compact JSON.

## Ship to a plain HTML page

`compile` writes a plain JavaScript ES module. The compiler erases the
TypeScript in copied handler, effect, and callback bodies (casts, generics,
non-null assertions) in place, so line numbers and the source map still match
the `.wc.tsx` file. It drops type-only imports the way TypeScript does.
TypeScript that needs code generation, such as `enum` or constructor parameter
properties, fails with `NAOS_UNSUPPORTED_SYNTAX`.

The module still imports packages by name, and a browser can't resolve a bare
specifier on its own. Generated code always imports
`@naos-ui/runtime/internal`, adds `@naos-ui/virtual` for `<For virtual>` and
`@naos-ui/motion` for `motion="flip"`, and keeps the component's own imports
(`@naos-ui/data`, primitives, local modules) as written. To load it in a page,
either:

- bundle it: a Vite library build with `@naos-ui/vite`, or any bundler with
  `@naos-ui/unplugin`, produces files a page can load directly; or
- map the names with an import map. Serve the runtime from the version that
  matches the compiler, because `@naos-ui/runtime/internal` is not a stable
  API across versions.

```html
<script type="importmap">
  {
    "imports": {
      "@naos-ui/runtime/internal": "/vendor/naos-runtime/internal.mjs"
    }
  }
</script>
<script type="module" src="/counter.js"></script>

<demo-counter label="Clicks"></demo-counter>
```

Here `/vendor/naos-runtime/` is a copy of `node_modules/@naos-ui/runtime/dist/`;
`internal.mjs` loads a sibling chunk by relative path. Map every other package
the module imports the same way. Local imports such as `./format.ts` stay as
written, so they need a bundler or a compiled `.js` file at that URL.

Compile such a module with `--mode production` before you ship it. In the
default `auto` mode it runs as in development, because nothing defines
`import.meta.env.DEV` in a plain page: a hydration mismatch throws instead of
falling back to a client render. In a bundle, `@naos-ui/vite` and
`@naos-ui/unplugin` take care of the mode.

## Examples

```sh
naos compile src/counter.wc.tsx --dom-backend auto -o dist/counter.js
naos compile src/counter.wc.tsx -o dist/counter.js --json
naos compile src/*.wc.tsx --out-dir dist --mode production --dts
naos prerender src/counter.wc.tsx --props '{"label":"Count"}' --stdout
naos info --pretty
```

## Diagnostics

Compiler failures are rendered from structured `diagnostics[]` entries:

```txt
counter.wc.tsx:4-12 error NAOS_UNSUPPORTED_SYNTAX: Unsupported JSX
hint: Use supported syntax.
```

See [Compiler diagnostics](compiler-diagnostics.md) for the current diagnostic
code catalog and compatibility expectations.

The CLI exits with status `1` when compilation or prerendering fails.
