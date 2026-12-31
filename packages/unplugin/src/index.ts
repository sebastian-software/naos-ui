import { createUnplugin } from "unplugin"

import { naosUnpluginFactory } from "./factory.js"
import type { NaosUnpluginOptions } from "./options.js"

export type { NaosUnpluginOptions } from "./options.js"

/**
 * What `plugins` takes in the bundler's config. The hooks are left out of the
 * type, so it needs no bundler you don't use.
 */
export type NaosBundlerPlugin = { name: string } | { name: string }[]

/** Type of {@link naosPlugin}: one function per supported bundler. */
export type NaosPlugin = {
  /** For Rolldown and tsdown. */
  readonly rolldown: (options?: NaosUnpluginOptions) => NaosBundlerPlugin
  /** For Rollup. */
  readonly rollup: (options?: NaosUnpluginOptions) => NaosBundlerPlugin
  /** For Vite, if you only need the transform. `@naos-ui/vite` does more. */
  readonly vite: (options?: NaosUnpluginOptions) => NaosBundlerPlugin
}

const { rolldown, rollup, vite } = createUnplugin(naosUnpluginFactory)

/**
 * Naos component transform for `naosPlugin.vite()`, `naosPlugin.rolldown()`
 * (also for tsdown), and `naosPlugin.rollup()`.
 *
 * The full-featured Vite integration (Declarative Shadow DOM prerendering,
 * manifest emission, HMR wiring) remains `@naos-ui/vite`; this package covers
 * the compile step, `?inline` CSS loading for bundlers without native support,
 * and element types in the declarations tsdown bundles. For custom toolchains,
 * `transformComponent()` from `@naos-ui/compiler` is the stable escape hatch
 * this plugin itself is built on.
 */
export const naosPlugin: NaosPlugin = { rolldown, rollup, vite }

export default naosPlugin
