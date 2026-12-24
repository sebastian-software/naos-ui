// News page for React 19, rendered on the server and hydrated: a memoized
// Article, so saving one renders the app and that article.

import { memo, useCallback, useState } from "react"

import { PAGE, articleMeta, buildArticles, categories } from "../../../shared/news-data.js"

const Article = memo(function Article({ article, saved, onToggle }) {
  return (
    <article className="article">
      <h2 className="article-title">{article.title}</h2>
      <p className="article-meta">{articleMeta(article)}</p>
      <p className="article-excerpt">{article.excerpt}</p>
      <button
        type="button"
        className="bookmark"
        aria-pressed={saved}
        onClick={() => onToggle(article.id)}
      >
        {saved ? "Saved" : "Save"}
      </button>
    </article>
  )
})

const createArticles = () => buildArticles(1, PAGE)

export function NewsApp() {
  const [articles, setArticles] = useState(createArticles)
  const [category, setCategory] = useState("All")
  const [saved, setSaved] = useState(() => new Set())
  const visible =
    category === "All" ? articles : articles.filter((article) => article.category === category)

  const toggle = useCallback((id) => {
    setSaved((current) => {
      const next = new Set(current)
      if (!next.delete(id)) next.add(id)
      return next
    })
  }, [])
  const loadMore = () =>
    setArticles((current) => [...current, ...buildArticles(current.length + 1, PAGE)])

  return (
    <section className="news">
      <header className="news-header">
        <h1>Daily News</h1>
        <span className="article-count">{`${visible.length} articles`}</span>
        <span className="saved-count">{`${saved.size} saved`}</span>
      </header>
      <nav className="filters">
        {["All", ...categories].map((name) => (
          <button
            key={name}
            type="button"
            className="filter"
            aria-pressed={name === category}
            onClick={() => setCategory(name)}
          >
            {name}
          </button>
        ))}
      </nav>
      <div className="articles">
        {visible.map((article) => (
          <Article
            key={article.id}
            article={article}
            saved={saved.has(article.id)}
            onToggle={toggle}
          />
        ))}
      </div>
      <button type="button" id="load-more" onClick={loadMore}>
        Load more
      </button>
    </section>
  )
}
