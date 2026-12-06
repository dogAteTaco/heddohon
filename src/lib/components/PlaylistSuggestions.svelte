<script lang="ts">
	import { untrack } from 'svelte';
	import type { Song } from '#lib/types.ts';
	import { player } from '#lib/client/player.svelte.ts';
	import { addTracksToPlaylist } from '#lib/client/playlists.svelte.ts';
	import Icon from './Icon.svelte';
	import SectionHeader from './SectionHeader.svelte';
	import TrackList from './TrackList.svelte';

	let {
		playlistId,
		groups,
		onadded
	}: {
		playlistId: string;
		groups: { title: string; songs: Song[] }[];
		onadded: (song: Song) => void;
	} = $props();

	let adding = $state<string | null>(null);
	let added = $state(new Set<string>());
	let error = $state<string | null>(null);
	let searching = $state<string | null>(null);
	let shownGroups = $state(untrack(() => groups));
	let seenIds = $state(new Set(untrack(() => groups).flatMap((group) => group.songs.map((song) => song.id))));
	let noMore = $state(new Set<string>());

	async function add(song: Song) {
		if (adding || added.has(song.id)) return;
		adding = song.id;
		error = null;
		try {
			await addTracksToPlaylist(playlistId, [song.id]);
			added = new Set([...added, song.id]);
			onadded(song);
		} catch (err) {
			error = err instanceof Error ? err.message : 'Could not add that song to the playlist.';
		} finally {
			adding = null;
		}
	}

	async function findMore(groupTitle: string) {
		if (searching) return;
		searching = groupTitle;
		error = null;
		noMore = new Set([...noMore].filter((title) => title !== groupTitle));
		try {
			const response = await fetch(`/api/playlists/${encodeURIComponent(playlistId)}/suggestions`, {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ excludeIds: [...seenIds], group: groupTitle })
			});
			const payload = (await response.json().catch(() => null)) as
				| { groups: { title: string; songs: Song[] }[]; message?: string }
				| null;
			if (!response.ok) throw new Error(payload?.message ?? `Request failed (${response.status})`);
			if (!payload || !Array.isArray(payload.groups)) throw new Error('Invalid recommendations response');

			const fresh = payload.groups.find((group) => group.title === groupTitle)?.songs.filter((song) => !seenIds.has(song.id)) ?? [];
			seenIds = new Set([...seenIds, ...fresh.map((song) => song.id)]);
			shownGroups = shownGroups.map((group) =>
				group.title === groupTitle ? { ...group, songs: fresh } : group
			);
			if (fresh.length === 0) noMore = new Set([...noMore, groupTitle]);
		} catch (err) {
			error = err instanceof Error ? err.message : 'Could not find more recommendations.';
		} finally {
			searching = null;
		}
	}
</script>

<section class="suggestions" aria-label="Playlist suggestions">
		<SectionHeader title="You might like" />
		<p class="intro hh-muted">Songs from your library, matched by sound, artists, and genres.</p>
		{#if error}<p class="error" role="alert">{error}</p>{/if}

		{#if shownGroups.length === 0}
			<p class="hh-muted" role="status">No recommendations are available yet.</p>
		{/if}

		{#each shownGroups as group (group.title)}
			<div class="group">
				<SectionHeader title={group.title}>
					{#snippet actions()}
						<button
							class="hh-button refresh"
							type="button"
							onclick={() => void findMore(group.title)}
							disabled={searching !== null}
							aria-label="Refresh {group.title} recommendations"
							title="Find more {group.title.toLocaleLowerCase()} recommendations"
							aria-busy={searching === group.title}
						>
							<Icon name="shuffle" size={16} />
						</button>
					{/snippet}
				</SectionHeader>
				{#if noMore.has(group.title)}
					<p class="hh-muted no-more" role="status">No more suggestions found for this section.</p>
				{/if}
				{#if group.songs.length > 0}
					<TrackList
						songs={group.songs}
						variant="artwork"
						showAlbum
						showYear
						onplay={(song) => player.playNow([song])}
						onadd={(song) => void add(song)}
						addingSongId={adding}
						addedSongIds={added}
					/>
				{/if}
			</div>
		{/each}
</section>

<style>
	.suggestions {
		min-width: 0;
	}

	.intro {
		margin: calc(-1 * var(--space-2)) 0 var(--space-4);
		font-size: 0.875rem;
	}

	.group + .group {
		margin-top: var(--space-5);
	}

	.group :global(.section-header) {
		margin-bottom: var(--space-2);
	}

	.error {
		margin: 0 0 var(--space-3);
		color: var(--danger);
		font-size: 0.875rem;
	}

	.no-more {
		margin: 0 0 var(--space-2);
		font-size: 0.8125rem;
	}

	.refresh {
		width: 2rem;
		height: 2rem;
		padding: 0;
		border-radius: 50%;
	}

	.refresh:disabled {
		opacity: 0.5;
		cursor: default;
	}
</style>
