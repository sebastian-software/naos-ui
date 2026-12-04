<!-- No whitespace between the elements of a row (as in the table): every gap would be a text node. -->
<script>
	let { todo, ontoggle, ondestroy } = $props();
</script>

<li class={{ completed: todo.completed }}
	><div class="view"
		><input
			class="toggle"
			type="checkbox"
			checked={todo.completed}
			onchange={(event) => ontoggle(todo, event.currentTarget.checked)}
		/><label>{todo.title}</label><button
			type="button"
			class="destroy"
			aria-label="Delete"
			onclick={() => ondestroy(todo)}
		></button></div
	></li
>
