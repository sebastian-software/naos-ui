<script>
	import { fieldError } from '../../../shared/form-data.js';

	let { field, participant, submitted } = $props();

	const value = $derived(participant.values[field.key]);
	const error = $derived(fieldError(field, value, submitted));
	const id = $derived(`p${participant.id}-${field.key}`);
	const name = $derived(`p${participant.id}.${field.key}`);

	function edit(event) {
		participant.values[field.key] = event.currentTarget.value;
	}
</script>

<div class={error ? 'field field--invalid' : 'field'} data-field={field.key}>
	{#if field.kind === 'radio'}
		<span class="field-label">{field.label}</span>
		{#each field.options as option (option)}
			<label class="choice"
				><input
					class="control"
					type="radio"
					{name}
					value={option}
					checked={value === option}
					onchange={edit}
				/>{option}</label
			>
		{/each}
	{:else}
		<label class="field-label" for={id}>{field.label}</label>
		{#if field.kind === 'select'}
			<select class="control" {id} {name} {value} onchange={edit}>
				<option value="">Please choose</option>
				{#each field.options as option (option)}<option value={option}>{option}</option>{/each}
			</select>
		{:else if field.kind === 'textarea'}
			<textarea class="control" {id} {name} {value} oninput={edit}></textarea>
		{:else if field.kind === 'checkbox'}
			<input
				class="control"
				{id}
				type="checkbox"
				{name}
				value="yes"
				checked={value === 'yes'}
				onchange={(event) =>
					(participant.values[field.key] = event.currentTarget.checked ? 'yes' : '')}
			/>
		{:else}
			<input class="control" {id} type={field.kind} {name} {value} oninput={edit} />
		{/if}
	{/if}
	<p class="field-error">{error}</p>
</div>
