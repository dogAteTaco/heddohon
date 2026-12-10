<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import { formatDuration } from '#lib/client/format.ts';
	import { guestVolume, keepGuestVolume, volumeSettable } from '#lib/client/guest-volume.ts';
	import { volumeGain } from '#lib/client/volume.ts';
	import { sendPartyControl } from '#lib/client/party-control.ts';
	import { together } from '#lib/client/together.svelte.ts';
	import { player } from '#lib/client/player.svelte.ts';
	import { handOff } from '#lib/client/handoff.ts';
	import { pullHandlers } from '#lib/client/sheet.svelte.ts';
	import type { PartyModeView, PartyState, QueueRow } from '#lib/server/together.ts';
	import ElasticSlider from './bits/ElasticSlider.svelte';
	import Cover from './Cover.svelte';
	import Icon from './Icon.svelte';
	import PartyQueue from './PartyQueue.svelte';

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
	let memberId = $state<string | null>(null);
	let position = $state(untrack(() => current?.position ?? 0));
	let skew = 0;
	let audio = $state<HTMLAudioElement | null>(null);
	let volume = $state(1);
	let canSetVolume = $state(false);
	let listenerId: string | null = null;
	let joined = $state(false);
	let removed = $state(false);
	let ended = $state(false);
	let audioBlocked = $state(false);
	let problem = $state<string | null>(null);
	let controlling = $state(false);

	const base = $derived(party.url);
	const coverUrl = $derived(current?.coverArt ? `${base}/cover?song=${encodeURIComponent(current.songId)}&size=512` : null);
	const canControl = $derived(joined && !removed && !ended && access === 'add' && !!current);
	const reactions = ['🔥', '❤️', '👏', '😂', '🎉'];

	function hidePanel() {
		player.togglePanel();
		void handOff('player-grip');
		void handOff('dock-open');
	}

	async function control(action: 'skip' | 'move' | 'play' | 'pause', from = 0, to = 0) {
		if (!canControl || controlling || !current) return;
		controlling = true;
		const snapshot = { songId: current.songId, queue: queue.map((row) => row.songId) };
		problem = await sendPartyControl(base, action === 'skip' ? { action, ...snapshot } : action === 'move' ? { action, ...snapshot, from, to } : { action, ...snapshot });
		controlling = false;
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
		const member = (await response.json()).member as { id: string; name: string };
		memberName = member.name;
		memberId = member.id;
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
		if (audio) audio.volume = volumeGain(volume) * volumeLimit;
	});
</script>

<section class="party-player hh-glass hh-glass--deep hh-tint-morph hh-float" aria-label="Listening party">
	<button
		class="grabber"
		id={player.sheetLayout ? 'player-hide' : undefined}
		type="button"
		aria-label="Hide the party player"
		tabindex={player.sheetLayout ? 0 : -1}
		onclick={hidePanel}
		{...pullHandlers}
	><span></span></button>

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
			<button class="hh-button hide" type="button" aria-label="Hide party player" title="Hide party player" onclick={hidePanel}>
				<Icon name="chevron-right" size={18} />
			</button>
		</div>
	</header>

	{#if removed}
		<p class="problem" role="alert">The host removed you from this party.</p>
	{:else if ended}
		<p class="hh-muted">This listening party has ended.</p>
	{:else}
		<div class="art">
			{#if coverUrl}
				<Cover coverArt={current?.coverArt} source={coverUrl} size={802} alt="" radius="var(--r-lg)" />
			{:else if current}
				<div class="blank"><Icon name="album" size={28} /></div>
			{/if}
		</div>

		<div class="track">
			<p class="title hh-truncate">{current?.title ?? 'Waiting for the host'}</p>
			{#if current?.artist}<p class="artist hh-truncate">{current.artist}</p>{/if}
			{#if current}
				<p class="time hh-muted hh-numeric">{current.playing ? '' : 'Paused · '}{formatDuration(position)} / {formatDuration(current.duration)}</p>
			{/if}
		</div>

		{#if access === 'add' && canControl}
			<div class="controls">
				<button class="play-pause" type="button" aria-label={current?.playing ? 'Pause' : 'Play'} title={current?.playing ? 'Pause' : 'Play'} disabled={controlling} onclick={() => void control(current?.playing ? 'pause' : 'play')}>
					<Icon name={current?.playing ? 'pause' : 'play'} size={28} />
				</button>
				<button class="skip" type="button" aria-label="Skip song" title="Skip song" disabled={controlling || queueTotal === 0} onclick={() => void control('skip')}>
					<Icon name="skip" size={28} />
				</button>
			</div>
		{/if}

		{#if canSetVolume}
			<div class="volume-controls">
				<button class="mute" type="button" aria-label={volume === 0 ? 'Unmute' : 'Mute'} title={volume === 0 ? 'Unmute' : 'Mute'} disabled={!current?.playing} onclick={() => { volume = volume === 0 ? 0.5 : 0; keepGuestVolume(volume); }}>
					<Icon name={volume === 0 ? 'mute' : volume < 0.5 ? 'volume-low' : 'volume'} size={17} />
				</button>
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
			</div>
		{/if}

		<div class="reactions" role="group" aria-label="React to the party">
			{#each reactions as emoji (emoji)}
				<button class="reaction" type="button" onclick={() => react(emoji)} aria-label="Send {emoji}">{emoji}</button>
			{/each}
		</div>

		<div class="stage">
			{#if queueOpen}
				<PartyQueue {base} {queue} total={queueTotal} {canControl} busy={controlling} viewerId={memberId} onmove={(from, to) => void control('move', from, to)} />
			{/if}
		</div>

		{#if problem}<p class="problem" role="alert">{problem}</p>{/if}
		{#if audioBlocked}
			<button class="hh-button start-audio" type="button" onclick={() => void follow(true)}>Start audio</button>
		{/if}
	{/if}

	{#if access !== 'add'}<p class="hh-muted note">The host has set this party to listen-only.</p>{/if}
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
		position: relative;
		overflow: hidden;
		color: var(--text-default);
	}

	.grabber {
		display: none;
	}

	.heading,
	.heading-actions {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-2);
	}

	.heading p,
	.track p {
		margin: 0;
	}

	.who,
	.time,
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

	.stage { flex: 1; min-height: 0; overflow: hidden; display: flex; flex-direction: column; }
	.stage > :global(.queue) { flex: 1; }
	.stage > :global(.cover) { max-height: 100%; }
	
	.art {
		width: min(100%, 10rem);
		aspect-ratio: 1;
		align-self: center;
		border-radius: var(--r-lg);
		overflow: hidden;
		align-items: center;
		border: 0px;
		background: var(--bg-sunken);
	}

	.art > :global(.cover) {
		width: 100%;
		height: 100%;
		display: block;
	}

	.skip { align-self: center; color: var(--text-strong); }
	.skip:disabled { opacity: 0.4; }

	.play-pause { align-self: center; color: var(--text-strong); }
	.play-pause:disabled { opacity: 0.4; }

	.controls {
		display: flex;
		gap: var(--space-3);
		justify-content: center;
		align-items: center;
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

	.volume-controls {
		display: flex;
		gap: var(--space-2);
		align-items: center;
	}

	.mute {
		position: relative;
		display: grid;
		place-items: center;
		width: 2.4rem;
		height: 2.4rem;
		border-radius: var(--r-md);
		color: var(--text-faint);
		transition:
			color var(--transition),
			filter var(--transition);
		border: none;
		background: none;
		cursor: pointer;
	}

	.mute:hover:not(:disabled) {
		color: var(--glow-color);
		filter: var(--glow-icon);
	}

	.mute:disabled {
		opacity: 0.4;
		cursor: not-allowed;
	}

	.volume {
		flex: 1;
		min-width: 0;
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
			padding: calc(var(--space-4) + 1.75rem) var(--space-4) var(--space-4);
			--glass-base: 92%;
		}

		.grabber {
			display: block;
			position: absolute;
			inset: 0 0 auto;
			height: 1.75rem;
			z-index: 3;
			touch-action: none;
			padding: 0;
			border: 0;
			background: none;
			-webkit-tap-highlight-color: transparent;
		}

		.grabber:focus-visible span {
			outline: 2px solid var(--accent);
			outline-offset: 3px;
		}

		.grabber span {
			position: absolute;
			top: 0.5rem;
			left: 50%;
			width: 2.5rem;
			height: 5px;
			margin-left: -1.25rem;
			border-radius: var(--r-pill);
			background: rgb(255 255 255 / 0.62);
			box-shadow: 0 1px 3px rgb(0 0 0 / 0.35);
		}
	}
</style>
