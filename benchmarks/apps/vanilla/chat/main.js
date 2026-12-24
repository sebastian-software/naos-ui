// Hand-optimized chat: the messages of a conversation are built once per
// switch, a chunk appends to the text node of the last block.

import { buildConversations, createMessage, subscribeToChunks } from "../../../shared/chat-data.js"

const tabs = document.querySelector(".tabs")
const list = document.querySelector(".messages")
const status = document.querySelector(".status").firstChild
const form = document.querySelector(".chat-form")
const composer = document.querySelector(".composer")
const counter = document.querySelector(".composer-count").firstChild
const send = document.querySelector(".send")

const template = document.createElement("template")
template.innerHTML = '<div class="message"><div class="message-author"> </div></div>'
const messagePrototype = template.content.firstChild

const conversations = buildConversations()
let active = 0
let streaming = false
/** Element of the last message and the text node of its last block. */
let lastMessage = null
let lastText = null

function appendBlock(block) {
  const element = document.createElement("div")
  element.className = block.code ? "message-block message-block--code" : "message-block"
  lastText = document.createTextNode(block.text)
  element.appendChild(lastText)
  lastMessage.appendChild(element)
}

function createElement(message) {
  lastMessage = messagePrototype.cloneNode(true)
  if (message.author === "You") lastMessage.className = "message message--own"
  lastMessage.firstChild.firstChild.nodeValue = message.author
  for (const block of message.blocks) appendBlock(block)
  return lastMessage
}

function renderControls() {
  status.nodeValue = streaming
    ? "Assistant is typing…"
    : `${conversations[active].messages.length} messages`
  send.disabled = composer.value === "" || streaming
}

function show(index) {
  tabs.children[active].className = "tab"
  tabs.children[index].className = "tab tab--active"
  active = index
  const fragment = document.createDocumentFragment()
  for (const message of conversations[index].messages) fragment.appendChild(createElement(message))
  list.replaceChildren(fragment)
  renderControls()
}

for (const [index, { title }] of conversations.entries()) {
  const tab = document.createElement("button")
  tab.type = "button"
  tab.className = "tab"
  tab.textContent = title
  tab.addEventListener("click", () => {
    if (index !== active) show(index)
  })
  tabs.appendChild(tab)
}

composer.addEventListener("input", () => {
  counter.nodeValue = `${composer.value.length} / 2000`
  renderControls()
})

form.addEventListener("submit", (event) => {
  event.preventDefault()
  const { messages } = conversations[active]
  const question = createMessage("You", [{ code: false, id: 0, text: composer.value }])
  const reply = createMessage("Assistant", [])
  messages.push(question, reply)
  list.appendChild(createElement(question))
  list.appendChild(createElement(reply))
  composer.value = ""
  counter.nodeValue = "0 / 2000"
  streaming = true
  renderControls()
})

subscribeToChunks((chunk) => {
  const { blocks } = conversations[active].messages.at(-1)
  if (chunk.start) {
    const block = { code: chunk.start === "code", id: blocks.length, text: chunk.text }
    blocks.push(block)
    appendBlock(block)
  } else {
    blocks.at(-1).text += chunk.text
    lastText.appendData(chunk.text)
  }
  if (chunk.end) {
    streaming = false
    renderControls()
  }
})

show(0)
