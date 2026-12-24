import { render as renderTemplate } from "@lit-labs/ssr"
import { collectResult } from "@lit-labs/ssr/lib/render-result.js"
import { html } from "lit"

import { NewsApp } from "./news-app.js"
import { NewsArticle } from "./news-article.js"

customElements.define("bench-news-article", NewsArticle)
customElements.define("bench-news-app", NewsApp)

export const render = () => collectResult(renderTemplate(html`<bench-news-app></bench-news-app>`))
