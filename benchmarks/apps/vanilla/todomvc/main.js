// Hand-optimized TodoMVC: the practical speed floor for the `todomvc`
// benchmark. State lives in a doubly linked structure mirrored 1:1 by DOM
// rows, every interaction touches only the nodes that actually change.

const root = document.querySelector(".todoapp")
const input = root.querySelector(".new-todo")
const main = root.querySelector(".main")
const footer = root.querySelector(".footer")
const list = root.querySelector(".todo-list")
const toggleAll = root.querySelector(".toggle-all")
const countValue = root.querySelector(".todo-count strong").firstChild
const countNoun = root.querySelector(".todo-count").lastChild
const clearCompleted = root.querySelector(".clear-completed")
const filterLinks = [...root.querySelectorAll(".filters a")]

const itemTemplate = document.createElement("template")
itemTemplate.innerHTML =
  '<li><div class="view"><input class="toggle" type="checkbox"><label> </label>' +
  '<button type="button" class="destroy" aria-label="Delete"></button></div></li>'
const itemPrototype = itemTemplate.content.firstChild

/** @type {Set<HTMLLIElement & { todoCompleted: boolean }>} */
const items = new Set()
let filter = "all"
let remaining = 0

function matchesFilter(completed) {
  return filter === "all" || (filter === "completed") === completed
}

function renderChrome() {
  const total = items.size
  const hasItems = total > 0
  main.hidden = !hasItems
  footer.hidden = !hasItems
  countValue.nodeValue = remaining
  countNoun.nodeValue = remaining === 1 ? " item left" : " items left"
  toggleAll.checked = hasItems && remaining === 0
  clearCompleted.hidden = total === remaining
}

function setCompleted(li, completed) {
  if (li.todoCompleted === completed) return
  li.todoCompleted = completed
  remaining += completed ? -1 : 1
  li.className = completed ? "completed" : ""
  li.firstChild.firstChild.checked = completed
  li.hidden = !matchesFilter(completed)
}

function addTodo(title) {
  const li = itemPrototype.cloneNode(true)
  li.todoCompleted = false
  li.firstChild.firstChild.nextSibling.firstChild.nodeValue = title
  li.hidden = !matchesFilter(false)
  items.add(li)
  remaining += 1
  list.appendChild(li)
  renderChrome()
}

function removeTodo(li) {
  items.delete(li)
  if (!li.todoCompleted) remaining -= 1
  li.remove()
}

input.addEventListener("keydown", (event) => {
  if (event.key !== "Enter") return
  const title = input.value.trim()
  if (!title) return
  input.value = ""
  addTodo(title)
})

list.addEventListener("change", (event) => {
  const target = event.target
  if (!target.classList.contains("toggle")) return
  setCompleted(target.parentNode.parentNode, target.checked)
  renderChrome()
})

list.addEventListener("click", (event) => {
  const target = event.target
  if (!target.classList.contains("destroy")) return
  removeTodo(target.parentNode.parentNode)
  renderChrome()
})

toggleAll.addEventListener("change", () => {
  const completed = toggleAll.checked
  for (const li of items) setCompleted(li, completed)
  renderChrome()
})

clearCompleted.addEventListener("click", () => {
  for (const li of items) {
    if (li.todoCompleted) removeTodo(li)
  }
  renderChrome()
})

for (const link of filterLinks) {
  link.addEventListener("click", (event) => {
    event.preventDefault()
    filter = link.dataset.filter
    for (const other of filterLinks) other.className = other === link ? "selected" : ""
    for (const li of items) li.hidden = !matchesFilter(li.todoCompleted)
  })
}
