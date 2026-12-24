<script setup vapor>
import { articleMeta } from "../../../shared/news-data.js"

defineProps({ model: { type: Object, required: true } })
</script>

<template>
  <article class="article">
    <h2 class="article-title">{{ model.article.title }}</h2>
    <p class="article-meta">{{ articleMeta(model.article) }}</p>
    <p class="article-excerpt">{{ model.article.excerpt }}</p>
    <button
      type="button"
      class="bookmark"
      :aria-pressed="model.saved ? 'true' : 'false'"
      @click="model.saved = !model.saved"
    >
      {{ model.saved ? "Saved" : "Save" }}
    </button>
  </article>
</template>
