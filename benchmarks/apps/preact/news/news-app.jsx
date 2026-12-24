// News page for Preact with Signals, rendered on the server and hydrated:
// every article carries a `saved` signal, so saving one updates its button
// and the counter.

import { computed, signal, useComputed } from "@preact/signals"
import { For } from "@preact/signals/utils"

import { PAGE, articleMeta, buildArticles, categories } from "../../../shared/news-data.js"

const createModels = (first) =>
  buildArticles(first, PAGE).map((article) => ({ article, saved: signal(false) }))

const articles = signal(createModels(1))
const category = signal("All")
const visible = computed(() =>
  category.value === "All"
    ? articles.value
    : articles.value.filter(({ article }) => article.category === category.value),
)
const articleCount = computed(() => `${visible.value.length} articles`)
const savedCount = computed(
  () => `${articles.value.reduce((sum, { saved }) => sum + (saved.value ? 1 : 0), 0)} saved`,
)

const loadMore = () => {
  articles.value = [...articles.value, ...createModels(articles.value.length + 1)]
}

function Article({ model: { article, saved } }) {
  const pressed = useComputed(() => String(saved.value))
  const label = useComputed(() => (saved.value ? "Saved" : "Save"))
  return (
    <article class="article">
      <h2 class="article-title">{article.title}</h2>
      <p class="article-meta">{articleMeta(article)}</p>
      <p class="article-excerpt">{article.excerpt}</p>
      <button
        type="button"
        class="bookmark"
        aria-pressed={pressed}
        onClick={() => (saved.value = !saved.value)}
      >
        {label}
      </button>
    </article>
  )
}

function Filter({ name }) {
  const pressed = useComputed(() => String(category.value === name))
  return (
    <button
      type="button"
      class="filter"
      aria-pressed={pressed}
      onClick={() => (category.value = name)}
    >
      {name}
    </button>
  )
}

const getArticleId = ({ article }) => article.id

export function NewsApp() {
  return (
    <section class="news">
      <header class="news-header">
        <h1>Daily News</h1>
        <span class="article-count">{articleCount}</span>
        <span class="saved-count">{savedCount}</span>
      </header>
      <nav class="filters">
        {["All", ...categories].map((name) => (
          <Filter key={name} name={name} />
        ))}
      </nav>
      <div class="articles">
        <For each={visible} getKey={getArticleId}>
          {(model) => <Article model={model} />}
        </For>
      </div>
      <button type="button" id="load-more" onClick={loadMore}>
        Load more
      </button>
    </section>
  )
}
