<!-- No whitespace between the elements of an article: every gap would be a text node. -->
<script>
	import { articleMeta } from '../../../shared/news-data.js';

	let { model } = $props();
	const article = $derived(model.article);
</script>

<article class="article"
	><h2 class="article-title">{article.title}</h2><p class="article-meta">{articleMeta(article)}</p><p
		class="article-excerpt">{article.excerpt}</p
	><button
		type="button"
		class="bookmark"
		aria-pressed={model.saved}
		onclick={() => (model.saved = !model.saved)}>{model.saved ? 'Saved' : 'Save'}</button
	></article
>
