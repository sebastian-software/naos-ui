import config from "virtual:ardo/config"

export const REPOSITORY = "https://github.com/sebastian-software/naos-ui"

/** A path below the site's base, such as `guide/getting-started/`. */
export function withBase(path: string): string {
  const base = config.base?.replace(/\/?$/, "/") ?? "/"
  return `${base}${path.replace(/^\//, "")}`
}
