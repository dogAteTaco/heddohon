<script lang="ts">
	import { goto, invalidateAll } from '$app/navigation';
	import { page } from '$app/state';
	import Icon from '#lib/components/Icon.svelte';
	import SectionHeader from '#lib/components/SectionHeader.svelte';
	import Segment from '#lib/components/Segment.svelte';
	import type { WishlistItem, WishlistType } from '#lib/server/wishlist.ts';
	import type { PageData } from './$types';
	import Select from '#lib/components/Select.svelte';
	import { dismissOnBackdrop } from '#lib/client/dialog-backdrop.ts';

	let { data }: { data: PageData } = $props();
	const tabs: { value: WishlistType; label: string }[] = [
		{ value: 'album', label: 'Albums' },
		{ value: 'artist', label: 'Artists' },
		{ value: 'track', label: 'Tracks' },
	];
	const TYPES = [
		{ value: 'album', label: 'Album' },
		{ value: 'artist', label: 'Artist' },
		{ value: 'track', label: 'Track' },
	] as const;

	const populatedTabs = $derived(tabs.filter((option) => data.items.some((item) => item.type === option.value)));
	const tab = $derived(populatedTabs.find((option) => option.value === page.url.searchParams.get('tab'))?.value ?? populatedTabs[0]?.value ?? 'unassigned');
	const visible = $derived(data.items.filter((item) => item.type === tab));
	let addDialog = $state<HTMLDialogElement>();
	let removeDialog = $state<HTMLDialogElement>();
	let nameInput = $state<HTMLInputElement>();
	let name = $state('');
	let type = $state<WishlistType>('artist');
	let artist = $state('');
	let comment = $state('');
	let url = $state('');
	let selected = $state<WishlistItem | null>(null);
	let message = $state('');
	let busy = $state(false);

	function resetForm() {
		name = '';
		type = 'artist';
		artist = '';
		comment = '';
		url = '';
		message = '';
	}

	async function send(method: 'POST' | 'PATCH' | 'DELETE', body: object): Promise<void> {
		const response = await fetch('/api/wishlist', {
			method,
			headers: { 'content-type': 'application/json', accept: 'application/json' },
			body: JSON.stringify(body)
		});
		if (!response.ok) {
			const result: { message?: string } = await response.json();
			throw new Error(result.message ?? 'The wishlist could not be updated.');
		}
	}

	async function move(item: WishlistItem, direction: 'up' | 'down') {
		busy = true;
		message = '';
		try {
			await send('PATCH', { id: item.id, direction });
			await invalidateAll();
		} catch (err) {
			message = err instanceof Error ? err.message : 'The wishlist could not be updated.';
		} finally {
			busy = false;
		}
	}

	async function add() {
		busy = true;
		message = '';
		try {
			await send('POST', { name, type, artist: type === 'album' || type === 'track' ? artist : '', comment, url });
		} catch (err) {
			message = err instanceof Error ? err.message : 'The wishlist could not be updated.';
			busy = false;
			return;
		}
		const addedType = type;
		addDialog?.close();
		try {
			await goto(`/wishlist?${new URLSearchParams({ tab: addedType })}`, { invalidateAll: true });
		} catch {
			message = 'The item was added, but the list could not be refreshed. Reload the page.';
		} finally {
			busy = false;
		}
	}

	async function remove() {
		if (!selected) return;
		busy = true;
		message = '';
		try {
			await send('DELETE', { id: selected.id });
		} catch (err) {
			message = err instanceof Error ? err.message : 'The wishlist could not be updated.';
			busy = false;
			return;
		}
		removeDialog?.close();
		selected = null;
		try {
			await invalidateAll();
		} catch {
			message = 'The item was removed, but the list could not be refreshed. Reload the page.';
		} finally {
			busy = false;
		}
	}
</script>

<svelte:head><title>Wishlist · Heddohon</title></svelte:head>

<div class="page">
	<SectionHeader title="Wishlist">
		{#snippet actions()}
			<button class="hh-button hh-button--primary" type="button" onclick={() => { message = ''; addDialog?.showModal(); nameInput?.focus(); }}>
				<Icon name="plus" size={16} /> Add item
			</button>
		{/snippet}
	</SectionHeader>
	<p class="hh-muted">A shared list for everyone on this server.</p>
	{#if message && !addDialog?.open && !removeDialog?.open}<p class="alert" role="alert">{message}</p>{/if}
	{#if data.items.length === 0}
		<div class="empty"><Icon name="plus" size={28} /><h2>No wishlist items yet</h2></div>
	{:else}
		<div class="bar">
			<Segment
				items={populatedTabs.map((option) => ({
					...option,
					label: `${option.label} ${data.items.filter((item) => item.type === option.value).length}`,
					href: `/wishlist?${new URLSearchParams({ tab: option.value })}`
				}))}
				value={tab}
				label="Wishlist type"
			/>
		</div>
		<ol class="items" aria-label="Wishlist in priority order">
			{#each visible as item, index (item.id)}
				<li class="item">
					<span class="index hh-numeric hh-muted">{index + 1}</span>
					<div class="details">
						<h2>{item.name}</h2>
						{#if item.artist}<p class="sub hh-muted">{item.artist}</p>{/if}
						{#if item.added_by}<p class="sub hh-muted">Added by {item.added_by}</p>{/if}
						{#if item.comment}<p class="comment">{item.comment}</p>{/if}
						{#if item.url}<a href={item.url} target="_blank" rel="noopener noreferrer">Open link</a>{/if}
					</div>
					<div class="row-actions">
						<button class="row-action up" type="button" aria-label="Move {item.name} up" title="Move up" disabled={busy || index === 0} onclick={() => void move(item, 'up')}><Icon name="chevron-down" size={18} /></button>
						<button class="row-action" type="button" aria-label="Move {item.name} down" title="Move down" disabled={busy || index === visible.length - 1} onclick={() => void move(item, 'down')}><Icon name="chevron-down" size={18} /></button>
						<button class="row-action" type="button" aria-label="Remove {item.name}" title="Remove" disabled={busy} onclick={() => { selected = item; message = ''; removeDialog?.showModal(); }}><Icon name="trash" size={18} /></button>
					</div>
					<time class="date hh-numeric hh-muted" datetime={new Date(item.created_at).toISOString()} title="Date added">{new Date(item.created_at).toISOString().slice(0, 10)}</time>
				</li>
			{/each}
		</ol>
	{/if}
</div>

<dialog bind:this={addDialog} use:dismissOnBackdrop={() => { if (!busy) addDialog?.close(); }} class="modal hh-glass hh-glass--deep" aria-labelledby="add-title" oncancel={(event) => { if (busy) event.preventDefault(); }} onclose={resetForm}>
	<form onsubmit={(event) => { event.preventDefault(); void add(); }}>
		<header class="modal-header">
			<h2 id="add-title">Add to wishlist</h2>
			<button class="row-action" type="button" aria-label="Close" title="Close" disabled={busy} onclick={() => addDialog?.close()}><Icon name="close" size={18} /></button>
		</header>
		<label class="row">
			<span class="label">Type</span>
			<Select label="Type" name="type" bind:value={type} options={TYPES} />
		</label>
		<label>Name <input class="hh-input" bind:this={nameInput} bind:value={name} maxlength="200" required /></label>
		{#if type === 'album' || type === 'track'}
			<label>Artist <input class="hh-input" bind:value={artist} maxlength="200" /></label>
		{/if}
		<label>Comment <textarea class="hh-input" bind:value={comment} maxlength="2000"></textarea></label>
		<label>URL <input class="hh-input" type="url" bind:value={url} maxlength="2048" placeholder="https://" /></label>
		{#if message}<p class="alert" role="alert">{message}</p>{/if}
		<div class="actions">
			<button class="hh-button" type="button" disabled={busy} onclick={() => addDialog?.close()}>Cancel</button>
			<button class="hh-button hh-button--primary" type="submit" disabled={busy}>Add item</button>
		</div>
	</form>
</dialog>

<dialog bind:this={removeDialog} use:dismissOnBackdrop={() => { if (!busy) removeDialog?.close(); }} class="modal hh-glass hh-glass--deep" aria-labelledby="remove-title" oncancel={(event) => { if (busy) event.preventDefault(); }} onclose={() => { message = ''; }}>
	<form onsubmit={(event) => { event.preventDefault(); void remove(); }}>
		<h2 id="remove-title">Remove from wishlist?</h2>
		<p>Remove {selected?.name} from the shared wishlist?</p>
		{#if message}<p class="alert" role="alert">{message}</p>{/if}
		<div class="actions">
			<button class="hh-button" type="button" disabled={busy} onclick={() => removeDialog?.close()}>Cancel</button>
			<button class="hh-button hh-button--primary" type="submit" disabled={busy}>Remove</button>
		</div>
	</form>
</dialog>

<style>
	.page { display: grid; gap: var(--space-4); max-width: var(--grid-max); }
	.bar { overflow-x: auto; border-bottom: 1px solid var(--border-hairline); padding-bottom: var(--space-2); }
	.empty { padding: var(--space-7); display: grid; justify-items: center; gap: var(--space-2); text-align: center; color: var(--text-faint); border: 1px solid var(--border-hairline); border-radius: var(--r-lg); }
	.items { list-style: none; padding: 0; margin: 0; }
	.item { display: grid; grid-template-columns: 2.25rem minmax(0, 1fr) auto auto; align-items: center; gap: var(--space-3); padding: 0.55rem var(--space-2); border-top: 1px solid var(--border-hairline); }
	.item:first-child { border-top: 0; }
	.item:hover, .item:focus-within { background: linear-gradient(90deg, color-mix(in srgb, var(--accent) 13%, transparent), transparent); border-radius: var(--r-sm); }
	.index { text-align: center; }
	.details { min-width: 0; display: grid; overflow-wrap: anywhere; }
	.details h2 { margin: 0; font-size: 0.9375rem; line-height: 1.3; font-weight: 500; }
	.details p { margin: 0; }
	.sub { font-size: 0.8125rem; line-height: 1.3; }
	.comment { white-space: pre-wrap; }
	.details a { color: var(--accent); }
	.row {
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(0, 16rem);
		gap: var(--space-4);
		align-items: center;
	}
	.row > :global(.hh-select) {
		justify-self: end;
	}
	.row.switch {
		grid-template-columns: minmax(0, 1fr) auto;
	}
	.row-actions { display: flex; }
	.row-action { display: grid; place-items: center; width: 2rem; height: 2.5rem; color: var(--text-muted); border-radius: var(--r-sm); }
	.row-action:hover:not(:disabled) { color: var(--accent); background: var(--bg-hover); }
	.row-action:disabled { opacity: 0.3; }
	.up :global(svg) { rotate: 180deg; }
	.date { white-space: nowrap; font-size: 0.8125rem; text-align: right; }
	@media (max-width: 40rem) {
		.item { grid-template-columns: 1.5rem minmax(0, 1fr) auto; gap: var(--space-2); }
		.date { grid-column: 2; grid-row: 2; text-align: left; }
		.row-actions { grid-column: 3; grid-row: 1 / span 2; }
	}
	.modal { width: min(28rem, calc(100vw - 2rem)); max-height: calc(100dvh - 2rem); overflow-y: auto; padding: var(--space-5); border: 1px solid var(--glass-edge); border-radius: var(--r-xl); color: var(--text-default); }
	.modal::backdrop { background: rgb(0 0 0 / 0.45); backdrop-filter: blur(2px); }
	.modal form, .modal label { display: grid; gap: var(--space-2); }
	.modal form { gap: var(--space-4); }
	.modal-header { display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); }
	.modal-header h2 { margin: 0; }
	.modal input, .modal select, .modal textarea { width: 100%; }
	.modal textarea { min-height: 5rem; resize: vertical; }
	.actions { display: flex; justify-content: flex-end; gap: var(--space-2); }
	.alert { color: var(--danger); }
</style>
