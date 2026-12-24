import { event, state, type ComponentOptions } from "@naos-ui/core"

import css from "../../../../shared/news-article.css?inline"

export type NewsArticleProps = {
  author?: string
  category?: string
  excerpt?: string
  headline?: string
  minutes?: number
}

export const options = {
  define: false,
  styles: [css],
} satisfies ComponentOptions

export function NewsArticle({
  author = "",
  category = "",
  excerpt = "",
  headline = "",
  minutes = 0,
}: NewsArticleProps = {}) {
  const saved = state(false)
  const toggled = event<boolean>("article-toggle")

  return (
    <article class="article">
      <h2 class="article-title">{headline}</h2>
      <p class="article-meta">{`${category} · ${author} · ${minutes} min`}</p>
      <p class="article-excerpt">{excerpt}</p>
      <button
        type="button"
        class="bookmark"
        aria-pressed={saved() ? "true" : "false"}
        onClick={() => {
          saved.set(!saved())
          toggled.emit(saved())
        }}
      >
        {saved() ? "Saved" : "Save"}
      </button>
    </article>
  )
}
