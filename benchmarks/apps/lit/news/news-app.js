// News page for Lit 3, rendered with @lit-labs/ssr and hydrated: immutable
// state and a custom element with declarative shadow DOM per article.

import { LitElement, html, unsafeCSS } from "lit"
import { repeat } from "lit/directives/repeat.js"

import css from "../../../shared/news.css?inline"
import { PAGE, buildArticles, categories } from "../../../shared/news-data.js"

export class NewsApp extends LitElement {
  static properties = {
    _articles: { state: true },
    _category: { state: true },
    _saved: { state: true },
  }

  static styles = unsafeCSS(css)

  constructor() {
    super()
    this._articles = buildArticles(1, PAGE)
    this._category = "All"
    this._saved = new Set()
  }

  render() {
    const category = this._category
    const visible =
      category === "All"
        ? this._articles
        : this._articles.filter((article) => article.category === category)
    return html`<section class="news">
      <header class="news-header">
        <h1>Daily News</h1>
        <span class="article-count">${visible.length} articles</span>
        <span class="saved-count">${this._saved.size} saved</span>
      </header>
      <nav class="filters">
        ${["All", ...categories].map(
          (name) =>
            html`<button
              type="button"
              class="filter"
              aria-pressed=${name === category ? "true" : "false"}
              @click=${() => {
                this._category = name
              }}
            >
              ${name}
            </button>`,
        )}
      </nav>
      <div class="articles" @article-toggle=${this._toggle}>
        ${repeat(
          visible,
          (article) => article.id,
          (article) =>
            html`<bench-news-article
              .article=${article}
              .saved=${this._saved.has(article.id)}
            ></bench-news-article>`,
        )}
      </div>
      <button type="button" id="load-more" @click=${this._loadMore}>Load more</button>
    </section>`
  }

  _toggle(event) {
    const saved = new Set(this._saved)
    if (!saved.delete(event.detail.id)) saved.add(event.detail.id)
    this._saved = saved
  }

  _loadMore() {
    this._articles = [...this._articles, ...buildArticles(this._articles.length + 1, PAGE)]
  }
}
