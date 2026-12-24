export type Article = {
  author: string
  category: string
  excerpt: string
  id: number
  minutes: number
  title: string
}

export const PAGE: number
export const categories: string[]
export function buildArticles(first: number, count: number): Article[]
export function articleMeta(article: Article): string
export function whenHydrationStarts(hydrate: () => void): void
