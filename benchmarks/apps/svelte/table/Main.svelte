<!--
  Keyed table for Svelte 5 (runes), ported from js-framework-benchmark
  (frameworks/keyed/svelte): raw state for the list, one raw state per row
  label, rows keyed by object identity and no whitespace between row cells.
-->
<script>
	import { buildData } from '../../../shared/data.js';

	let data = $state.raw([]);
	let selected = $state.raw();

	class Item {
		id;
		label = $state.raw();

		constructor(row) {
			this.id = row.id;
			this.label = row.label;
		}
	}

	/** Rows from the shared generator, with a reactive label. */
	function buildRows(count) {
		const rows = buildData(count);
		for (let i = 0; i < count; i++) {
			rows[i] = new Item(rows[i]);
		}
		return rows;
	}

	const add = () => (data = [...data, ...buildRows(1000)]),
		clear = () => {
			data = [];
		},
		partialUpdate = () => {
			for (let i = 0; i < data.length; i += 10) {
				const row = data[i];
				row.label = row.label + ' !!!';
			}
		},
		remove = (row) => {
			const clone = data.slice();
			clone.splice(clone.indexOf(row), 1);
			data = clone;
		},
		run = () => {
			data = buildRows(1000);
		},
		runLots = () => {
			data = buildRows(10000);
		},
		swapRows = () => {
			if (data.length > 998) {
				const clone = data.slice();
				const tmp = clone[1];
				clone[1] = clone[998];
				clone[998] = tmp;
				data = clone;
			}
		};
</script>

<div class="container">
	<div class="jumbotron">
		<h1>Svelte (keyed)</h1>
		<div class="actions">
			<button type="button" id="run" onclick={run}>Create 1,000 rows</button>
			<button type="button" id="runlots" onclick={runLots}>Create 10,000 rows</button>
			<button type="button" id="add" onclick={add}>Append 1,000 rows</button>
			<button type="button" id="update" onclick={partialUpdate}>Update every 10th row</button>
			<button type="button" id="clear" onclick={clear}>Clear</button>
			<button type="button" id="swaprows" onclick={swapRows}>Swap Rows</button>
		</div>
	</div>
	<table>
		<tbody>
			{#each data as row (row)}
				<tr class={selected === row.id ? 'danger' : ''}
					><td class="col-md-1">{row.id}</td><td class="col-md-4"
						><a
							onclick={() => {
								selected = row.id;
							}}>{row.label}</a
						></td
					><td class="col-md-1"
						><a onclick={() => remove(row)}><span class="remove" aria-hidden="true"></span></a></td
					><td class="col-md-6"></td></tr
				>
			{/each}
		</tbody>
	</table>
</div>
