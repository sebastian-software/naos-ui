// Has to run before LitElement is used.
import "@lit-labs/ssr-client/lit-element-hydrate-support.js"

import { whenHydrationStarts } from "../../../shared/news-data.js"
import { NewsApp } from "./news-app.js"
import { NewsArticle } from "./news-article.js"

whenHydrationStarts(() => {
  customElements.define("bench-news-article", NewsArticle)
  customElements.define("bench-news-app", NewsApp)
})
