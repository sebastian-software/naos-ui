<!--
  TodoMVC for Svelte 5 (runes). Same data model as the table port: the list
  is raw state that is replaced on every change and every todo is a class
  instance with a reactive `completed` field. The list is a keyed each block
  over the derived visible todos and every row is a TodoItem component.
  (A deeply reactive `$state([])` array measured up to 2.6 times slower in
  script time for add, complete and delete here.)
-->
<script>
	import TodoItem from './TodoItem.svelte';

	let nextId = 1;
	let todos = $state.raw([]);
	let filter = $state.raw('all');

	class Todo {
		id = nextId++;
		title;
		completed = $state.raw(false);

		constructor(title) {
			this.title = title;
		}
	}

	const remaining = $derived(todos.filter((todo) => !todo.completed).length);
	const visible = $derived(
		filter === 'all' ? todos : todos.filter((todo) => todo.completed === (filter === 'completed'))
	);

	function add(event) {
		if (event.key !== 'Enter') return;
		const input = event.currentTarget;
		const title = input.value.trim();
		if (!title) return;
		input.value = '';
		todos = [...todos, new Todo(title)];
	}

	function toggle(todo, completed) {
		todo.completed = completed;
	}

	function destroy(todo) {
		todos = todos.filter((candidate) => candidate !== todo);
	}

	function toggleAll(event) {
		const completed = event.currentTarget.checked;
		for (const todo of todos) todo.completed = completed;
	}

	function clearCompleted() {
		todos = todos.filter((todo) => !todo.completed);
	}
</script>

<section class="todoapp">
	<header class="header">
		<h1>todos</h1>
		<input class="new-todo" placeholder="What needs to be done?" onkeydown={add} />
	</header>
	{#if todos.length > 0}
		<main class="main">
			<div class="toggle-all-container">
				<input
					class="toggle-all"
					id="toggle-all"
					type="checkbox"
					checked={remaining === 0}
					onchange={toggleAll}
				/>
				<label class="toggle-all-label" for="toggle-all">Mark all as complete</label>
			</div>
			<ul class="todo-list">
				{#each visible as todo (todo.id)}
					<TodoItem {todo} ontoggle={toggle} ondestroy={destroy} />
				{/each}
			</ul>
		</main>
		<footer class="footer">
			<span class="todo-count"
				><strong>{remaining}</strong>{remaining === 1 ? ' item left' : ' items left'}</span
			>
			<ul class="filters">
				<li>
					<a class={{ selected: filter === 'all' }} onclick={() => (filter = 'all')}>All</a>
				</li>
				<li>
					<a class={{ selected: filter === 'active' }} onclick={() => (filter = 'active')}>Active</a>
				</li>
				<li>
					<a class={{ selected: filter === 'completed' }} onclick={() => (filter = 'completed')}
						>Completed</a
					>
				</li>
			</ul>
			<!-- Always rendered: the benchmark driver keeps a reference to this button. -->
			<button
				type="button"
				class="clear-completed"
				hidden={todos.length === remaining}
				onclick={clearCompleted}>Clear completed</button
			>
		</footer>
	{/if}
</section>
