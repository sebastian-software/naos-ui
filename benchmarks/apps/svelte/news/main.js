import { flushSync, hydrate } from "svelte"

import { whenHydrationStarts } from "../../../shared/news-data.js"
import NewsApp from "./NewsApp.svelte"

whenHydrationStarts(() => {
  hydrate(NewsApp, { target: document.querySelector("#main") })
  flushSync()
})
