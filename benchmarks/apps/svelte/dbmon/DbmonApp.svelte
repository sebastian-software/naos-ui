<!--
  dbmon for Svelte 5 (runes): the data of a tick is raw state that is replaced
  as a whole. Rows and cells are keyed, so each binding compares its new value.
-->
<script>
	import { databasesAt } from '../../../shared/dbmon-data.js';

	let databases = $state.raw([]);
	let tick = 0;

	function show(next) {
		tick = next;
		databases = databasesAt(tick);
	}
</script>

<div class="dbmon-app">
	<div class="toolbar">
		<button type="button" id="mount" onclick={() => show(0)}>Show</button>
		<button type="button" id="tick" onclick={() => show(tick + 1)}>Next tick</button>
		<button type="button" id="unmount" onclick={() => (databases = [])}>Hide</button>
	</div>
	<table class="dbmon">
		<tbody>
			{#each databases as database (database.name)}
				<tr
					><td class="dbname">{database.name}</td><td class="query-count"
						><span class={database.countClass}>{database.count}</span></td
					>{#each database.queries as query (query.id)}<td class={query.className}
							>{query.elapsed}<div class="popover">{query.statement}</div></td
						>{/each}</tr
				>
			{/each}
		</tbody>
	</table>
</div>
