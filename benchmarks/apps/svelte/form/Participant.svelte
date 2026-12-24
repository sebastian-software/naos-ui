<script>
	import { fields } from '../../../shared/form-data.js';
	import Field from './Field.svelte';

	let { participant, submitted } = $props();
</script>

<div class="participant">
	<div class="participant-title">Participant {participant.id}</div>
	{#each fields as field (field.key)}<Field {field} {participant} {submitted} />{/each}
</div>
