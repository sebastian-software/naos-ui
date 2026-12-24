<!--
  News page for Vue Vapor (same source as the Vue 3 app), rendered on the
  server and hydrated: every article has a reactive `saved` field, so saving one renders that article and the counter.
-->
<script setup vapor>
import { computed, ref, shallowReactive, shallowRef } from "vue"

import { PAGE, buildArticles, categories } from "../../../shared/news-data.js"
import NewsArticle from "./NewsArticle.vue"

const createModels = (first) =>
  buildArticles(first, PAGE).map((article) => shallowReactive({ article, saved: false }))

const names = ["All", ...categories]
const articles = shallowRef(createModels(1))
const category = ref("All")
const visible = computed(() =>
  category.value === "All"
    ? articles.value
    : articles.value.filter(({ article }) => article.category === category.value),
)
const saved = computed(() => articles.value.filter((model) => model.saved).length)

function loadMore() {
  articles.value = [...articles.value, ...createModels(articles.value.length + 1)]
}
</script>

<template>
  <section class="news">
    <header class="news-header">
      <h1>Daily News</h1>
      <span class="article-count">{{ visible.length }} articles</span>
      <span class="saved-count">{{ saved }} saved</span>
    </header>
    <nav class="filters">
      <button
        v-for="name in names"
        :key="name"
        type="button"
        class="filter"
        :aria-pressed="category === name ? 'true' : 'false'"
        @click="category = name"
      >
        {{ name }}
      </button>
    </nav>
    <div class="articles">
      <NewsArticle v-for="model in visible" :key="model.article.id" :model="model" />
    </div>
    <button type="button" id="load-more" @click="loadMore">Load more</button>
  </section>
</template>
