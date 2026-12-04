<!--
  TodoMVC for Vue Vapor (same source as the Vue 3 app, compiled in Vapor mode).
  As in the table port, the list is a shallowRef that is replaced on every
  change; every todo is a shallowReactive object, so a toggle updates one
  row. The list is a keyed v-for over the computed visible todos and every
  row is a TodoItem component. The item listeners are method references, so
  a row only re-renders when its own todo changes. (A deeply reactive
  `ref([])` measured up to 1.4 times slower in script time here.)
-->
<script setup vapor>
import { computed, ref, shallowReactive, shallowRef } from "vue"

import TodoItem from "./TodoItem.vue"

let nextId = 1
const todos = shallowRef([])
const filter = ref("all")

const remaining = computed(() => todos.value.filter((todo) => !todo.completed).length)
const visible = computed(() =>
  filter.value === "all"
    ? todos.value
    : todos.value.filter((todo) => todo.completed === (filter.value === "completed")),
)

function add(event) {
  const input = event.currentTarget
  const title = input.value.trim()
  if (!title) return
  input.value = ""
  todos.value = [...todos.value, shallowReactive({ completed: false, id: nextId++, title })]
}

function toggle(todo, completed) {
  todo.completed = completed
}

function destroy(todo) {
  todos.value = todos.value.filter((candidate) => candidate !== todo)
}

function toggleAll(event) {
  const completed = event.currentTarget.checked
  for (const todo of todos.value) todo.completed = completed
}

function clearCompleted() {
  todos.value = todos.value.filter((todo) => !todo.completed)
}
</script>

<template>
  <section class="todoapp">
    <header class="header">
      <h1>todos</h1>
      <input class="new-todo" placeholder="What needs to be done?" @keydown.enter="add" />
    </header>
    <template v-if="todos.length > 0">
      <main class="main">
        <div class="toggle-all-container">
          <input
            class="toggle-all"
            id="toggle-all"
            type="checkbox"
            :checked="remaining === 0"
            @change="toggleAll"
          />
          <label class="toggle-all-label" for="toggle-all">Mark all as complete</label>
        </div>
        <ul class="todo-list">
          <TodoItem
            v-for="todo in visible"
            :key="todo.id"
            :todo="todo"
            @toggle="toggle"
            @destroy="destroy"
          />
        </ul>
      </main>
      <footer class="footer">
        <span class="todo-count">
          <strong>{{ remaining }}</strong>
          {{ remaining === 1 ? " item left" : " items left" }}
        </span>
        <ul class="filters">
          <li>
            <a :class="{ selected: filter === 'all' }" @click="filter = 'all'">All</a>
          </li>
          <li>
            <a :class="{ selected: filter === 'active' }" @click="filter = 'active'">Active</a>
          </li>
          <li>
            <a :class="{ selected: filter === 'completed' }" @click="filter = 'completed'">
              Completed
            </a>
          </li>
        </ul>
        <!-- Always rendered: the benchmark driver keeps a reference to this button. -->
        <button
          type="button"
          class="clear-completed"
          v-show="todos.length > remaining"
          @click="clearCompleted"
        >
          Clear completed
        </button>
      </footer>
    </template>
  </section>
</template>
