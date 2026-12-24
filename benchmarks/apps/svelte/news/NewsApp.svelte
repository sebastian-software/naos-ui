<!--
  News page for Svelte 5 (runes), rendered on the server and hydrated: every
  article has a reactive `saved` field, so saving one updates its button and
  the counter.
-->
<script>
	import { PAGE, buildArticles, categories } from '../../../shared/news-data.js';
	import Article from './Article.svelte';

	class ArticleModel {
		article;
		saved = $state(false);

		constructor(article) {
			this.article = article;
		}
	}

	const createModels = (first) =>
		buildArticles(first, PAGE).map((article) => new ArticleModel(article));

	let articles = $state.raw(createModels(1));
	let category = $state('All');
	const visible = $derived(
		category === 'All'
			? articles
			: articles.filter(({ article }) => article.category === category)
	);
	const saved = $derived(articles.filter((model) => model.saved).length);
</script>

<section class="news">
	<header class="news-header">
		<h1>Daily News</h1>
		<span class="article-count">{visible.length} articles</span>
		<span class="saved-count">{saved} saved</span>
	</header>
	<nav class="filters">
		{#each ['All', ...categories] as name (name)}
			<button
				type="button"
				class="filter"
				aria-pressed={category === name}
				onclick={() => (category = name)}>{name}</button
			>
		{/each}
	</nav>
	<div class="articles">
		{#each visible as model (model.article.id)}<Article {model} />{/each}
	</div>
	<button
		type="button"
		id="load-more"
		onclick={() => (articles = [...articles, ...createModels(articles.length + 1)])}
		>Load more</button
	>
</section>
