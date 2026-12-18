<script lang="ts">
	import { goto } from '$app/navigation';
	import { onMount } from 'svelte';
	import { dismissOnBackdrop } from '#lib/client/dialog-backdrop.ts';
	import Icon from './Icon.svelte';

	let { variant = 'rail' }: { variant?: 'rail' | 'inline' } = $props();

	type LiveParty = { url: string; hostName: string; listeners: number };
	let parties = $state<LiveParty[]>([]);
	let selectedUrl = $state('');
	let dialog = $state<HTMLDialogElement | null>(null);
	let loadError = $state<string | null>(null);
	let refreshing = $state(false);
	let refreshInFlight: Promise<void> | null = null;

	const selectedParty = $derived(parties.find((party) => party.url === selectedUrl) ?? parties[0] ?? null);
	const singleParty = $derived(parties.length === 1 ? parties[0] : null);
	const label = $derived(
		singleParty ? `Join ${singleParty.hostName}'s party` : parties.length > 1 ? `${parties.length} live listening parties` : 'Join a live listening party'
	);

	$effect(() => {
		if (!parties.some((party) => party.url === selectedUrl)) {
			selectedUrl = parties[0]?.url ?? '';
		}
	});

	function refresh(): Promise<void> {
		if (refreshInFlight) return refreshInFlight;
		refreshing = true;
		refreshInFlight = (async () => {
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
				refreshInFlight = null;
			}
		})();
		return refreshInFlight;
	}

	function joinUrl(party: LiveParty): string {
		return `${party.url}?join=1`;
	}

	async function openPartyPicker(): Promise<void> {
		await refresh();
		if (parties.length === 1) {
			await goto(joinUrl(parties[0]));
			return;
		}
		if (!dialog?.open) dialog?.showModal();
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

<button
	class="trigger"
	class:rail={variant === 'rail'}
	class:inline={variant === 'inline'}
	class:live={parties.length > 0 && !loadError}
	type="button"
	title={label}
	aria-label={label}
	aria-haspopup={parties.length === 1 ? undefined : 'dialog'}
	aria-busy={refreshing}
	aria-describedby={loadError ? `live-party-status-${variant}` : undefined}
	onclick={() => void openPartyPicker()}
>
	<svg class="party-icon" class:small={variant === 'inline'} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
		<path d="M4 13v-1a8 8 0 0 1 16 0v1M4 13h2a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H5a1 1 0 0 1-1-1v-6Zm16 0h-2a2 2 0 0 0-2 2v3a2 2 0 0 0 2 2h1a1 1 0 0 0 1-1v-6Z" />
	</svg>
	{#if variant === 'inline'}<span>{label}</span>{/if}
</button>

<p id="live-party-status-{variant}" class="hh-visually-hidden" role="status">{loadError ?? ''}</p>

<dialog bind:this={dialog} use:dismissOnBackdrop={() => dialog?.close()} class="party-dialog hh-glass" aria-labelledby="join-party-title-{variant}">
	<header>
		<h2 id="join-party-title-{variant}">Join a listening party</h2>
		<form method="dialog">
			<button class="close" aria-label="Close"><Icon name="close" size={18} /></button>
		</form>
	</header>
	<div class="body">
		{#if parties.length > 0}
			<label for="live-party-select-{variant}">Live parties</label>
			<select id="live-party-select-{variant}" class="hh-input" bind:value={selectedUrl}>
				{#each parties as party (party.url)}
					<option value={party.url}>
						{party.hostName}'s party{party.listeners > 0 ? ` · ${party.listeners} listening` : ''}
					</option>
				{/each}
			</select>
			{#if selectedParty}
				<a class="hh-button hh-button--primary join" href={joinUrl(selectedParty)}>
					Join {selectedParty.hostName}'s party
				</a>
			{/if}
		{:else if loadError}
			<p class="error" role="status">{loadError}</p>
			<button class="hh-button retry" type="button" onclick={() => void refresh()}>
				Retry
			</button>
		{:else}
			<p class="empty" role="status">No listening party is live right now. It may have ended.</p>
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

	.party-icon {
		flex: none;
		width: 1.1875rem;
		height: 1.1875rem;
		color: var(--text-strong);
	}

	.party-icon.small {
		width: 1.0625rem;
		height: 1.0625rem;
	}

	.live .party-icon {
		color: var(--danger);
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

	.empty {
		margin: 0;
		color: var(--text-muted);
	}

	.retry {
		justify-self: start;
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
