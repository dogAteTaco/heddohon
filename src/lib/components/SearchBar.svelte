<script lang="ts">
	import Busy from './Busy.svelte';
	import Icon from './Icon.svelte';

	let {
		link = false,
		value = $bindable(''),
		input = $bindable<HTMLInputElement | null>(null),
		searching = false,
		oninput,
		placeholder = 'Search albums, artists and tracks'
	}: {
		link?: boolean;
		value?: string;
		input?: HTMLInputElement | null;
		searching?: boolean;
		oninput?: () => void;
		placeholder?: string;
	} = $props();
</script>

{#if link}
	<a class="searchbox search-link" href="/search" aria-label="Search albums, artists and tracks">
		<Icon name="search" size={19} />
		<span>{placeholder}</span>
	</a>
{:else}
	<div class="searchbox">
		<Icon name="search" size={19} />
		<input
			bind:this={input}
			bind:value
			{oninput}
			type="search"
			{placeholder}
			aria-label="Search your library"
			autocomplete="off"
			spellcheck="false"
		/>
		{#if searching}
			<span class="spinner" role="status" aria-label="Searching"><Busy /></span>
		{/if}
	</div>
{/if}

<style>
	.searchbox {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		box-sizing: border-box;
		width: 100%;
		max-width: 44rem;
		padding: 0.75rem 1.1rem;
		background: var(--field-face);
		-webkit-backdrop-filter: var(--field-blur);
		backdrop-filter: var(--field-blur);
		border: 1px solid var(--field-edge);
		border-radius: var(--r-xl);
		color: var(--text-faint);
		transition: border-color var(--transition);
	}

	.searchbox:focus-within,
	.search-link:hover,
	.search-link:focus-visible {
		border-color: var(--accent);
		color: var(--accent);
	}

	.search-link {
		min-height: 3.25rem;
		text-decoration: none;
	}

	.searchbox input {
		flex: 1;
		min-width: 0;
		background: none;
		border: none;
		outline: none;
		color: var(--text-strong);
		font-size: 1.0625rem;
	}

	.searchbox input::placeholder {
		color: var(--text-faint);
	}

	.searchbox input::-webkit-search-cancel-button {
		appearance: none;
	}

	.spinner {
		display: grid;
		place-items: center;
	}
</style>
