# CLI

`@naos-ui/cli` publishes the `naos` binary. It is a thin command-line surface
over the same native compiler API used by `@naos-ui/vite`.

## Commands

```sh
naos compile <input> [--dom-backend auto|imperative|template] [-o output] [--dts] [--stdout] [--json] [--pretty]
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

`compile` transforms one `.wc.tsx` module and writes JavaScript. With `-o`, the
CLI also writes a sibling `.map` file when the compiler returns a source map.
The map's `file` and `sources` are relative to the output file, so committed or
deployed maps don't contain the build machine's absolute paths.
Without `-o`, compiled JavaScript is printed to stdout. `-o` and `--stdout`
can't be combined, and the CLI refuses an output path that would overwrite the
input module.
`--dts` also writes the element's type declarations next to `-o`
(`counter.js` gets `counter.d.ts`, `.mjs` gets `.d.mts`, `.cjs` gets
`.d.cts`): the element class with typed properties and events, and its
`HTMLElementTagNameMap` entry. It requires `-o`.
Use `--json` with `-o` to print a deterministic operation summary to stdout
while keeping generated JavaScript in files. `--pretty` pretty-prints that JSON
summary.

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

## Examples

```sh
naos compile src/counter.wc.tsx --dom-backend auto -o dist/counter.js
naos compile src/counter.wc.tsx -o dist/counter.js --json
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
