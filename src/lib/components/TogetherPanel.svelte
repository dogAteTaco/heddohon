<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import { formatDuration } from '#lib/client/format.ts';
	import { guestVolume, keepGuestVolume, volumeSettable } from '#lib/client/guest-volume.ts';
	import { together } from '#lib/client/together.svelte.ts';
	import { player } from '#lib/client/player.svelte.ts';
	import type { Song } from '#lib/types.ts';
	import type { PartyModeView, PartyState, QueueRow } from '#lib/server/together.ts';
	import ElasticSlider from './bits/ElasticSlider.svelte';
	import Cover from './Cover.svelte';
	import Icon from './Icon.svelte';
	import TrackList from './TrackList.svelte';

	let {
		party,
		volumeLimit = 1
	}: { party: PartyModeView; volumeLimit?: number } = $props();

	let current = $state<PartyState | null>(untrack(() => party.state));
	let queue = $state<QueueRow[]>(untrack(() => party.queue));
	let queueTotal = $state(untrack(() => party.queueTotal));
	let queueOpen = $state(true);
	let access = $state(untrack(() => party.access));
	let listeners = $state(0);
	let memberName = $state('');
	let position = $state(untrack(() => current?.position ?? 0));
	let skew = 0;
	let audio = $state<HTMLAudioElement | null>(null);
	let volume = $state(1);
	let canSetVolume = $state(false);
	let listenerId: string | null = null;
	let joined = false;
	let removed = $state(false);
	let ended = $state(false);
	let audioBlocked = $state(false);
	let problem = $state<string | null>(null);

	const base = $derived(party.url);
	const coverUrl = $derived(current?.coverArt ? `${base}/cover?song=${encodeURIComponent(current.songId)}&size=512` : null);
	const queueSongs = $derived(
		queue.map(
			(row): Song => ({
				id: row.songId,
				title: row.title,
				albumId: null,
				album: row.album ?? null,
				artistId: null,
				artist: row.artist,
				albumArtist: null,
				duration: row.duration ?? 0,
				track: null,
				disc: null,
				year: null,
				genre: null,
				coverArt: row.coverArt ?? null,
				starred: false,
				starredAt: null,
				playCount: null,
				rating: null,
				createdAt: null,
				lastPlayedAt: null,
				quality: {
					format: null,
					bitrateKbps: null,
					bitDepth: null,
					sampleRateHz: null,
					channels: null,
					sizeBytes: null,
					highResolution: false,
					lossless: false
				},
				replayGain: null,
				addedBy: row.by ? { entry: row.entry ?? row.songId, name: row.by.name } : undefined
			})
		)
	);
	const reactions = ['🔥', '❤️', '👏', '😂', '🎉'];

	function partyCover(song: Song, size: number): string | null {
		return song.coverArt ? `${base}/cover?art=${encodeURIComponent(song.coverArt)}&size=${size}` : null;
	}

	function expected(): number {
		if (!current) return 0;
		const elapsed = current.playing ? Math.max(0, Date.now() - skew - current.at) / 1000 : 0;
		return Math.min(current.position + elapsed, current.duration || Infinity);
	}

	async function follow(force = false): Promise<void> {
		const element = audio;
		if (!joined || !element) return;
		if (audioBlocked && !force) return;
		if (!current || ended || removed) {
			element.pause();
			return;
		}
		const src = `${base}/stream?song=${encodeURIComponent(current.songId)}`;
		if (element.getAttribute('src') !== src) {
			element.src = src;
			element.currentTime = expected();
		} else if (Math.abs(element.currentTime - expected()) > 0.75) {
			element.currentTime = expected();
		}
		if (current.playing && element.paused) {
			await element.play().then(
				() => {
					audioBlocked = false;
					problem = null;
				},
				(err) => {
					if (err instanceof DOMException && err.name === 'NotAllowedError') {
						audioBlocked = true;
						problem = 'The browser blocked shared playback. Start audio to continue.';
					}
				}
			);
		} else if (!current.playing && !element.paused) element.pause();
	}

	async function enroll(id: string): Promise<void> {
		listenerId = id;
		const response = await fetch(`${base}/join`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ listener: id })
		}).catch(() => null);
		if (!response?.ok) {
			problem = (await response?.json().catch(() => null))?.message ?? 'Could not join the listening party.';
			return;
		}
		memberName = ((await response.json()).member as { name?: string }).name ?? '';
		joined = true;
		if (!(await together.refreshJoined())) {
			joined = false;
			problem = 'The app could not confirm your party membership.';
			return;
		}
		problem = null;
		void follow();
	}

	async function react(emoji: string): Promise<void> {
		if (!listenerId) return;
		await fetch(`${base}/react`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ listener: listenerId, emoji })
		}).catch(() => undefined);
	}

	onMount(() => {
		volume = guestVolume();
		canSetVolume = volumeSettable();
		const source = new EventSource(`${base}/events`);
		source.addEventListener('hello', (event) => {
			const hello = JSON.parse((event as MessageEvent).data) as { id: string };
			void enroll(hello.id);
		});
		source.addEventListener('state', (event) => {
			const message = JSON.parse((event as MessageEvent).data) as { now: number; state: PartyState | null };
			skew = Date.now() - message.now;
			current = message.state;
			void follow();
		});
		source.addEventListener('queue', (event) => {
			const message = JSON.parse((event as MessageEvent).data) as { queue: QueueRow[]; total: number };
			queue = message.queue;
			queueTotal = message.total;
		});
		source.addEventListener('access', (event) => (access = (JSON.parse((event as MessageEvent).data) as { access: typeof access }).access));
		source.addEventListener('listeners', (event) => (listeners = (JSON.parse((event as MessageEvent).data) as { count: number }).count));
		source.addEventListener('reaction', (event) => {
			const message = JSON.parse((event as MessageEvent).data) as { emoji: string };
			together.float(message.emoji);
		});
		source.onerror = () => {
			if (!removed && !ended) problem = 'Reconnecting to the listening party…';
		};
		source.addEventListener('removed', () => {
			removed = true;
			joined = false;
			audio?.pause();
			source.close();
		});
		source.addEventListener('ended', () => {
			ended = true;
			joined = false;
			audio?.pause();
			source.close();
		});
		const drift = setInterval(() => {
			position = expected();
			void follow();
		}, 1000);
		return () => {
			source.close();
			clearInterval(drift);
			audio?.pause();
		};
	});

	$effect(() => {
		if (audio) audio.volume = volume * volumeLimit;
	});
</script>

<section class="party-player" aria-label="Listening party">
	<header class="heading">
		<div>
			<p class="hh-eyebrow">Listening together{listeners > 0 ? ` · ${listeners} here` : ''}</p>
			{#if memberName}<p class="hh-muted who">Joined as {memberName}</p>{/if}
		</div>
		<div class="heading-actions">
			<button
				class="hh-button queue-toggle"
				type="button"
				aria-expanded={queueOpen}
				aria-label={queueOpen ? 'Hide shared queue' : 'Show shared queue'}
				onclick={() => (queueOpen = !queueOpen)}
			>
				<Icon name="queue" size={16} />
				Queue{queueTotal ? ` · ${queueTotal}` : ''}
			</button>
			<form method="POST" action="/api/together/leave">
				<button class="hh-button leave" type="submit">Leave</button>
			</form>
			<button class="hh-button hide" type="button" aria-label="Hide party player" onclick={() => player.togglePanel()}>
				<Icon name="chevron-right" size={18} />
			</button>
		</div>
	</header>

	{#if removed}
		<p class="problem" role="alert">The host removed you from this party.</p>
	{:else if ended}
		<p class="hh-muted">This listening party has ended.</p>
	{:else}
		<div class="now">
			{#if coverUrl}<Cover coverArt={current?.coverArt} source={coverUrl} size={512} alt="" radius="var(--r-lg)" />{:else}<div class="blank"><Icon name="album" size={28} /></div>{/if}
			<div class="track">
				<p class="title hh-truncate">{current?.title ?? 'Waiting for the host'}</p>
				{#if current?.artist}<p class="artist hh-truncate">{current.artist}</p>{/if}
				{#if current}
					<p class="time hh-muted hh-numeric">{current.playing ? '' : 'Paused · '}{formatDuration(position)} / {formatDuration(current.duration)}</p>
				{/if}
			</div>
		</div>

		{#if canSetVolume}
			<div class="volume">
				<ElasticSlider
					swell={false}
					bind:value={volume}
					startingValue={0}
					maxValue={1}
					isStepped
					stepSize={0.05}
					label="Party volume"
					onchange={keepGuestVolume}
				/>
			</div>
		{/if}

		<div class="reactions" role="group" aria-label="React to the party">
			{#each reactions as emoji (emoji)}
				<button class="reaction" type="button" onclick={() => react(emoji)} aria-label="Send {emoji}">{emoji}</button>
			{/each}
		</div>

		{#if problem}<p class="problem" role="alert">{problem}</p>{/if}
		{#if audioBlocked}
			<button class="hh-button start-audio" type="button" onclick={() => void follow(true)}>Start audio</button>
		{/if}
	{/if}

	{#if queueOpen}
		<section class="queue" aria-label="Shared queue">
			<h2 class="hh-eyebrow">Up next</h2>
			{#if queue.length === 0}
				<p class="hh-muted empty">Nothing is queued.</p>
			{:else}
				<TrackList
					songs={queueSongs}
					variant="artwork"
					showAlbum
					showQuality={false}
					displayOnly
					coverSource={partyCover}
				/>
				{#if queueTotal > queue.length}<p class="hh-muted empty">and {queueTotal - queue.length} more</p>{/if}
			{/if}
			{#if access !== 'add'}<p class="hh-muted note">The host has set this party to listen-only.</p>{/if}
		</section>
	{/if}
</section>

<audio bind:this={audio} class="party-audio" preload="auto"></audio>

<style>
	.party-player {
		display: flex;
		flex-direction: column;
		gap: var(--space-4);
		height: 100%;
		min-height: 0;
		padding: var(--space-5);
		color: var(--text-default);
	}

	.heading,
	.heading-actions {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-2);
	}

	.heading p,
	.queue h2,
	.track p {
		margin: 0;
	}

	.who,
	.time,
	.empty,
	.note {
		font-size: 0.8125rem;
	}

	.leave,
	.queue-toggle,
	.hide {
		padding: 0.4rem 0.7rem;
		border-radius: var(--r-md);
		font-size: 0.8125rem;
	}

	.hide {
		display: none;
	}

	.now {
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(0, 1.2fr);
		align-items: center;
		gap: var(--space-4);
		min-width: 0;
	}

	.blank {
		display: grid;
		place-items: center;
		aspect-ratio: 1;
		border-radius: var(--r-lg);
		background: var(--bg-sunken);
		color: var(--text-muted);
	}

	.track {
		min-width: 0;
	}

	.title {
		color: var(--text-strong);
		font-size: 1.05rem;
		font-weight: 600;
	}

	.artist {
		color: var(--text-default);
	}

	.time {
		margin-top: var(--space-2) !important;
	}

	.volume {
		width: 100%;
	}

	.reactions {
		display: flex;
		gap: var(--space-2);
	}

	.reaction {
		display: grid;
		place-items: center;
		width: 2.4rem;
		height: 2.4rem;
		border: 1px solid var(--border-hairline);
		border-radius: 50%;
		background: var(--control-face);
		font-size: 1.1rem;
	}

	.queue {
		flex: 1;
		display: grid;
		align-content: start;
		gap: var(--space-2);
		min-height: 0;
		overflow-y: auto;
		padding: var(--space-3);
		border: 1px solid var(--border-hairline);
		border-radius: var(--r-lg);
		background: var(--bg-sunken);
	}

	.problem {
		margin: 0;
		color: var(--danger);
		font-size: 0.8125rem;
	}

	.start-audio {
		justify-self: start;
		padding: 0.45rem 0.75rem;
		border-radius: var(--r-md);
		font-size: 0.8125rem;
	}

	@media (max-width: 60rem) {
		.party-player {
			grid-template-rows: auto auto auto auto minmax(0, 1fr);
			padding: var(--space-4);
		}

		.hide {
			display: inline-flex;
		}
	}
</style>
