import assert from "node:assert/strict"
import test from "node:test"
import { runInNewContext } from "node:vm"

import {
  DEFAULT_404_HTML,
  createFallbackScript,
  injectFallback,
  parseMount,
} from "./pages-spa-fallback.mjs"

const mounts = ["/showcase/hydration/=/showcase/hydration.html", "/showcase/", "/demos/"].map(
  parseMount,
)

/** Runs the fallback script for a URL and returns where it redirects, or null. */
function redirectFor(href) {
  const url = new URL(href)
  let target = null
  const location = {
    hash: url.hash,
    pathname: url.pathname,
    search: url.search,
    replace(next) {
      target = next
    },
  }
  const source = createFallbackScript(mounts).replace(/^<script[^>]*>|<\/script>$/gu, "")
  runInNewContext(source, { window: { location } })
  return target
}

test("redirects app deep links to the app entry with the original location", () => {
  assert.equal(
    redirectFor("https://naos-ui.dev/showcase/relay/issues/RLY-0042?ref=x#comments"),
    "/showcase/?__naos_path=" +
      encodeURIComponent("/showcase/relay/issues/RLY-0042?ref=x") +
      "#comments",
  )
  assert.equal(
    redirectFor("https://naos-ui.dev/showcase/hydration/metrics"),
    "/showcase/hydration.html?__naos_path=" + encodeURIComponent("/showcase/hydration/metrics"),
  )
  assert.equal(
    redirectFor("https://naos-ui.dev/demos/products/42?tab=details"),
    "/demos/?__naos_path=" + encodeURIComponent("/demos/products/42?tab=details"),
  )
})

test("leaves other 404s, missing app roots, and repeated redirects alone", () => {
  assert.equal(redirectFor("https://naos-ui.dev/guide/missing/"), null)
  assert.equal(redirectFor("https://naos-ui.dev/showcase/"), null)
  assert.equal(redirectFor("https://naos-ui.dev/showcasex/pulse"), null)
  assert.equal(redirectFor("https://naos-ui.dev/showcase/x?__naos_path=%2Fshowcase%2Fx"), null)
})

test("injects the script once, at the start of <head>", () => {
  const html = injectFallback(DEFAULT_404_HTML, mounts)
  assert.match(html, /<head>\n<script data-naos-spa-fallback>/u)
  assert.throws(() => injectFallback(html, mounts), /already contains/u)
  assert.throws(() => injectFallback("<html><body></body></html>", mounts), /no <head>/u)
})

test("rejects malformed mounts", () => {
  assert.throws(() => parseMount("showcase/"), /must start and end/u)
  assert.throws(() => parseMount("/showcase"), /must start and end/u)
  assert.throws(() => parseMount("/showcase/=//evil.example/"), /root-relative/u)
})
