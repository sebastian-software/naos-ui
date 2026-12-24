import { whenHydrationStarts } from "../../../../shared/news-data.js"
import { NewsApp } from "./news-app.wc.tsx"
import { NewsArticle } from "./news-article.wc.tsx"

// The compiler turns the component functions into element classes.
const define = (tagName: string, component: unknown) =>
  customElements.define(tagName, component as CustomElementConstructor)

whenHydrationStarts(() => {
  define("bench-news-article", NewsArticle)
  define("bench-news-app", NewsApp)
})
