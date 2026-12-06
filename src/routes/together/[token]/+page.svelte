<script lang="ts">
	/**
	 * A listen-together link: what the host plays, at the same moment, for a
	 * visitor with no account. `server/together.ts` has how it works.
	 *
	 * The page follows the host from the moment it opens. The sound starts on
	 * "Join", since a browser plays nothing a visitor has not pressed for. From
	 * then the audio follows each report: the track, playing or paused, and the
	 * position, corrected when it has drifted more than 0.75 seconds.
	 *
	 * A visitor signed in on the host's music server joins as a member with the
	 * same press. Once the host allows additions, members and guests browse the
	 * host's catalog and can add tracks, but only the host controls the queue.
	 *
	 * Where guests are switched on (`HEDDOHON_TOGETHER_GUESTS`, `data.guests`),
	 * anyone else joins as a guest under a name they type, and otherwise only
	 * listens. While the host lets the party add, all participants browse the
	 * host's catalog (`TogetherLibrary`) and add from it. The artist and album
	 * of what plays then open in that library.
	 */
	import { onMount, untrack } from 'svelte';
	import { page } from '$app/state';
	import { colorOfImage, DEFAULT_ARTWORK_COLOR, holdArtworkColor } from '#lib/client/artwork.ts';
	import { formatDuration } from '#lib/client/format.ts';
	import Icon from '#lib/components/Icon.svelte';
	import Reactions from '#lib/components/Reactions.svelte';
	import Sidebar from '#lib/components/Sidebar.svelte';
	import type { FloatingReaction } from '#lib/client/together.svelte.ts';
	import type { MemberView, PartyState, QueueRow } from '#lib/server/together.ts';
	import ElasticSlider from '#lib/components/bits/ElasticSlider.svelte';
	import TogetherLibrary from '#lib/components/TogetherLibrary.svelte';
	import type { PartyAccessMode } from '#lib/server/together.ts';
	import { guestVolume, keepGuestVolume, volumeSettable } from '#lib/client/guest-volume.ts';
	import type { Song } from '#lib/types.ts';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();

	/** Past this, the audio is moved to where the host is. */
	const DRIFT_S = 0.75;
	const REACTION_MS = 2400;
	/** The least time between two loads of a track whose load failed, so an offline page does not ask every second. */
	const RELOAD_GAP_MS = 3000;
	let lastReload = 0;

	// Where it starts; the event stream keeps it current.
	let current = $state<PartyState | null>(untrack(() => data.state));
	let listeners = $state(0);
	let ended = $state(false);
	let joined = $state(false);
	let listenerId: string | null = null;
	/** What the party is shown as the sender of this page's reactions; the id is kept to this page. */
	let listenerTag: string | null = null;
	let skew = 0;
	let audio = $state<HTMLAudioElement | null>(null);
	let position = $state(0);
	/* The guest's level, kept in this browser and shared with shared links (#297). */
	let volume = $state(1);
	let canSetVolume = $state(true);
	let reactions = $state<FloatingReaction[]>([]);
	let reactionKey = 0;
	let problem = $state<string | null>(null);

	// What is up next, as the host's queue has it; the event stream keeps it current.
	let queue = $state<QueueRow[]>(untrack(() => data.queue));
	let queueTotal = $state(untrack(() => data.queueTotal));
	/** Whether this visitor's account may join as a member, and the member it is once it has. */
	const mayAdd = $derived(data.viewer?.standing === 'member');
	/** Whether this visitor, without an account here, joins as a guest under a name; else it only listens. */
	const asGuest = $derived(!mayAdd && data.guests);
	let member = $state<MemberView | null>(null);
	let removed = $state(false);
	let note = $state<{ text: string; failed: boolean } | null>(null);
	/** What the host lets the party do; the event stream keeps it current. */
	let access = $state<PartyAccessMode>(untrack(() => data.access));
	/** The name a guest joins under, remembered in this browser for the next party. */
	const NAME_KEY = 'heddohon.together.name';
	let guestName = $state(untrack(() => data.viewer?.name ?? ''));

	const base = $derived(`/together/${encodeURIComponent(data.token)}`);
	const queueUrl = $derived(mayAdd ? `${base}/queue` : `${base}/guest/queue`);
	/** The host's catalog, for every participant while additions are allowed. */
	let library = $state<ReturnType<typeof TogetherLibrary> | null>(null);
	let libraryAt = $state<HTMLElement | null>(null);
	const browsable = $derived(!!member && access === 'add');
	const partyView = $derived(page.url.searchParams.get('view') ?? 'now');
	const selectedTab = $derived.by(() => {
		const view = page.url.searchParams.get('view');
		return view === 'artists' || view === 'albums' || view === 'genres' ? view : 'search';
	});

	function leaveParty() {
		window.location.assign(data.viewer ? '/' : '/login');
	}

	async function showInLibrary(kind: 'artist' | 'album') {
		if (!current || !library) return;
		const target = kind === 'artist' ? { id: current.artistId ?? null, name: current.artist } : { id: current.albumId ?? null, name: current.album };
		await library.show(kind, target);
		libraryAt?.scrollIntoView({ behavior: 'smooth', block: 'start' });
	}
	const coverUrl = $derived(current?.coverArt ? `${base}/cover?song=${encodeURIComponent(current.songId)}&size=768` : null);

	/** Where the host is now, from its last report and this clock's offset from the server's. */
	function expected(): number {
		if (!current) return 0;
		const elapsed = current.playing ? Math.max(0, Date.now() - skew - current.at) / 1000 : 0;
		return Math.min(current.position + elapsed, current.duration || Infinity);
	}

	function float(emoji: string) {
		const key = ++reactionKey;
		reactions = [...reactions.slice(-11), { key, emoji }];
		setTimeout(() => (reactions = reactions.filter((reaction) => reaction.key !== key)), REACTION_MS);
	}

	/** Brings the audio to the host's track, the play state and the position. */
	async function follow() {
		const element = audio;
		if (!joined || !element) return;
		if (!current || ended || removed) {
			element.pause();
			return;
		}
		const src = `${base}/stream?song=${encodeURIComponent(current.songId)}`;
		if (element.getAttribute('src') !== src) {
			element.src = src;
			element.currentTime = expected();
		} else if (element.error && element.networkState === HTMLMediaElement.NETWORK_NO_SOURCE) {
			/*
			 * The track's load failed: the connection dropped as the host moved
			 * on, and the page was told of the new track and could not fetch it.
			 * The element stays in that error and refuses every play() until it
			 * is loaded again, and Join pressed again went through here to the
			 * same refusal. Measured on Chromium and Firefox after 8 seconds
			 * offline: silent until the page was reloaded.
			 */
			if (Date.now() - lastReload < RELOAD_GAP_MS) return;
			lastReload = Date.now();
			element.load();
			element.currentTime = expected();
		} else if (Math.abs(element.currentTime - expected()) > DRIFT_S) {
			element.currentTime = expected();
		}
		if (current.playing && element.paused) {
			await element
				.play()
				.then(() => (problem = null))
				.catch((err) => {
					// A failed load is loaded again on the next second; only a refusal of the browser's own is the visitor's to fix.
					if (err instanceof DOMException && err.name === 'NotAllowedError') problem = 'This browser would not start the sound. Press Join again.';
				});
		} else if (!current.playing && !element.paused) {
			element.pause();
		}
	}

	async function join(event?: SubmitEvent) {
		event?.preventDefault();
		if (asGuest && !guestName.trim()) {
			problem = 'Type a name to join.';
			return;
		}
		if (asGuest) {
			try {
				localStorage.setItem(NAME_KEY, guestName.trim());
			} catch {
				// Not kept; asked again next time.
			}
		}
		joined = true;
		problem = null;
		// Started before anything is awaited: the press is what lets the sound start.
		const following = follow();
		await enrol();
		await following;
	}

	/**
	 * Makes this page's stream a member's, once the visitor has pressed Join.
	 * Asked again when the stream reopens: the server knows a member's page by
	 * its stream.
	 */
	async function enrol() {
		if (!joined || !listenerId) return;
		if (!mayAdd) return asGuest ? enrolGuest() : undefined;
		const response = await fetch(`${base}/join`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ listener: listenerId })
		}).catch(() => null);
		if (response?.ok) member = (await response.json()).member as MemberView;
	}

	/** As `enrol`, for a guest: the name goes to the host, and the server keeps the guest's key in a cookie. */
	async function enrolGuest() {
		const response = await fetch(`${base}/guest`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ listener: listenerId, name: guestName })
		}).catch(() => null);
		if (response?.ok) member = (await response.json()).member as MemberView;
		else if (response) problem = (await response.json().catch(() => null))?.message ?? 'You could not join under that name.';
	}

	async function add(song: Pick<Song, 'id' | 'title'>) {
		const response = await fetch(queueUrl, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ songId: song.id })
		}).catch(() => null);
		note = response?.ok
			? { text: `${song.title} was added.`, failed: false }
			: { text: (await response?.json().catch(() => null))?.message ?? 'The track could not be added.', failed: true };
	}

	async function react(emoji: string) {
		if (!listenerId) return;
		float(emoji);
		await fetch(`${base}/react`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ listener: listenerId, emoji })
		}).catch(() => undefined);
	}

	onMount(() => {
		if (asGuest && !guestName) {
			try {
				guestName = localStorage.getItem(NAME_KEY) ?? '';
			} catch {
				// Typed again.
			}
		}
		volume = guestVolume();
		canSetVolume = volumeSettable();
		const source = new EventSource(`${base}/events`);
		source.addEventListener('hello', (event) => {
			({ id: listenerId, tag: listenerTag } = JSON.parse((event as MessageEvent).data));
			void enrol();
		});
		source.addEventListener('queue', (event) => {
			const message = JSON.parse((event as MessageEvent).data) as { queue: QueueRow[]; total: number };
			queue = message.queue;
			queueTotal = message.total;
		});
		// The host removed this account: the stream is closed from the other end
		// and is not opened again.
		source.addEventListener('removed', () => {
			removed = true;
			member = null;
			source.close();
			audio?.pause();
		});
		source.addEventListener('state', (event) => {
			const message = JSON.parse((event as MessageEvent).data) as { now: number; state: PartyState | null };
			skew = Date.now() - message.now;
			current = message.state;
			void follow();
		});
		source.addEventListener('access', (event) => (access = JSON.parse((event as MessageEvent).data).access as PartyAccessMode));
		source.addEventListener('listeners', (event) => (listeners = JSON.parse((event as MessageEvent).data).count));
		source.addEventListener('reaction', (event) => {
			const message = JSON.parse((event as MessageEvent).data) as { emoji: string; from: string };
			// This browser's own shows when it is pressed.
			if (message.from !== listenerTag) float(message.emoji);
		});
		source.addEventListener('ended', () => {
			ended = true;
			source.close();
			audio?.pause();
		});
		// Drift is checked each second between reports, which come every 15.
		const drift = setInterval(() => {
			position = expected();
			void follow();
		}, 1000);
		return () => {
			source.close();
			clearInterval(drift);
		};
	});

	$effect(() => {
		if (audio) audio.volume = volume * data.volumeLimit;
	});

	/*
	 * The room takes its colour from the cover. The first cover is in the
	 * server's HTML and has usually loaded before this script runs, so a load
	 * handler alone missed it.
	 */
	let cover = $state<HTMLImageElement | null>(null);
	$effect(() => {
		const image = cover;
		if (!image || !coverUrl) return;
		// Held, as on the shared-link page: the layout's tint resolves an empty
		// cover a moment later and would put the room back to neutral.
		const tint = () => holdArtworkColor(document.documentElement, colorOfImage(image) ?? DEFAULT_ARTWORK_COLOR);
		// A frame late, as on the shared-link page: the layout's tint runs after
		// this page mounts, and a colour held sooner was taken back.
		const frame = requestAnimationFrame(() => {
			if (image.complete && image.naturalWidth > 0) tint();
		});
		image.addEventListener('load', tint);
		return () => {
			cancelAnimationFrame(frame);
			image.removeEventListener('load', tint);
		};
	});
</script>

<svelte:head>
	<title>{current ? `${current.title} · Listening together` : 'Listening together'} · Heddohon</title>
</svelte:head>

<div class="hh-ambience" aria-hidden="true"></div>
<Reactions {reactions} />

<div class="party-shell">
	<Sidebar appName={page.data.appName ?? 'Heddohon'} party={{ base, browsable }} onLeave={leaveParty} />
	<div class="party-main">
		<nav class="mobile-nav" aria-label="Listening party navigation">
			<a href={`${base}?view=now#now-playing`} aria-current={partyView === 'now' ? 'page' : undefined}><Icon name="home" size={17} />Now</a>
			{#if browsable}
				<a href={`${base}?view=search#library`} aria-current={partyView === 'search' ? 'page' : undefined}><Icon name="search" size={17} />Search</a>
				<a href={`${base}?view=artists#library`} aria-current={partyView === 'artists' ? 'page' : undefined}><Icon name="artist" size={17} />Artists</a>
				<a href={`${base}?view=albums#library`} aria-current={partyView === 'albums' ? 'page' : undefined}><Icon name="album" size={17} />Albums</a>
				<a href={`${base}?view=genres#library`} aria-current={partyView === 'genres' ? 'page' : undefined}><Icon name="genre" size={17} />Genres</a>
			{/if}
			<a href={`${base}?view=queue#queue`} aria-current={partyView === 'queue' ? 'page' : undefined}><Icon name="queue" size={17} />Queue</a>
			<button type="button" onclick={leaveParty}><Icon name="logout" size={17} />Leave</button>
		</nav>

<main class="stage" id="now-playing">
	<div class="art">
		{#if coverUrl}
			<img bind:this={cover} src={coverUrl} alt="" />
		{/if}
	</div>

	<section class="info">
		<p class="live hh-eyebrow"><span class="dot" aria-hidden="true"></span> Listening together{listeners > 0 ? ` · ${listeners} here` : ''}</p>

		{#if removed}
			<h1 class="hh-display">You were removed</h1>
		{:else if ended}
			<h1 class="hh-display">It has ended</h1>
		{:else if current}
			<h1 class="hh-display hh-clamp-2">{current.title}</h1>
			{#if browsable && current.artistId}
				<button class="artist hh-truncate jump" onclick={() => showInLibrary('artist')}>{current.artist ?? 'Unknown artist'}</button>
			{:else}
				<p class="artist hh-truncate">{current.artist ?? 'Unknown artist'}</p>
			{/if}
			{#if current.album && browsable && current.albumId}
				<button class="album hh-muted hh-truncate jump" onclick={() => showInLibrary('album')}>{current.album}</button>
			{:else if current.album}<p class="hh-muted hh-truncate">{current.album}</p>{/if}
			<p class="time hh-numeric hh-muted">
				{current.playing ? '' : 'Paused · '}{formatDuration(position)} / {formatDuration(current.duration)}
			</p>
		{:else}
			<h1 class="hh-display">Waiting for the host</h1>
		{/if}

		{#if !ended && !removed}
			<div class="controls">
				{#if !joined && mayAdd}
					<button class="hh-button hh-button--primary join" onclick={() => join()}>Join as {data.viewer?.name}</button>
				{:else if !joined && asGuest}
					<form class="guest" onsubmit={join}>
						<input
							class="hh-input"
							bind:value={guestName}
							maxlength="32"
							autocomplete="nickname"
							placeholder="Your name"
							aria-label="Your name, shown to the others"
						/>
						<button class="hh-button hh-button--primary join">Join</button>
					</form>
				{:else if !joined}
					<button class="hh-button hh-button--primary join" onclick={() => join()}>Join</button>
				{:else}
					{#if canSetVolume}
						<span class="volume">
							<ElasticSlider
								swell={false}
								bind:value={volume}
								startingValue={0}
								maxValue={1}
								isStepped
								stepSize={0.05}
								label="Volume"
								onchange={keepGuestVolume}
							/>
						</span>
					{/if}
				{/if}
			</div>

			<div class="reacts" role="group" aria-label="Send a reaction">
				{#each data.reactions as emoji (emoji)}
					<button class="react" onclick={() => react(emoji)} aria-label="Send {emoji}">{emoji}</button>
				{/each}
			</div>
		{/if}

		{#if problem}<p class="problem" role="alert">{problem}</p>{/if}
	</section>

	{#if !ended && !removed}
		<section class="next">
			{#if browsable}
				{#if note}<p class="note" class:failed={note.failed} role="status">{note.text}</p>{/if}
				<div class="library-at" bind:this={libraryAt} id="library">
					<TogetherLibrary bind:this={library} {base} onadd={add} selected={selectedTab} />
				</div>
			{/if}

			<h2 class="hh-eyebrow" id="queue">Up next</h2>
			{#if queue.length === 0}
				<p class="hh-muted empty">Nothing is queued.</p>
			{:else}
				<ol class="rows" aria-label="Up next">
					{#each queue as row, i (row.entry ?? `host-${i}`)}
						<li>
							<span class="text">
								<span class="title hh-truncate">{row.title}</span>
								<span class="sub hh-truncate hh-muted">
									{row.artist ?? 'Unknown artist'}{#if row.by}{` · Added by ${row.by.id === member?.id ? 'you' : row.by.name}`}{/if}
								</span>
							</span>
						</li>
					{/each}
				</ol>
				{#if queueTotal > queue.length}<p class="hh-muted empty">and {queueTotal - queue.length} more</p>{/if}
			{/if}
		</section>
	{/if}
</main>
	</div>
</div>

<audio class="together-audio" bind:this={audio} preload="auto"></audio>

<style>
	/* The room behind the page, coloured from the cover as it loads. */
	.hh-ambience {
		position: fixed;
		inset: 0;
	}

	.party-shell {
		display: grid;
		grid-template-areas: 'rail main';
		grid-template-columns: var(--rail-width) minmax(0, 1fr);
		min-height: 100dvh;
	}

	.party-main {
		grid-area: main;
		min-width: 0;
	}

	.mobile-nav {
		display: none;
	}

	.stage {
		position: relative;
		min-height: 100dvh;
		display: grid;
		grid-template-columns: minmax(0, 22rem) minmax(0, 26rem);
		align-items: center;
		justify-content: center;
		gap: var(--space-7);
		padding: var(--space-6) var(--space-5);
		padding-top: var(--space-6);
		color: var(--text-default);
	}

	.art {
		aspect-ratio: 1;
		border-radius: var(--r-xl);
		overflow: hidden;
		background: var(--bg-sunken);
		box-shadow: var(--shadow-high);
	}

	.art img {
		width: 100%;
		height: 100%;
		object-fit: cover;
		display: block;
	}

	.info {
		display: grid;
		gap: 0.4rem;
		min-width: 0;
	}

	.live {
		display: inline-flex;
		align-items: center;
		gap: 0.4rem;
	}

	.dot {
		width: 0.5rem;
		height: 0.5rem;
		border-radius: 50%;
		background: var(--danger);
	}

	h1 {
		margin: 0.2rem 0 0;
		font-size: clamp(2rem, 1.2rem + 2.4vw, 3rem);
		line-height: 1.1;
		color: var(--text-strong);
	}

	.artist {
		margin: 0;
		font-size: 1.25rem;
		font-weight: 600;
		color: var(--text-strong);
	}

	.info p {
		margin: 0;
	}

	.time {
		margin-top: var(--space-2) !important;
		font-size: 0.875rem;
	}

	.controls {
		margin-top: var(--space-4);
	}

	.join {
		padding: 0.7rem 1.6rem;
		border-radius: var(--r-pill);
		font-size: 1rem;
	}

	.guest {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2);
	}

	.guest .hh-input {
		flex: 1 1 10rem;
		min-width: 0;
		max-width: 16rem;
		border-radius: var(--r-pill);
		padding-inline: 1rem;
	}

	/* The artist and the album of what plays now open in the library below, for a guest who may look through it. */
	.jump {
		display: block;
		max-width: 100%;
		padding: 0;
		text-align: left;
		cursor: pointer;
	}

	.jump.artist {
		font-size: 1.25rem;
		font-weight: 600;
		color: var(--text-strong);
	}

	.jump:hover,
	.jump:focus-visible {
		color: var(--glow-color);
		text-decoration: underline;
		text-underline-offset: 3px;
	}

	.library-at {
		scroll-margin-top: var(--space-5);
		min-width: 0;
	}

	.volume {
		display: block;
		width: min(100%, 14rem);
	}

	.reacts {
		display: flex;
		gap: var(--space-2);
		margin-top: var(--space-3);
	}

	.react {
		display: grid;
		place-items: center;
		width: 2.75rem;
		height: 2.75rem;
		border-radius: 50%;
		border: 1px solid var(--border-hairline);
		background: var(--control-face);
		font-size: 1.25rem;
		transition: scale var(--dur-press) var(--ease-out);
	}

	.react:active {
		scale: 0.9;
	}

	.problem {
		color: var(--danger);
		font-size: 0.875rem;
	}

	/* What is up next, and a member's search, under the track and across both columns. */
	.next {
		grid-column: 1 / -1;
		display: grid;
		gap: var(--space-3);
		min-width: 0;
	}

	.next h2,
	.next p {
		margin: 0;
	}

	.rows {
		display: grid;
		gap: var(--space-2);
		margin: 0;
		padding: 0;
		list-style: none;
	}

	.rows li {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-3);
		min-width: 0;
	}

	.rows .text {
		display: grid;
		min-width: 0;
	}

	.rows .title {
		color: var(--text-strong);
		font-size: 0.9375rem;
	}

	.rows .sub,
	.note,
	.empty {
		font-size: 0.8125rem;
	}

	.note.failed {
		color: var(--danger);
	}

	@media (max-width: 60rem) {
		.party-shell {
			grid-template-areas: 'main';
			grid-template-columns: minmax(0, 1fr);
		}

		.mobile-nav {
			position: sticky;
			top: 0;
			z-index: 20;
			display: flex;
			align-items: center;
			gap: var(--space-1);
			overflow-x: auto;
			padding: var(--space-2);
			border-bottom: 1px solid var(--border-hairline);
			background: color-mix(in srgb, var(--bg-surface) 86%, transparent);
			-webkit-backdrop-filter: var(--control-blur);
			backdrop-filter: var(--control-blur);
		}

		.mobile-nav a,
		.mobile-nav button {
			display: inline-flex;
			align-items: center;
			gap: 0.35rem;
			flex: none;
			padding: 0.45rem 0.6rem;
			border-radius: var(--r-pill);
			font-size: 0.8125rem;
			white-space: nowrap;
			color: var(--text-default);
		}

		.mobile-nav [aria-current='page'] {
			background: var(--bg-hover);
			color: var(--text-strong);
		}

		.stage {
			grid-template-columns: minmax(0, 20rem);
			gap: var(--space-5);
		}
	}
</style>
