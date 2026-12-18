<script lang="ts">
	import { albumTitle } from '#lib/releases.ts';
	import { goto } from '$app/navigation';
	import { untrack } from 'svelte';
	import SearchBar from '#lib/components/SearchBar.svelte';
	import MediaCard from '#lib/components/MediaCard.svelte';
	import MediaGrid from '#lib/components/MediaGrid.svelte';
	import SectionHeader from '#lib/components/SectionHeader.svelte';
	import TrackList from '#lib/components/TrackList.svelte';
	import Switch from '#lib/components/Switch.svelte';
	import { playContainer } from '#lib/client/actions.ts';
	import { playlistPicker } from '#lib/client/playlists.svelte.ts';
	import type { PageData } from './$types';
	import Rise from '#lib/components/Rise.svelte';

	let { data }: { data: PageData } = $props();

	let value = $state(untrack(() => data.query));
	let showBlacklisted = $state(untrack(() => data.showBlacklisted));
	let input = $state<HTMLInputElement | null>(null);
	let timer: ReturnType<typeof setTimeout> | null = null;
	/** The query this field last sent; its results arriving must not rewrite the field. */
	let sent = untrack(() => data.query);

	// Back/forward navigation or a link changes the query without touching the
	// field. Results for what was typed here leave the field alone: it may have
	// moved on while they loaded, and writing the older query back would drop
	// what was typed since.
	$effect(() => {
		if (data.query !== sent) value = sent = data.query;
		showBlacklisted = data.showBlacklisted;
	});

	/** Typed but not yet answered: the results on screen are for an older query. */
	const searching = $derived(value.trim().length >= 2 && value.trim() !== data.query);

	$effect(() => {
		input?.focus();
	});

	$effect(() => playlistPicker.setFocusTarget(() => input));

	/** Debounced, so typing does not send a request per character, and pushed through the URL, so back/forward move between searches. */
	function onInput() {
		if (timer) clearTimeout(timer);
		const next = value;
		timer = setTimeout(() => {
			sent = next.trim();
			const params = new URLSearchParams();
			if (sent) params.set('q', sent);
			if (showBlacklisted) params.set('showBlacklisted', '1');
			const query = params.toString();
			const target = query ? `/search?${query}` : '/search';
			void goto(target, { reset: false, replace: true });
		}, 1000);
	}

	function setShowBlacklisted(show: boolean) {
		if (timer) clearTimeout(timer);
		showBlacklisted = show;
		const searchTerm = value.trim();
		const params = new URLSearchParams();
		if (searchTerm) params.set('q', searchTerm);
		if (show) params.set('showBlacklisted', '1');
		const queryString = params.toString();
		void goto(queryString ? `/search?${queryString}` : '/search', { reset: false, replace: true });
	}

	const { songs, albums, artists } = $derived(data.results);
	const nothing = $derived(
		data.searched && songs.length === 0 && albums.length === 0 && artists.length === 0
	);
</script>

<svelte:head>
	<title>{data.query ? `${data.query} · Search` : 'Search'} · Heddohon</title>
</svelte:head>

<div class="page">
	<SearchBar bind:input bind:value {searching} oninput={onInput} />

	{#if data.canShowBlacklisted}
		<label class="blacklisted-toggle">
			<span>Show blacklisted results</span>
			<Switch label="Show blacklisted results" checked={showBlacklisted} onchange={setShowBlacklisted} />
		</label>
	{/if}

	{#if !data.searched}
		<!-- Somewhere to go before anything is typed. Streamed; see the loader. -->
		{#await data.genres then genres}
			{#if genres.length > 0}
				<section>
					<SectionHeader title="Browse by genre" href="/genres" />
					<Rise>
						<div class="genres">
							{#each genres as genre (genre.id)}
								<a class="genre hh-glass" href="/genres/{encodeURIComponent(genre.id)}">
									<span class="genre-name">{genre.name}</span>
									<span class="genre-count hh-numeric hh-muted">
										{genre.albumCount} {genre.albumCount === 1 ? 'album' : 'albums'}
									</span>
								</a>
							{/each}
						</div>
					</Rise>
				</section>
			{/if}
		{/await}
	{:else if nothing}
		<p class="hint hh-muted">Nothing matched “{data.query}”.</p>
	{:else}
		{#if artists.length > 0}
			<section>
				<SectionHeader title="Artists" />
				<MediaGrid density="compact">
					{#each artists as artist (artist.id)}
						<MediaCard
							href="/artists/{artist.id}"
							title={artist.name}
							subtitle={artist.albumCount ? `${artist.albumCount} albums` : null}
							coverArt={artist.coverArt}
							portrait
							artist={artist}
							onplay={() => playContainer('artist', artist.id)}
						/>
					{/each}
				</MediaGrid>
			</section>
		{/if}

		{#if albums.length > 0}
			<section>
				<SectionHeader title="Albums" />
				<MediaGrid density={data.settings.gridSize}>
					{#each albums as album (album.id)}
						<MediaCard
							href="/albums/{album.id}"
							title={albumTitle(album, data.settings.showAlbumVersion)}
							subtitle={[album.artist, album.year].filter(Boolean).join(' · ')}
							coverArt={album.coverArt}
					transitionId={album.id}
					album={album}
							onplay={() => playContainer('album', album.id)}
						/>
					{/each}
				</MediaGrid>
			</section>
		{/if}

		{#if songs.length > 0}
			<section>
				<SectionHeader title="Tracks" />
				<TrackList {songs} variant="artwork" showAlbum />
			</section>
		{/if}
	{/if}
</div>

<style>
	.page {
		display: grid;
		gap: var(--space-6);
		max-width: var(--grid-max);
	}

	@media (prefers-reduced-motion: reduce) {
	}

	/*
	 * The genres before a search, two across on a phone and as many as fit
	 * wider. Glass like the Library page's doors, with the name set large, as
	 * the genres page sets its largest.
	 */
	.genres {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(min(100%, 10rem), 1fr));
		gap: var(--space-2);
	}

	.genre {
		display: grid;
		align-content: space-between;
		gap: var(--space-3);
		min-height: 5.5rem;
		padding: var(--space-3) var(--space-4);
		border-radius: var(--r-lg);
		transition: scale var(--dur-press) var(--ease-out);
	}

	.genre:active {
		scale: 0.97;
	}

	.genre-name {
		font-family: var(--font-display);
		font-size: 1.125rem;
		font-weight: 600;
		line-height: 1.15;
		color: var(--text-strong);
		text-shadow: var(--text-shade);
		overflow-wrap: anywhere;
	}

	.genre:hover .genre-name {
		color: var(--glow-color);
		text-shadow: var(--glow-text);
	}

	.genre-count {
		font-size: 0.75rem;
	}

	.hint {
		padding: var(--space-6) 0;
	}

	.blacklisted-toggle {
		display: flex;
		align-items: center;
		justify-content: flex-end;
		gap: var(--space-3);
		color: var(--text-muted);
		font-size: 0.875rem;
	}

</style>
