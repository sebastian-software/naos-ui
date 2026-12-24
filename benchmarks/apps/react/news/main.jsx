import { flushSync } from "react-dom"
import { hydrateRoot } from "react-dom/client"

import { whenHydrationStarts } from "../../../shared/news-data.js"
import { NewsApp } from "./news-app.jsx"

whenHydrationStarts(() => {
  // React hydrates in a later task by default. This way the page is ready for
  // the click that the driver measures together with the hydration.
  flushSync(() => hydrateRoot(document.getElementById("main"), <NewsApp />))
})
