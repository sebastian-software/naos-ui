// Plain module for the todo model. Component modules (`.wc.tsx`) only keep
// imports and the component function, so helpers and module state live here.

export type Todo = {
  completed: boolean
  id: number
  title: string
}

export type Filter = "all" | "active" | "completed"

let nextTodoId = 1

export function createTodo(title: string): Todo {
  return { completed: false, id: nextTodoId++, title }
}

export function visibleTodos(todos: Todo[], filter: Filter): Todo[] {
  if (filter === "active") return todos.filter((todo) => !todo.completed)
  if (filter === "completed") return todos.filter((todo) => todo.completed)
  return todos
}
