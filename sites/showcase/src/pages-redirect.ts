// GitHub Pages answers unknown paths with the site-wide 404.html. Its SPA
// fallback (scripts/pages-spa-fallback.mjs) sends deep links such as
// /showcase/pulse back to the app entry as /showcase/?__naos_path=%2Fshowcase%2Fpulse.
// Put the original location back before the router reads it.

const REDIRECT_PARAM = "__naos_path"

/**
 * Restores a location passed by the Pages 404 fallback. Only same-origin paths
 * under `basePath` are accepted. Returns true if the address bar changed to a
 * restored deep link.
 */
export function restorePagesRedirect(basePath: string): boolean {
  const current = new URL(window.location.href)
  const target = current.searchParams.get(REDIRECT_PARAM)
  if (target === null) return false

  const base = basePath.endsWith("/") ? basePath : `${basePath}/`
  let restored: URL | null = null
  try {
    restored = new URL(target, current.origin)
  } catch {
    restored = null
  }

  if (
    restored &&
    target.startsWith("/") &&
    restored.origin === current.origin &&
    restored.pathname.startsWith(base)
  ) {
    window.history.replaceState(
      window.history.state,
      "",
      // The 404 fallback keeps the fragment on the entry URL itself.
      `${restored.pathname}${restored.search}${restored.hash || current.hash}`,
    )
    return true
  }

  current.searchParams.delete(REDIRECT_PARAM)
  window.history.replaceState(
    window.history.state,
    "",
    `${current.pathname}${current.search}${current.hash}`,
  )
  return false
}
