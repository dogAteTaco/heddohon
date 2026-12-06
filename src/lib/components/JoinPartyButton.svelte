<script lang="ts">
	import { onMount } from 'svelte';
	import Icon from './Icon.svelte';

	let { variant = 'rail' }: { variant?: 'rail' | 'inline' } = $props();

	type LiveParty = { url: string; hostName: string; listeners: number };
	let parties = $state<LiveParty[]>([]);
	let selectedUrl = $state('');
	let dialog = $state<HTMLDialogElement | null>(null);
	let loadError = $state<string | null>(null);
	let refreshing = false;

	const selectedParty = $derived(parties.find((party) => party.url === selectedUrl) ?? parties[0] ?? null);
	const singleParty = $derived(parties.length === 1 ? parties[0] : null);
	const label = $derived(
		singleParty ? `Join ${singleParty.hostName}'s party` : 'Join a live listening party'
	);

	$effect(() => {
		if (!parties.some((party) => party.url === selectedUrl)) {
			selectedUrl = parties[0]?.url ?? '';
		}
	});

	async function refresh(): Promise<void> {
		if (refreshing) return;
		refreshing = true;
		try {
			const response = await fetch('/api/together/live');
			if (!response.ok) throw new Error(`Request failed with status ${response.status}`);
			const result = (await response.json()) as { parties: LiveParty[] };
			parties = result.parties;
			loadError = null;
		} catch {
			loadError = 'Could not check for live listening parties.';
		} finally {
			refreshing = false;
		}
	}

	function joinUrl(party: LiveParty): string {
		return `${party.url}?join=1`;
	}

	onMount(() => {
		void refresh();
		const timer = setInterval(() => void refresh(), 30_000);
		const focus = () => void refresh();
		window.addEventListener('focus', focus);
		return () => {
			clearInterval(timer);
			window.removeEventListener('focus', focus);
		};
	});
</script>

{#if singleParty}
	<a
		class="trigger"
		class:rail={variant === 'rail'}
		class:inline={variant === 'inline'}
		href={joinUrl(singleParty)}
		title={label}
		aria-label={label}
		aria-describedby={loadError ? `live-party-status-${variant}` : undefined}
	>
		<Icon name="radio" size={variant === 'rail' ? 19 : 17} />
		{#if variant === 'inline'}<span>{label}</span>{/if}
	</a>
{:else if parties.length > 1}
	<button
		class="trigger"
		class:rail={variant === 'rail'}
		class:inline={variant === 'inline'}
		type="button"
		title={label}
		aria-label={label}
		aria-haspopup="dialog"
		aria-describedby={loadError ? `live-party-status-${variant}` : undefined}
		onclick={() => dialog?.showModal()}
	>
		<Icon name="radio" size={variant === 'rail' ? 19 : 17} />
		{#if variant === 'inline'}<span>{label}</span>{/if}
	</button>
{:else if loadError}
	<button
		class="trigger"
		class:rail={variant === 'rail'}
		class:inline={variant === 'inline'}
		type="button"
		title={loadError}
		aria-label={`${loadError} Retry`}
		onclick={() => void refresh()}
	>
		<Icon name="radio" size={variant === 'rail' ? 19 : 17} />
		{#if variant === 'inline'}<span>Retry party search</span>{/if}
	</button>
{/if}

<p id="live-party-status-{variant}" class="hh-visually-hidden" role="status">{loadError ?? ''}</p>

<dialog bind:this={dialog} class="party-dialog hh-glass" aria-labelledby="join-party-title-{variant}">
	<header>
		<h2 id="join-party-title-{variant}">Join a listening party</h2>
		<form method="dialog">
			<button class="close" aria-label="Close"><Icon name="close" size={18} /></button>
		</form>
	</header>
	<div class="body">
		<label for="live-party-select-{variant}">Live parties</label>
		<select id="live-party-select-{variant}" class="hh-input" bind:value={selectedUrl}>
			{#each parties as party (party.url)}
				<option value={party.url}>
					{party.hostName}'s party{party.listeners > 0 ? ` · ${party.listeners} listening` : ''}
				</option>
			{/each}
		</select>
		{#if loadError}<p class="error" role="status">{loadError}</p>{/if}
		{#if selectedParty}
			<a class="hh-button hh-button--primary join" href={joinUrl(selectedParty)}>
				Join {selectedParty.hostName}'s party
			</a>
		{/if}
	</div>
</dialog>

<style>
	.trigger {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: var(--space-2);
		color: var(--text-muted);
		transition: color var(--transition), background var(--transition);
	}

	.trigger:hover,
	.trigger:focus-visible {
		color: var(--glow-color);
	}

	.trigger.rail {
		width: 100%;
		aspect-ratio: 1;
		border-radius: var(--r-sm);
	}

	.trigger.inline {
		padding: 0.55rem 0.8rem;
		border: 1px solid var(--border-hairline);
		border-radius: var(--r-md);
		background: var(--control-face);
		font-size: 0.8125rem;
		font-weight: 600;
		white-space: nowrap;
	}

	.party-dialog {
		width: min(25rem, calc(100vw - 2rem));
		padding: 0;
		border: 1px solid var(--glass-edge);
		border-radius: var(--r-lg);
		color: var(--text-default);
		box-shadow: var(--shadow-high);
	}

	.party-dialog::backdrop {
		background: rgb(0 0 0 / 0.45);
		backdrop-filter: blur(2px);
	}

	header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: var(--space-4);
		border-bottom: 1px solid var(--border-hairline);
	}

	h2 {
		margin: 0;
		font-size: 1rem;
	}

	.close {
		display: grid;
		place-items: center;
		color: var(--text-muted);
	}

	.body {
		display: grid;
		gap: var(--space-3);
		padding: var(--space-4);
		font-size: 0.875rem;
	}

	.join {
		justify-self: start;
		padding: 0.5rem 0.8rem;
		border-radius: var(--r-md);
	}

	.error {
		margin: 0;
		color: var(--danger);
	}

	@media (min-width: 60.001rem) {
		.trigger.inline {
			display: none;
		}
	}

	@media (max-width: 60rem) {
		.trigger.rail {
			display: none;
		}
	}
</style>
