<script lang="ts">
	import { albumTitle } from '#lib/releases.ts';
	import { page as pageState } from '$app/state';
	import Icon from '#lib/components/Icon.svelte';
	import MediaCard from '#lib/components/MediaCard.svelte';
	import MediaGrid from '#lib/components/MediaGrid.svelte';
	import Pager from '#lib/components/Pager.svelte';
	import SectionHeader from '#lib/components/SectionHeader.svelte';
	import SortChips from '#lib/components/SortChips.svelte';
	import Segment from '#lib/components/Segment.svelte';
	import TrackList from '#lib/components/TrackList.svelte';
	import Busy from '#lib/components/Busy.svelte';
	import { playContainer } from '#lib/client/actions.ts';
	import { player } from '#lib/client/player.svelte.ts';
	import { together } from '#lib/client/together.svelte.ts';
	import type { PageData } from './$types';
	import type { BlacklistedView } from './+page.server.ts';

	let { data }: { data: PageData } = $props();

	let view = $state<BlacklistedView | null>(null);
	let failed = $state(false);
	$effect(() => {
		const given = data.view;
		failed = false;
		if (!(given instanceof Promise)) {
			view = given;
			return;
		}
		view = null;
		let current = true;
		given.then(
			(arrived) => {
				if (current) view = arrived;
			},
			() => {
				if (current) failed = true;
			}
		);
		return () => {
			current = false;
		};
	});
	const shown = $derived(view ?? (data.view instanceof Promise ? null : data.view));
	const LABELS = { songs: 'Tracks', albums: 'Albums', artists: 'Artists' } as const;
	const SORT_LABELS = {
		alphabetical: 'A–Z',
		byArtist: 'By artist',
		byAlbum: 'By album',
		byYear: 'By year',
		mostPlayed: 'Most played',
		recentlyAdded: 'Recently added',
		mostAlbums: 'Most albums'
	} as const;
	type Sort = BlacklistedView['sorts'][number];

	function tabHref(tab: BlacklistedView['tabs'][number]): string {
		return `/blacklisted?${new URLSearchParams({ tab })}`;
	}

	function sortHref(sort: Sort): string {
		const params = new URLSearchParams(pageState.url.search);
		params.set('tab', shown!.tab);
		params.set('sort', sort);
		params.delete('page');
		return `/blacklisted?${params}`;
	}

	function pageHref(target: number): string {
		const params = new URLSearchParams(pageState.url.search);
		params.set('tab', shown!.tab);
		params.set('page', String(target));
		params.set('sort', shown!.sort);
		return `/blacklisted?${params}`;
	}

	const pageSongs = $derived(shown?.songs?.items ?? []);
</script>

<svelte:head>
	<title>Blacklisted · Heddohon</title>
</svelte:head>

<div class="page">
	<SectionHeader title="Blacklisted">
		{#snippet actions()}
			{#if pageSongs.length > 0}
				{#if !pageState.data.party}
					<button class="hh-button hh-button--primary" onclick={() => player.playNow(pageSongs)}>
						<Icon name="play" size={16} />
						Play these
					</button>
				{:else if pageState.data.party.access === 'add'}
					<button class="hh-button hh-button--primary" onclick={() => void together.addMany(pageSongs)}>
						<Icon name="queue" size={16} />
						Add these to party queue
					</button>
				{/if}
			{/if}
		{/snippet}
	</SectionHeader>

	{#if !shown}
		<div class="waiting" role="status" aria-label={failed ? 'The music server did not answer' : 'Loading blacklisted items'}>
			{#if failed}
				<p class="hh-muted">The music server did not answer.</p>
			{:else}
				<Busy cell={6} />
			{/if}
		</div>
	{:else if shown.counts.songs + shown.counts.albums + shown.counts.artists === 0}
		<div class="empty">
			<Icon name="ban" size={28} />
			<h2>No blacklisted items</h2>
		</div>
	{:else}
		<div class="bar">
			<Segment
				items={shown.tabs
					.filter((tab) => shown.counts[tab] > 0)
					.map((tab) => ({ value: tab, label: `${LABELS[tab]} ${shown.counts[tab].toLocaleString()}`, href: tabHref(tab) }))}
				value={shown.tab}
				label="Blacklisted type"
			/>
			{#if shown.counts[shown.tab] > 1}
				<SortChips
					sorts={shown.sorts}
					active={shown.sort}
					labels={SORT_LABELS}
					href={sortHref}
					label="Sort blacklisted items"
				/>
			{/if}
		</div>

		{#if shown.songs}
			<TrackList songs={shown.songs.items} variant="artwork" showAlbum />
			<Pager {...shown.songs} href={pageHref} label="Blacklisted track pages" noun="tracks" />
		{:else if shown.albums}
			<MediaGrid density={data.settings.gridSize}>
				{#each shown.albums.items as album (album.id)}
					<MediaCard
						href="/albums/{album.id}"
						title={albumTitle(album, pageState.data.settings.showAlbumVersion)}
						subtitle={album.artist}
						coverArt={album.coverArt}
						transitionId={album.id}
						album={album}
						onplay={() => playContainer('album', album.id)}
					/>
				{/each}
			</MediaGrid>
			<Pager {...shown.albums} href={pageHref} label="Blacklisted album pages" noun="albums" />
		{:else if shown.artists}
			<MediaGrid density="compact">
				{#each shown.artists.items as artist (artist.id)}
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
			<Pager {...shown.artists} href={pageHref} label="Blacklisted artist pages" noun="artists" />
		{/if}
	{/if}
</div>

<style>
	.page {
		display: grid;
		gap: var(--space-4);
		max-width: var(--grid-max);
	}

	.bar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		flex-wrap: wrap;
		gap: var(--space-2);
		border-bottom: 1px solid var(--border-hairline);
		padding-bottom: var(--space-2);
	}

	.waiting {
		display: grid;
		place-items: center;
		min-height: 12rem;
		color: var(--text-faint);
	}

	.empty {
		padding: var(--space-7);
		display: grid;
		justify-items: center;
		gap: var(--space-2);
		text-align: center;
		color: var(--text-faint);
		border: 1px solid var(--border-hairline);
		border-radius: var(--r-lg);
	}
</style>
