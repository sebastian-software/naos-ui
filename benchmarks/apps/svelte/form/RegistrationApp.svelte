<!--
  Registration form for Svelte 5 (runes): the values of a participant are deeply
  reactive state and everything else is derived, so an edit updates one field
  and the summary.
-->
<script>
	import {
		LARGE,
		SMALL,
		countErrors,
		countFilled,
		createParticipant,
		emptyValues,
		errorText,
		requiredFields,
		submitForm
	} from '../../../shared/form-data.js';
	import Participant from './Participant.svelte';

	class ParticipantModel {
		id;
		values = $state({});
		filled = $derived(countFilled(this.values));

		constructor(id) {
			this.id = id;
			this.values = createParticipant(id).values;
		}
	}

	let participants = $state.raw([]);
	let submitted = $state(false);
	let result = $state('');

	const filled = $derived(participants.reduce((sum, participant) => sum + participant.filled, 0));
	const errors = $derived(countAll(submitted));

	function countAll(after) {
		return participants.reduce((sum, { values }) => sum + countErrors(values, after), 0);
	}

	function reset() {
		submitted = false;
		result = '';
	}

	function open(count) {
		participants = Array.from({ length: count }, (_, index) => new ParticipantModel(index + 1));
		reset();
	}

	function clear() {
		for (const { values } of participants) Object.assign(values, emptyValues());
		reset();
	}

	function submit(event) {
		event.preventDefault();
		const count = countAll(true);
		result = count > 0 ? `Please fix ${errorText(count)}` : submitForm(event.currentTarget);
		submitted = true;
	}
</script>

<section class="registration-app">
	<div class="toolbar">
		<button type="button" id="open-small" onclick={() => open(SMALL)}>Small form</button>
		<button type="button" id="open-large" onclick={() => open(LARGE)}>Large form</button>
		<button
			type="button"
			id="add"
			onclick={() =>
				(participants = [...participants, new ParticipantModel(participants.length + 1)])}
			>Add participant</button
		>
		<button type="button" id="close" onclick={() => open(0)}>Close</button>
	</div>
	<form class="registration" novalidate onsubmit={submit}>
		<div class="summary">
			<span class="progress"
				>{filled} of {participants.length * requiredFields.length} required fields filled</span
			>
			<span class="error-count">{errorText(errors)}</span>
		</div>
		<div class="participants">
			{#each participants as participant (participant.id)}
				<Participant {participant} {submitted} />
			{/each}
		</div>
		<div class="actions">
			<button type="submit" class="submit">Submit</button>
			<button type="button" class="reset" onclick={clear}>Reset</button>
			<output class="result">{result}</output>
		</div>
	</form>
</section>
