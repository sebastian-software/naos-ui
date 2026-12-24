<!--
  Chat for Svelte 5 (runes): the messages of a conversation are raw state and a
  reply that is still arriving has reactive blocks, so a chunk only updates the
  text of the last block.
-->
<script>
	import {
		appendChunk,
		buildConversations,
		createMessage,
		subscribeToChunks
	} from '../../../shared/chat-data.js';
	import Message from './Message.svelte';

	class Conversation {
		id;
		title;
		messages = $state.raw([]);

		constructor({ id, messages, title }) {
			this.id = id;
			this.title = title;
			this.messages = messages;
		}
	}

	class Reply {
		author;
		id;
		blocks = $state.raw([]);

		constructor({ author, id }) {
			this.author = author;
			this.id = id;
		}
	}

	const conversations = buildConversations().map((conversation) => new Conversation(conversation));
	let active = $state.raw(conversations[0]);
	let draft = $state('');
	let streaming = $state(false);

	function send(event) {
		event.preventDefault();
		active.messages = [
			...active.messages,
			createMessage('You', [{ code: false, id: 0, text: draft }]),
			new Reply(createMessage('Assistant', []))
		];
		draft = '';
		streaming = true;
	}

	$effect(() =>
		subscribeToChunks((chunk) => {
			const reply = active.messages.at(-1);
			reply.blocks = appendChunk(reply.blocks, chunk);
			if (chunk.end) streaming = false;
		})
	);
</script>

<section class="chat">
	<nav class="tabs">
		{#each conversations as conversation (conversation.id)}
			<button
				type="button"
				class={conversation === active ? 'tab tab--active' : 'tab'}
				onclick={() => (active = conversation)}>{conversation.title}</button
			>
		{/each}
	</nav>
	<div class="messages">
		{#each active.messages as message (message.id)}<Message {message} />{/each}
	</div>
	<p class="status">
		{streaming ? 'Assistant is typing…' : `${active.messages.length} messages`}
	</p>
	<form class="chat-form" onsubmit={send}>
		<textarea class="composer" aria-label="Message" bind:value={draft}></textarea>
		<span class="composer-count">{draft.length} / 2000</span>
		<button type="submit" class="send" disabled={draft === '' || streaming}>Send</button>
	</form>
</section>
