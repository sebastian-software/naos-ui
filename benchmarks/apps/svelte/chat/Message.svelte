<!-- No whitespace between the elements of a message: every gap would be a text node. -->
<script>
	let { message } = $props();
</script>

<div class={message.author === 'You' ? 'message message--own' : 'message'}
	><div class="message-author">{message.author}</div
	>{#each message.blocks as block (block.id)}<div
			class={block.code ? 'message-block message-block--code' : 'message-block'}>{block.text}</div
		>{/each}</div
>
