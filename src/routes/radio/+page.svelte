<script lang="ts">
	/**
	 * Internet radio: the stations the music server lists. A station plays as
	 * a queue of one live item (`client/radio.ts`), through this server
	 * (`server/radio.ts`).
	 */
	import Icon from '#lib/components/Icon.svelte';
	import Cover from '#lib/components/Cover.svelte';
	import { player } from '#lib/client/player.svelte.ts';
	import { radioSongId, stationSong } from '#lib/client/radio.ts';
	import { squareJpeg } from '#lib/client/image.ts';
	import type { RadioStation } from '#lib/types.ts';
	import type { PageData } from './$types';
	import Rise from '#lib/components/Rise.svelte';

	let { data }: { data: PageData } = $props();
	let covers = $state<Record<string, string | null>>({});
	let busy = $state<string | null>(null);
	let coverError = $state<{ id: string; message: string } | null>(null);

	function coverOf(station: RadioStation): string | null {
		return Object.hasOwn(covers, station.id) ? covers[station.id] : station.coverArt;
	}

	async function changeCover(station: RadioStation, event: Event) {
		const input = event.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		input.value = '';
		if (!file || busy) return;
		busy = station.id;
		coverError = null;
		try {
			const picture = await squareJpeg(file, 1024, 1024 * 1024);
			if (!picture) throw new Error('That image could not be prepared as a square cover under 1 MB.');
			const response = await fetch(`/api/radio/${encodeURIComponent(station.id)}/cover`, {
				method: 'PUT',
				headers: { 'content-type': 'image/jpeg' },
				body: picture
			});
			const result = (await response.json()) as { coverArt?: string; message?: string };
			if (!response.ok || !result.coverArt) throw new Error(result.message ?? `Request failed (${response.status})`);
			covers[station.id] = result.coverArt;
			player.setRadioCover(radioSongId(station), result.coverArt);
		} catch (err) {
			coverError = { id: station.id, message: err instanceof Error ? err.message : 'Could not save this station cover' };
		} finally {
			busy = null;
		}
	}

	async function removeCover(station: RadioStation) {
		if (busy) return;
		busy = station.id;
		coverError = null;
		try {
			const response = await fetch(`/api/radio/${encodeURIComponent(station.id)}/cover`, { method: 'DELETE' });
			if (!response.ok) {
				const result = (await response.json()) as { message?: string };
				throw new Error(result.message ?? `Request failed (${response.status})`);
			}
			covers[station.id] = null;
			player.setRadioCover(radioSongId(station), null);
		} catch (err) {
			coverError = { id: station.id, message: err instanceof Error ? err.message : 'Could not remove this station cover' };
		} finally {
			busy = null;
		}
	}

	const isCurrent = (station: RadioStation) => player.current?.id === radioSongId(station);

	function tune(station: RadioStation) {
		// The station already playing is paused and resumed, not fetched again.
		if (isCurrent(station)) void player.toggle();
		else void player.playNow([stationSong({ ...station, coverArt: coverOf(station) })]);
	}

	/** A station's page as its host, which is what fits on the row. */
	const hostOf = (url: string) => new URL(url).hostname.replace(/^www\./, '');
</script>

<svelte:head>
	<title>Radio · Heddohon</title>
</svelte:head>

<div class="page">
	<header>
		<h1>Radio</h1>
		<p class="meta hh-numeric hh-muted">
			{data.stations.length} station{data.stations.length === 1 ? '' : 's'}
		</p>
	</header>

	{#if data.stations.length === 0}
		<p class="hh-muted empty">No radio stations.</p>
	{:else}
		<Rise>
			<ul class="stations">
				{#each data.stations as station (station.id)}
					{@const current = isCurrent(station)}
					<li class="station" class:current>
						<button
							class="tune"
							onclick={() => tune(station)}
							aria-label="{current && player.engaged ? 'Pause' : 'Play'} {station.name}"
						>
							<span class="art"><Cover coverArt={coverOf(station)} size={96} alt="" radius="var(--r-sm)" /></span>
							<span class="glyph">
								<Icon name={current && player.engaged ? 'pause' : 'play'} size={16} />
							</span>
							<span class="name hh-truncate">{station.name}</span>
						</button>
						{#if station.homePage}
							<!-- Another site: a new tab, told nothing about this one. -->
							<a class="home hh-muted hh-truncate" href={station.homePage} target="_blank" rel="noopener noreferrer">
								{hostOf(station.homePage)}
							</a>
						{/if}
						<div class="cover-controls">
							<label class="hh-button hh-button--ghost cover-label" class:disabled={busy !== null}>
								<input
									class="cover-file"
									type="file"
									accept="image/*"
									aria-label="Choose image for {station.name}"
									disabled={busy !== null}
									onchange={(event) => changeCover(station, event)}
								/>
								{busy === station.id ? 'Saving…' : coverOf(station) ? 'Change image' : 'Add image'}
							</label>
							{#if coverOf(station)}
								<button class="hh-button hh-button--ghost" type="button" disabled={busy !== null} aria-label="Remove image for {station.name}" onclick={() => removeCover(station)}>Remove</button>
							{/if}
						</div>
						{#if coverError?.id === station.id}
							<p class="cover-error" role="alert">{coverError.message}</p>
						{/if}
					</li>
				{/each}
			</ul>
		</Rise>
	{/if}
</div>

<style>
	.page {
		display: grid;
		gap: var(--space-5);
		max-width: 56rem;
	}

	header {
		display: grid;
		gap: var(--space-1);
	}

	h1 {
		margin: 0;
		font-size: 2.25rem;
		letter-spacing: -0.02em;
		color: var(--text-strong);
	}

	.meta {
		margin: 0;
		font-size: 0.8125rem;
	}

	.stations {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
	}

	.station {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto auto;
		align-items: center;
		gap: var(--space-4);
		border-bottom: 1px solid var(--border-hairline);
	}

	.tune {
		display: grid;
		grid-template-columns: 3rem auto minmax(0, 1fr);
		align-items: center;
		gap: var(--space-3);
		padding: var(--space-3) var(--space-2);
		text-align: left;
		color: var(--text-default);
		border-radius: var(--r-sm);
		transition: background var(--transition);
	}

	.art {
		width: 3rem;
	}

	.cover-controls {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-1);
	}

	.cover-label {
		position: relative;
		cursor: pointer;
	}

	.cover-label.disabled {
		opacity: 0.5;
		cursor: default;
	}

	.cover-label:focus-within {
		outline: 2px solid var(--accent);
		outline-offset: 2px;
	}

	.cover-file {
		position: absolute;
		width: 1px;
		height: 1px;
		opacity: 0;
	}

	.cover-error {
		grid-column: 1 / -1;
		margin: 0 0 var(--space-2);
		color: var(--text-default);
	}

	@media (max-width: 40rem) {
		.station {
			grid-template-columns: minmax(0, 1fr);
			gap: var(--space-1);
		}

		.home {
			padding-left: var(--space-2);
		}

		.cover-controls {
			padding: 0 var(--space-2) var(--space-2);
		}
	}

	.tune:hover {
		background: color-mix(in srgb, var(--accent) 8%, transparent);
	}

	.glyph {
		width: 2.25rem;
		height: 2.25rem;
		border-radius: 50%;
		display: grid;
		place-items: center;
		border: 1px solid var(--border-strong);
		color: var(--text-muted);
	}

	.station.current .glyph {
		color: var(--accent);
		border-color: var(--accent);
	}

	.name {
		font-size: 1rem;
		font-weight: 600;
		color: var(--text-strong);
	}

	.station.current .name {
		color: var(--accent);
	}

	.home {
		font-size: 0.8125rem;
		max-width: 16rem;
		padding-right: var(--space-2);
	}

	.home:hover {
		color: var(--text-default);
		text-decoration: underline;
		text-underline-offset: 3px;
	}

	.empty {
		margin: 0;
		font-size: 0.8125rem;
		max-width: 62ch;
	}
</style>
