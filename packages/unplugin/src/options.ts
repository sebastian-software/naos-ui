import type { CompileMode, DomBackend } from "@naos-ui/compiler"

/** Options of the Naos plugin. */
export type NaosUnpluginOptions = {
  /** DOM backend forwarded to each component transform. Defaults to `imperative`. */
  readonly domBackend?: DomBackend
  /** Files transformed as Naos components. Defaults to `\.wc\.tsx$`. */
  readonly include?: RegExp
  /** Files never transformed. Defaults to `node_modules`. */
  readonly exclude?: RegExp
  /**
   * Compilation mode forwarded to the compiler: `"development"`,
   * `"production"`, or `"auto"`.
   *
   * Defaults to `"auto"` under Vite and tsdown, so the app that uses the
   * component decides through `import.meta.env.DEV`. Under Rolldown and
   * Rollup it's `"production"` when `process.env.NODE_ENV === "production"`
   * and `"development"` otherwise.
   */
  readonly mode?: CompileMode
  /**
   * Shorthand for `mode: "development"` (`true`) or `mode: "production"`
   * (`false`). Ignored when `mode` is set explicitly.
   */
  readonly dev?: boolean
  /**
   * Whether to minify `?inline` CSS imports loaded by this plugin. Defaults to
   * `true`, except in development mode.
   */
  readonly minifyCss?: boolean
  /**
   * Write a `<component>.wc.tsx.d.ts` declaration next to each component:
   * the element class with typed properties and events, and its
   * `HTMLElementTagNameMap` entry. Defaults to `false`.
   */
  readonly dts?: boolean
  /** Whether to generate source maps for compiled components. Defaults to `true`. */
  readonly sourcemap?: boolean
}
