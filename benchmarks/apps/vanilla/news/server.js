import { PAGE, buildArticles, categories } from "../../../shared/news-data.js"
import { articleMarkup } from "./markup.js"

const filterMarkup = (category, index) =>
  `<button type="button" class="filter" aria-pressed="${index === 0}">${category}</button>`

export function render() {
  return `<section class="news"><header class="news-header"><h1>Daily News</h1><span class="article-count">${PAGE} articles</span><span class="saved-count">0 saved</span></header><nav class="filters">${["All", ...categories].map(filterMarkup).join("")}</nav><div class="articles">${buildArticles(1, PAGE).map(articleMarkup).join("")}</div><button type="button" id="load-more">Load more</button></section>`
}
