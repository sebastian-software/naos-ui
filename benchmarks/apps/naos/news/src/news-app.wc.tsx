import { host, state, type ComponentOptions } from "@naos-ui/core"

import css from "../../../../shared/news.css?inline"
import { appendArticles, showCategory } from "./articles.ts"

export const options = {
  define: false,
  styles: [css],
} satisfies ComponentOptions

/**
 * The page around the articles. Naos prerenders single components and no
 * lists, so the articles are elements of the page with their own declarative
 * shadow DOM, and the app gets them through its slot.
 */
export function NewsApp() {
  const category = state("All")
  const count = state(100)
  const saved = state(0)

  return (
    <section class="news">
      <header class="news-header">
        <h1>Daily News</h1>
        <span class="article-count">{`${count()} articles`}</span>
        <span class="saved-count">{`${saved()} saved`}</span>
      </header>
      <nav class="filters">
        <button
          type="button"
          class="filter"
          aria-pressed={category() === "All" ? "true" : "false"}
          onClick={() => {
            category.set("All")
            count.set(showCategory(host().element, "All"))
          }}
        >
          All
        </button>
        <button
          type="button"
          class="filter"
          aria-pressed={category() === "Business" ? "true" : "false"}
          onClick={() => {
            category.set("Business")
            count.set(showCategory(host().element, "Business"))
          }}
        >
          Business
        </button>
        <button
          type="button"
          class="filter"
          aria-pressed={category() === "Culture" ? "true" : "false"}
          onClick={() => {
            category.set("Culture")
            count.set(showCategory(host().element, "Culture"))
          }}
        >
          Culture
        </button>
        <button
          type="button"
          class="filter"
          aria-pressed={category() === "Science" ? "true" : "false"}
          onClick={() => {
            category.set("Science")
            count.set(showCategory(host().element, "Science"))
          }}
        >
          Science
        </button>
        <button
          type="button"
          class="filter"
          aria-pressed={category() === "Sports" ? "true" : "false"}
          onClick={() => {
            category.set("Sports")
            count.set(showCategory(host().element, "Sports"))
          }}
        >
          Sports
        </button>
      </nav>
      <div
        class="articles"
        onArticleToggle={(event) =>
          saved.set(saved() + ((event as CustomEvent<boolean>).detail ? 1 : -1))
        }
      >
        <slot />
      </div>
      <button
        type="button"
        id="load-more"
        onClick={() => {
          appendArticles(host().element)
          count.set(showCategory(host().element, category()))
        }}
      >
        Load more
      </button>
    </section>
  )
}
