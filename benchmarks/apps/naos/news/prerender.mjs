// Server rendering of the Naos news page: every component on its own, put
// together to one page.

import { readFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

import { renderDeclarativeShadowDom } from "@naos-ui/compiler"

import { PAGE, buildArticles } from "../../../shared/news-data.js"

const here = dirname(fileURLToPath(import.meta.url))

async function createRenderer(file, stylesheet) {
  const filename = join(here, "src", file)
  const source = await readFile(filename, "utf8")
  const css = await readFile(join(here, "../../../shared", stylesheet), "utf8")
  return (props) => renderDeclarativeShadowDom({ filename, inlineStyles: { css }, props, source })
}

/** @returns {Promise<{ app: string }>} */
export async function prerenderNews() {
  const renderApp = await createRenderer("news-app.wc.tsx", "news.css")
  const renderArticle = await createRenderer("news-article.wc.tsx", "news-article.css")
  const articles = buildArticles(1, PAGE)
    .map(
      ({ author, category, excerpt, minutes, title }) =>
        renderArticle({ author, category, excerpt, headline: title, minutes }).html,
    )
    .join("")
  const { html, tagName } = renderApp({})
  return { app: html.replace(`</${tagName}>`, `${articles}</${tagName}>`) }
}
