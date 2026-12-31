import type { RolldownPlugin } from "unplugin"

type InputOptions = { plugins?: unknown }
type InputOptionsHook = (
  options: InputOptions,
  ...context: unknown[]
) => InputOptions | null | undefined | void | Promise<InputOptions | null | undefined | void>

/** The part of tsdown's user config this plugin changes. */
export type TsdownConfig = {
  inputOptions?: InputOptions | InputOptionsHook
}

const TSDOWN_PLUGIN_NAME = "naos:tsdown"

/** Whether tsdown runs this build: {@link addTsdownPlugin} has been there. */
export function isTsdownBuild(options: { plugins: readonly { name: string }[] }): boolean {
  return options.plugins.some(({ name }) => name === TSDOWN_PLUGIN_NAME)
}

/**
 * Adds a Rolldown plugin to every build tsdown runs for a config. tsdown builds
 * CommonJS declarations (`.d.cts`) on their own and leaves the plugins from the
 * config out of that build, so they have to go in through `inputOptions`.
 */
export function addTsdownPlugin(config: TsdownConfig, plugin: RolldownPlugin): void {
  const { inputOptions } = config
  const withPlugin = (options: InputOptions): InputOptions => ({
    ...options,
    plugins: [options.plugins, { ...plugin, name: TSDOWN_PLUGIN_NAME }],
  })
  config.inputOptions =
    typeof inputOptions === "object"
      ? withPlugin(inputOptions)
      : async (options, ...context) =>
          withPlugin((await inputOptions?.(options, ...context)) ?? options)
}
