import { PAGE, buildArticles, type Article } from "../../../../shared/news-data.js"
import type { NewsArticleProps } from "./news-article.wc.tsx"

type ArticleElement = HTMLElement & Required<NewsArticleProps>

export const articleProps = ({ author, category, excerpt, minutes, title }: Article) =>
  ({ author, category, excerpt, headline: title, minutes }) satisfies NewsArticleProps

/** Hides the articles of the other categories and returns how many are left. */
export function showCategory(app: HTMLElement, category: string): number {
  let count = 0
  for (const article of app.children as HTMLCollectionOf<ArticleElement>) {
    const visible = category === "All" || article.category === category
    article.hidden = !visible
    if (visible) count += 1
  }
  return count
}

export function appendArticles(app: HTMLElement): void {
  app.append(
    ...buildArticles(app.children.length + 1, PAGE).map((article) =>
      Object.assign(document.createElement("bench-news-article"), articleProps(article)),
    ),
  )
}
