// Hand-optimized news page: "hydration" only finds the server-rendered nodes
// and adds one listener per area.

import { PAGE, buildArticles, whenHydrationStarts } from "../../../shared/news-data.js"
import { articleMarkup } from "./markup.js"

function hydrate() {
  const root = document.querySelector(".news")
  const articleCount = root.querySelector(".article-count")
  const savedCount = root.querySelector(".saved-count")
  const filters = root.querySelector(".filters")
  const list = root.querySelector(".articles")

  let articles = buildArticles(1, PAGE)
  let category = "All"
  let active = filters.firstChild
  let saved = 0

  function applyFilter(first) {
    for (let index = first; index < articles.length; index += 1)
      list.children[index].hidden = category !== "All" && articles[index].category !== category
    const count =
      category === "All"
        ? articles.length
        : articles.filter((article) => article.category === category).length
    articleCount.textContent = `${count} articles`
  }

  filters.addEventListener("click", ({ target }) => {
    if (!target.classList.contains("filter")) return
    active.setAttribute("aria-pressed", "false")
    active = target
    active.setAttribute("aria-pressed", "true")
    category = active.textContent
    applyFilter(0)
  })

  list.addEventListener("click", ({ target }) => {
    if (!target.classList.contains("bookmark")) return
    const pressed = target.getAttribute("aria-pressed") !== "true"
    target.setAttribute("aria-pressed", String(pressed))
    target.textContent = pressed ? "Saved" : "Save"
    saved += pressed ? 1 : -1
    savedCount.textContent = `${saved} saved`
  })

  root.querySelector("#load-more").addEventListener("click", () => {
    const first = articles.length
    const more = buildArticles(first + 1, PAGE)
    articles = [...articles, ...more]
    list.insertAdjacentHTML("beforeend", more.map(articleMarkup).join(""))
    applyFilter(first)
  })
}

whenHydrationStarts(hydrate)
