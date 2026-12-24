import { LitElement, html, unsafeCSS } from "lit"

import css from "../../../shared/news-article.css?inline"
import { articleMeta } from "../../../shared/news-data.js"

export class NewsArticle extends LitElement {
  static properties = {
    article: { attribute: false },
    saved: { attribute: false },
  }

  static styles = unsafeCSS(css)

  render() {
    const { article, saved } = this
    return html`<article class="article">
      <h2 class="article-title">${article.title}</h2>
      <p class="article-meta">${articleMeta(article)}</p>
      <p class="article-excerpt">${article.excerpt}</p>
      <button
        type="button"
        class="bookmark"
        aria-pressed=${saved ? "true" : "false"}
        @click=${this._toggle}
      >
        ${saved ? "Saved" : "Save"}
      </button>
    </article>`
  }

  _toggle() {
    this.dispatchEvent(
      new CustomEvent("article-toggle", { bubbles: true, detail: { id: this.article.id } }),
    )
  }
}
