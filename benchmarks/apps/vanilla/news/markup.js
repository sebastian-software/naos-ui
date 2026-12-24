import { articleMeta } from "../../../shared/news-data.js"

/** Used on the server and for articles that are loaded later. The data is known to be safe. */
export const articleMarkup = (article) =>
  `<article class="article"><h2 class="article-title">${article.title}</h2><p class="article-meta">${articleMeta(article)}</p><p class="article-excerpt">${article.excerpt}</p><button type="button" class="bookmark" aria-pressed="false">Save</button></article>`
