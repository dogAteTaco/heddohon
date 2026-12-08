<script lang="ts">
	import { afterNavigate, goto } from '$app/navigation';
	import { tick, untrack } from 'svelte';
	import { ARTIST_LETTERS, artistLetter, artistSortName } from '#lib/artist-name.ts';
	import MediaCard from '#lib/components/MediaCard.svelte';
	import MediaGrid from '#lib/components/MediaGrid.svelte';
	import { playContainer } from '#lib/client/actions.ts';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();

	afterNavigate(({ from, to }) => {
		if (from?.url.pathname !== '/artists' || to?.url.pathname !== '/artists') return;
		if (from.url.searchParams.get('q') === to.url.searchParams.get('q')) return;

		const top = { top: 0, behavior: 'instant' as const };
		document.querySelector<HTMLElement>('main.content')?.scrollTo(top);
		window.scrollTo(top);
	});

	// Filtering runs on the server, so it searches the whole library. Debounced
	// and pushed through the URL, so a filtered view is shareable and Back restores it.
	let filter = $state(untrack(() => data.query));
	let timer: ReturnType<typeof setTimeout> | null = null;
	let items = $state(untrack(() => data.items));
	let nextPage = $state(untrack(() => data.page + 1));
	let hasMore = $state(untrack(() => data.hasNext));
	let loadingMore = $state(false);
	let loadError = $state<string | null>(null);
	let jumpingLetter = $state<(typeof ARTIST_LETTERS)[number] | null>(null);
	let jumpError = $state<string | null>(null);
	let sentinel = $state<HTMLDivElement | null>(null);
	let pendingLoad: AbortController | null = null;
	let pendingJump: AbortController | null = null;

	$effect(() => {
		filter = data.query;
	});

	$effect(() => {
		const firstPage = data.items;
		const page = data.page;
		const query = data.query;
		void query;
		pendingLoad?.abort();
		pendingLoad = null;
		pendingJump?.abort();
		pendingJump = null;
		items = firstPage;
		nextPage = page + 1;
		hasMore = data.hasNext;
		loadingMore = false;
		loadError = null;
		jumpingLetter = null;
		jumpError = null;
	});

	$effect(() => {
		const node = sentinel;
		if (!node || !hasMore || loadingMore || loadError) return;

		const content = node.closest<HTMLElement>('main.content');
		const root = content && getComputedStyle(content).overflowY !== 'visible' ? content : null;
		const observer = new IntersectionObserver(
			(entries) => {
				if (entries.some((entry) => entry.isIntersecting)) void loadNextPage();
			},
			{ root, rootMargin: '480px 0px' }
		);
		observer.observe(node);
		return () => observer.disconnect();
	});

	function onFilter() {
		if (timer) clearTimeout(timer);
		const next = filter;
		timer = setTimeout(() => {
			const params = new URLSearchParams();
			if (next.trim()) params.set('q', next.trim());
			void goto(params.size ? `/artists?${params}` : '/artists', {
				reset: false,
				replace: true
			});
		}, 280);
	}

	async function loadNextPage() {
		if (loadingMore || !hasMore) return;
		const controller = new AbortController();
		pendingLoad = controller;
		const query = data.query;
		loadingMore = true;
		loadError = null;

		try {
			const params = new URLSearchParams({ page: String(nextPage) });
			if (query) params.set('q', query);
			const response = await fetch(`/api/artists?${params}`, { signal: controller.signal });
			if (!response.ok) throw new Error(`Could not load artists (HTTP ${response.status})`);
			const result = (await response.json()) as {
				items: PageData['items'];
				page: number;
				hasNext: boolean;
			};
			if (!Array.isArray(result.items) || !Number.isInteger(result.page) || typeof result.hasNext !== 'boolean') {
				throw new Error('The artist list response was invalid.');
			}
			if (controller.signal.aborted || pendingLoad !== controller || data.query !== query) return;
			items = mergeArtists(items, result.items);
			nextPage = result.page + 1;
			hasMore = result.hasNext;
		} catch (error) {
			if (!controller.signal.aborted) {
				loadError = error instanceof Error ? error.message : 'Could not load more artists.';
			}
		} finally {
			if (pendingLoad === controller) {
				pendingLoad = null;
				loadingMore = false;
			}
		}
	}

	const artistOrder = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });
	function mergeArtists(...lists: PageData['items'][]): PageData['items'] {
		const unique = new Map<string, PageData['items'][number]>();
		for (const artist of lists.flat()) unique.set(artist.id, artist);
		return [...unique.values()].sort(
			(a, b) => artistOrder.compare(artistSortName(a.name), artistSortName(b.name)) || a.id.localeCompare(b.id)
		);
	}

	async function jumpTo(letter: (typeof ARTIST_LETTERS)[number], event: MouseEvent) {
		event.preventDefault();
		if (jumpingLetter) return;
		const id = `letter-${letter === '#' ? 'other' : letter}`;
		let target = document.getElementById(id);
		if (!target) {
			jumpingLetter = letter;
			jumpError = null;
			const controller = new AbortController();
			pendingJump = controller;
			const query = data.query;
			try {
				const params = new URLSearchParams({ letter });
				if (query) params.set('q', query);
				const response = await fetch(`/api/artists?${params}`, { signal: controller.signal });
				if (!response.ok) throw new Error(`Could not load artists for ${letter} (HTTP ${response.status})`);
				const result = (await response.json()) as { items: PageData['items']; letter: string };
				if (!Array.isArray(result.items) || result.letter !== letter) {
					throw new Error('The artist group response was invalid.');
				}
				if (controller.signal.aborted || pendingJump !== controller || data.query !== query) return;
				items = mergeArtists(items, result.items);
				await tick();
				target = document.getElementById(id);
				if (!target) throw new Error(`No artists were found for ${letter}.`);
			} catch (error) {
				if (!controller.signal.aborted) {
					jumpError = error instanceof Error ? error.message : 'Could not load that artist group.';
				}
				return;
			} finally {
				if (pendingJump === controller) {
					pendingJump = null;
					jumpingLetter = null;
				}
			}
		}
		target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
	}

	/**
	 * Group and sort using the music server's article rules, except that a
	 * leading "A" remains part of the name and belongs under A.
	 * Anything that does not start with a letter goes under #.
	 */
	const groups = $derived.by(() => {
		const byKey = new Map<string, typeof items>();
		for (const artist of items) {
			const key = artistLetter(artist.name);
			const group = byKey.get(key);
			if (group) group.push(artist);
			else byKey.set(key, [artist]);
		}
		return [...byKey.entries()];
	});

	const albumCount = (count: number | null) =>
		count ? `${count} album${count === 1 ? '' : 's'}` : null;
</script>

<svelte:head>
	<title>Artists · Heddohon</title>
</svelte:head>

<div class="page">
	<header>
		<div>
			<h1>Artists</h1>
			<p class="meta hh-numeric hh-muted">
				{data.libraryTotal.toLocaleString()} artist{data.libraryTotal === 1 ? '' : 's'}
			</p>
		</div>
		<input
			class="hh-input filter"
			type="search"
			bind:value={filter}
			oninput={onFilter}
			placeholder="Filter {data.libraryTotal.toLocaleString()} artists"
			aria-label="Filter artists"
		/>
	</header>

	{#if items.length > 0}
		<nav class="jump" aria-label="Jump to letter">
			{#each ARTIST_LETTERS as letter (letter)}
				{#if data.availableLetters.includes(letter)}
					<a
						href="#letter-{letter === '#' ? 'other' : letter}"
						aria-busy={jumpingLetter === letter}
						onclick={(event) => void jumpTo(letter, event)}
					>{letter}</a>
				{:else}
					<span class="unavailable" aria-disabled="true" title={`No artists under ${letter}`}>{letter}</span>
				{/if}
			{/each}
		</nav>
		{#if jumpError}<p class="jump-error" role="alert">{jumpError}</p>{/if}

		<div class="index">
			{#each groups as [letter, artists] (letter)}
				<section class="group" id="letter-{letter === '#' ? 'other' : letter}" aria-label={letter}>
					<span class="letter hh-display" aria-hidden="true">{letter}</span>
					<MediaGrid density="compact">
						{#each artists as artist (artist.id)}
							<MediaCard
								href="/artists/{artist.id}"
								title={artist.name}
								subtitle={albumCount(artist.albumCount)}
								coverArt={artist.coverArt}
								portrait
								artist={artist}
								onplay={() => playContainer('artist', artist.id)}
							/>
						{/each}
					</MediaGrid>
				</section>
			{/each}
		</div>

		{#if hasMore || loadingMore || loadError}
			<div class="load-more" bind:this={sentinel}>
				{#if loadingMore}
					<p class="hh-muted" role="status">Loading more artists…</p>
				{:else if loadError}
					<p class="hh-muted" role="alert">{loadError}</p>
					<button class="hh-button" type="button" onclick={() => void loadNextPage()}>Try again</button>
				{/if}
			</div>
		{/if}
	{:else}
		<p class="empty hh-muted">No artists matched “{data.query}”</p>
	{/if}
</div>

<style>
	.page {
		display: grid;
		gap: var(--space-5);
		max-width: var(--grid-max);
	}

	header {
		display: flex;
		align-items: flex-end;
		justify-content: space-between;
		gap: var(--space-5);
		flex-wrap: wrap;
	}

	.filter {
		width: min(20rem, 100%);
	}

	.meta {
		margin: var(--space-1) 0 0;
		font-size: 0.8125rem;
	}

	.jump {
		position: sticky;
		top: 0;
		z-index: 4;
		display: flex;
		flex-wrap: nowrap;
		gap: 2px;
		padding: var(--space-2) 0;
		border-bottom: 1px solid var(--border-hairline);
		background: var(--bg-surface);
		overflow-x: auto;
		overscroll-behavior-x: contain;
		scrollbar-width: none;
	}

	.jump::-webkit-scrollbar {
		display: none;
	}

	.jump a,
	.jump .unavailable {
		flex: none;
		min-width: 1.6rem;
		padding: 0.15rem 0.35rem;
		text-align: center;
		border-radius: var(--r-sm);
		font-family: var(--font-mono);
		font-size: 0.75rem;
		color: var(--text-faint);
		transition:
			color var(--transition),
			background var(--transition);
	}

	.jump .unavailable {
		opacity: 0.3;
	}

	.jump a[aria-busy='true'] {
		color: var(--accent);
	}

	.jump a:hover {
		color: var(--accent);
		text-shadow: var(--glow-text);
	}

	.jump-error {
		margin: calc(-1 * var(--space-3)) 0 0;
		color: var(--danger);
		font-size: 0.8125rem;
	}

	.index {
		display: grid;
		gap: var(--space-4);
	}

	.load-more {
		display: grid;
		justify-items: center;
		gap: var(--space-2);
		min-height: 2rem;
	}

	.load-more p {
		margin: 0;
	}

	/* The letter in the margin, large and quiet. It stays beside its group while
	   the group scrolls. */
	.group {
		display: grid;
		grid-template-columns: 3.5rem minmax(0, 1fr);
		gap: var(--space-3);
		align-items: start;
		/* Clear of the top of the column when a jump lands on it. */
		scroll-margin-top: 3.5rem;
	}

	.letter {
		position: sticky;
		top: 0;
		padding-top: var(--space-2);
		font-size: 2.75rem;
		line-height: 1;
		color: var(--accent);
		opacity: 0.8;
		text-align: center;
	}

	.group + .group {
		padding-top: var(--space-4);
		border-top: 1px solid var(--border-hairline);
	}

	/* A phone: the letter above its group rather than beside it. */
	@media (max-width: 36rem) {
		.group {
			grid-template-columns: minmax(0, 1fr);
			gap: var(--space-2);
		}

		.letter {
			position: static;
			text-align: left;
			font-size: 1.75rem;
			padding: 0 var(--space-1);
		}
	}

	.empty {

		padding: var(--space-7);
		text-align: center;
	}
</style>
