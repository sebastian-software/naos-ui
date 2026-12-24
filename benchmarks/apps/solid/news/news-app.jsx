// News page for Solid 2, rendered on the server and hydrated: every article
// carries a `saved` signal, so saving one updates its button and the counter.

import { For, createMemo, createSignal } from "solid-js"

import { PAGE, articleMeta, buildArticles, categories } from "../../../shared/news-data.js"

const createModels = (first) =>
  buildArticles(first, PAGE).map((article) => {
    const [saved, setSaved] = createSignal(false)
    return { article, saved, setSaved }
  })

function Article(props) {
  const { article, saved, setSaved } = props.model
  return (
    <article class="article">
      <h2 class="article-title">{article.title}</h2>
      <p class="article-meta">{articleMeta(article)}</p>
      <p class="article-excerpt">{article.excerpt}</p>
      <button
        type="button"
        class="bookmark"
        aria-pressed={saved() ? "true" : "false"}
        onClick={() => setSaved((current) => !current)}
      >
        {saved() ? "Saved" : "Save"}
      </button>
    </article>
  )
}

export function NewsApp() {
  const [articles, setArticles] = createSignal(createModels(1))
  const [category, setCategory] = createSignal("All")
  const visible = createMemo(() =>
    category() === "All"
      ? articles()
      : articles().filter(({ article }) => article.category === category()),
  )
  const savedCount = createMemo(() => articles().filter(({ saved }) => saved()).length)

  return (
    <section class="news">
      <header class="news-header">
        <h1>Daily News</h1>
        <span class="article-count">{`${visible().length} articles`}</span>
        <span class="saved-count">{`${savedCount()} saved`}</span>
      </header>
      <nav class="filters">
        <For each={["All", ...categories]}>
          {(name) => (
            <button
              type="button"
              class="filter"
              aria-pressed={category() === name ? "true" : "false"}
              onClick={() => setCategory(name)}
            >
              {name}
            </button>
          )}
        </For>
      </nav>
      <div class="articles">
        <For each={visible()}>{(model) => <Article model={model} />}</For>
      </div>
      <button
        type="button"
        id="load-more"
        onClick={() => setArticles((current) => [...current, ...createModels(current.length + 1)])}
      >
        Load more
      </button>
    </section>
  )
}
