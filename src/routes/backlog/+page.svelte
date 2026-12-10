<script lang="ts">
	import { page } from '$app/state';
	import { albumTitle } from '#lib/releases.ts';
	import { playContainer } from '#lib/client/actions.ts';
	import { player } from '#lib/client/player.svelte.ts';
	import { together } from '#lib/client/together.svelte.ts';
	import Busy from '#lib/components/Busy.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import MediaCard from '#lib/components/MediaCard.svelte';
	import MediaGrid from '#lib/components/MediaGrid.svelte';
	import Pager from '#lib/components/Pager.svelte';
	import SectionHeader from '#lib/components/SectionHeader.svelte';
	import Segment from '#lib/components/Segment.svelte';
	import TrackList from '#lib/components/TrackList.svelte';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();
	type View = Awaited<PageData['view']>;
	let view = $state<View | null>(null);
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
			(result) => { if (current) view = result; },
			() => { if (current) failed = true; }
		);
		return () => { current = false; };
	});
	const shown = $derived(view ?? (data.view instanceof Promise ? null : data.view));
	const labels = { songs: 'Tracks', albums: 'Albums', artists: 'Artists' } as const;
	const tabs = ['songs', 'albums', 'artists'] as const;
	function pageHref(target: number): string {
		return `/backlog?${new URLSearchParams({ tab: shown!.tab, page: String(target) })}`;
	}
</script>

<svelte:head><title>Backlog · Heddohon</title></svelte:head>

<div class="page">
	<SectionHeader title="Backlog">
		{#snippet actions()}
			{#if shown?.songs?.items.length}
				{#if !page.data.party}
					<button class="hh-button hh-button--primary" onclick={() => player.playNow(shown!.songs!.items)}>
						<Icon name="play" size={16} /> Play these
					</button>
				{:else if page.data.party.access === 'add'}
					<button class="hh-button hh-button--primary" onclick={() => void together.addMany(shown!.songs!.items)}>
						<Icon name="queue" size={16} /> Add these to party queue
					</button>
				{/if}
			{/if}
		{/snippet}
	</SectionHeader>
	{#if !shown}
		<div class="waiting" role="status" aria-label={failed ? 'The music server did not answer' : 'Loading backlog'}>
			{#if failed}<p class="hh-muted">The music server did not answer.</p>{:else}<Busy cell={6} />{/if}
		</div>
	{:else if shown.counts.songs + shown.counts.albums + shown.counts.artists === 0}
		<div class="empty"><Icon name="bookmark" size={28} /><h2>No backlogged items</h2></div>
	{:else}
		<div class="bar">
			<Segment
				items={tabs.filter((tab) => shown.counts[tab] > 0).map((tab) => ({
					value: tab, label: `${labels[tab]} ${shown.counts[tab].toLocaleString()}`,
					href: `/backlog?${new URLSearchParams({ tab })}`
				}))}
				value={shown.tab}
				label="Backlog type"
			/>
		</div>
		{#if shown.songs}
			<TrackList songs={shown.songs.items} variant="artwork" showAlbum />
			<Pager {...shown.songs} href={pageHref} label="Backlog track pages" noun="tracks" />
		{:else if shown.albums}
			<MediaGrid density={data.settings.gridSize}>
				{#each shown.albums.items as album (album.id)}
					<MediaCard href="/albums/{album.id}" title={albumTitle(album, data.settings.showAlbumVersion)}
						subtitle={album.artist} coverArt={album.coverArt} transitionId={album.id}
						{album} onplay={() => playContainer('album', album.id)} />
				{/each}
			</MediaGrid>
			<Pager {...shown.albums} href={pageHref} label="Backlog album pages" noun="albums" />
		{:else if shown.artists}
			<MediaGrid density="compact">
				{#each shown.artists.items as artist (artist.id)}
					<MediaCard href="/artists/{artist.id}" title={artist.name}
						subtitle={artist.albumCount ? `${artist.albumCount} albums` : null}
						coverArt={artist.coverArt} portrait {artist} onplay={() => playContainer('artist', artist.id)} />
				{/each}
			</MediaGrid>
			<Pager {...shown.artists} href={pageHref} label="Backlog artist pages" noun="artists" />
		{/if}
	{/if}
</div>

<style>
	.page { display: grid; gap: var(--space-4); max-width: var(--grid-max); }
	.bar { display: flex; gap: var(--space-2); border-bottom: 1px solid var(--border-hairline); padding-bottom: var(--space-2); }
	.waiting { display: grid; place-items: center; min-height: 12rem; color: var(--text-faint); }
	.empty { padding: var(--space-7); display: grid; justify-items: center; gap: var(--space-2); text-align: center; color: var(--text-faint); border: 1px solid var(--border-hairline); border-radius: var(--r-lg); }
</style>
